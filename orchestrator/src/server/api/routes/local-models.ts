import { badRequest, conflict } from "@infra/errors";
import { asyncRoute, ok } from "@infra/http";
import { db } from "@server/db";
import {
  engineState,
  installedModels,
  previewModel,
} from "@server/services/local-tasks/model-engine";
import { modelChoices } from "@server/services/local-tasks/model-settings";
import { modelTasks } from "@shared/local-models";
import { Router } from "express";
import { z } from "zod";

type Owner = { tenant: string; user: string; profile: string };
const name = z.string().min(1).max(128);
const settings = z
  .object({
    choices: z
      .object({
        extract: name,
        format: name,
        translate: name,
        contacts: name,
        letter: name,
      })
      .strict(),
  })
  .strict();
const preview = z
  .object({
    model: name,
    task: z.enum(modelTasks),
    language: z.enum(["ru", "en"]),
    text: z.string().trim().min(1).max(5000),
    facts: z.string().trim().max(1200).optional(),
  })
  .strict()
  .refine((input) => input.task !== "letter" || Boolean(input.facts));

export function modelRouter(
  owner: () => Owner,
  ready: (identity: Owner) => boolean,
) {
  const router = Router();
  router.use((req, res, next) => {
    if (Object.keys(req.query).length)
      throw badRequest("Параметры запроса не поддерживаются");
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router
    .route("/")
    .get(
      asyncRoute(async (_req, res) => {
        const { tenant, user, profile } = owner();
        const installed = installedModels();
        const choices = modelChoices({ tenant, user, profile }, installed);
        ok(res, { choices, installed, ...(await engineState()) });
      }),
    )
    .post(
      asyncRoute(async (req, res) => {
        const { tenant, user, profile } = owner();
        const parsed = settings.safeParse(req.body);
        const installed = installedModels();
        if (
          !parsed.success ||
          !Object.values(parsed.data.choices).every((m) =>
            installed.includes(m),
          )
        )
          throw badRequest(
            "Выберите установленную локальную модель для каждой задачи",
          );
        const { choices } = parsed.data;
        db.$client
          .prepare(`INSERT INTO local_agent_models (tenant,user,profile,choices) VALUES (?,?,?,?)
     ON CONFLICT(tenant,user,profile) DO UPDATE SET choices=excluded.choices`)
          .run(tenant, user, profile, JSON.stringify(choices));
        ok(res, { choices, installed, ...(await engineState()) });
      }),
    );
  router.post(
    "/preview",
    asyncRoute(async (req, res) => {
      const identity = owner();
      const parsed = preview.safeParse(req.body);
      if (!parsed.success || !installedModels().includes(parsed.data.model))
        throw badRequest("Проверьте модель, текст и факты для письма");
      if (!ready(identity))
        throw conflict("Сначала возобновите локальные задачи");
      ok(res, await previewModel(parsed.data));
    }),
  );
  return router;
}
