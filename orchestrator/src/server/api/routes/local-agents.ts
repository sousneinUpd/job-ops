import { badRequest, conflict, forbidden, unauthorized } from "@infra/errors";
import { ok } from "@infra/http";
import { logger } from "@infra/logger";
import { getJobOpsAppConfig } from "@server/config/app-mode";
import { isDemoMode } from "@server/config/demo";
import { db } from "@server/db";
import { checkOpportunity } from "@server/services/local-tasks/check-opportunity";
import { searchSettingsSchema } from "@server/services/local-tasks/regional-search";
import { createLocalAgents } from "@server/services/local-tasks/runtime";
import { getPrivateDataScope } from "@server/tenancy/private-scope";
import { Router } from "express";
import { z } from "zod";
import { planRouter } from "./application-plans";
import { cvRouter } from "./local-cvs";
import { modelRouter } from "./local-models";
import { searchRoute } from "./vacancy-search";

const task = z.enum(["dry-run", "freezes", "discovery"]);
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("run"), task }).strict(),
  z
    .object({
      action: z.literal("mode"),
      mode: z.enum(["ready", "paused", "stopped"]),
    })
    .strict(),
  z.object({ action: z.literal("resume-network") }).strict(),
  z
    .object({
      action: z.literal("schedule"),
      schedule: z
        .object({
          enabled: z.boolean(),
          hour: z.number().int().min(0).max(23),
          tasks: z.array(task).max(3),
        })
        .strict()
        .refine(
          (s) =>
            (!s.enabled || s.tasks.length > 0) &&
            new Set(s.tasks).size === s.tasks.length,
        ),
    })
    .strict(),
]);

function available() {
  return getJobOpsAppConfig().appMode === "local" && !isDemoMode();
}
function owner() {
  if (!available())
    throw forbidden("Управление доступно только в локальном режиме");
  const { tenantId, userId } = getPrivateDataScope();
  if (!userId) throw unauthorized();
  return { tenant: tenantId, user: userId, profile: "default" };
}

// Only database statements are shared. Profile state lives in scoped SQLite rows.
let service: ReturnType<typeof createLocalAgents> | undefined;
function runtime() {
  service ??= createLocalAgents(db.$client);
  return service;
}

export const localAgentsRouter = Router();
localAgentsRouter.use("/cvs", cvRouter(owner));
localAgentsRouter.use(
  "/plans",
  planRouter(owner, (identity) => runtime().state(identity).mode === "ready"),
);
localAgentsRouter.post(
  "/search",
  searchRoute(() => runtime().state(owner()).mode === "ready"),
);
localAgentsRouter.use(
  "/models",
  modelRouter(owner, (identity) => runtime().state(identity).mode === "ready"),
);
localAgentsRouter
  .route("/discovery/settings")
  .get((req, res) => {
    const identity = owner();
    if (Object.keys(req.query).length)
      throw badRequest("Параметры запроса не поддерживаются");
    res.setHeader("Cache-Control", "no-store");
    ok(res, runtime().searchSettings(identity));
  })
  .post((req, res) => {
    const identity = owner();
    const parsed = searchSettingsSchema.safeParse(req.body);
    if (Object.keys(req.query).length || !parsed.success)
      throw badRequest("Проверьте регионы, страны и ключевые слова.");
    ok(res, runtime().searchSettings(identity, parsed.data));
  });
const checkSchema = z.object({ url: z.string().url().max(2000) }).strict();
const checking = new Set<string>();
localAgentsRouter.post("/discovery/check", async (req, res, next) => {
  try {
    const identity = owner();
    const parsed = checkSchema.safeParse(req.body);
    if (Object.keys(req.query).length || !parsed.success)
      throw badRequest("Проверьте ссылку на вакансию.");
    const agents = runtime();
    if (agents.state(identity).mode !== "ready")
      throw conflict("Возобновите работу агентов.");
    const snapshot = agents.discovery(identity);
    const hit = snapshot.hits.find((item) => item.url === parsed.data.url);
    if (!hit)
      throw conflict("Вакансии нет в текущей подборке. Обновите результаты.");
    const key = JSON.stringify(identity);
    if (checking.has(key)) throw conflict("Дождитесь окончания проверки.");
    checking.add(key);
    try {
      const result = await checkOpportunity(hit);
      if (agents.discovery(identity).updatedAt !== snapshot.updatedAt)
        throw conflict("Подборка изменилась. Повторите проверку.");
      res.setHeader("Cache-Control", "no-store");
      ok(res, result);
    } finally {
      checking.delete(key);
    }
  } catch (error) {
    next(error);
  }
});
const viewedSchema = z
  .object({
    url: z.string().url(),
    viewed: z.boolean(),
  })
  .strict();
localAgentsRouter.post("/discovery/viewed", (req, res) => {
  const identity = owner();
  const parsed = viewedSchema.safeParse(req.body);
  if (Object.keys(req.query).length || !parsed.success)
    throw badRequest("Проверьте ссылку и отметку просмотра.");
  ok(res, runtime().setViewed(identity, parsed.data.url, parsed.data.viewed));
});
localAgentsRouter.get("/discovery", (req, res) => {
  const identity = owner();
  if (Object.keys(req.query).length)
    throw badRequest("Параметры запроса не поддерживаются");
  res.setHeader("Cache-Control", "no-store");
  ok(res, runtime().discovery(identity));
});
localAgentsRouter.get("/", (req, res) => {
  const identity = owner();
  if (Object.keys(req.query).length)
    throw badRequest("Параметры запроса не поддерживаются");
  res.setHeader("Cache-Control", "no-store");
  ok(res, runtime().state(identity));
});
localAgentsRouter.post("/", (req, res) => {
  const identity = owner();
  const parsed = command.safeParse(req.body);
  if (!parsed.success || Object.keys(req.query).length)
    throw badRequest("Проверьте параметры агента");
  ok(res, runtime().control(identity, parsed.data));
});

// Recovery and clock checks only. Admission still enforces a 24-hour minimum.
export function startLocalAgents() {
  if (!available()) return;
  const tick = () => {
    try {
      runtime().tick();
    } catch {
      logger.warn("Local agent scheduler unavailable", { trigger: "timer" });
    }
  };
  tick();
  return setInterval(tick, 60_000).unref();
}
