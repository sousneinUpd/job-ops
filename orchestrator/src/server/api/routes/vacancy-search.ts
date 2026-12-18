import { badRequest, conflict } from "@infra/errors";
import { asyncRoute, ok } from "@infra/http";
import { db, schema } from "@server/db";
import { searchVacancies } from "@server/services/local-tasks/public-sources";
import {
  getPrivateDataScope,
  privateDataScopeFilter,
} from "@server/tenancy/private-scope";
import { sourceIds } from "@shared/vacancy-search";
import { and, inArray } from "drizzle-orm";
import { z } from "zod";

const boards = z
  .array(
    z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_-]{1,60}$/),
  )
  .max(5);
const input = z
  .object({
    sources: z.array(z.enum(sourceIds)).min(1).max(4),
    query: z.string().trim().min(1).max(80),
    ashby: boards,
    greenhouse: boards,
  })
  .strict()
  .refine(
    (v) =>
      new Set(v.sources).size === v.sources.length &&
      v.sources.every((s) => s === "hh" || s === "habr" || v[s].length > 0),
  );
const busy = new Set<string>();
export function searchRoute(ready: () => boolean) {
  return asyncRoute(async (req, res) => {
    if (!ready()) throw conflict("Для поиска возобновите работу агентов.");
    const parsed = input.safeParse(req.body);
    if (!parsed.success || Object.keys(req.query).length)
      throw badRequest("Проверьте запрос и имена досок.");
    const { scopeKey } = getPrivateDataScope();
    if (busy.has(scopeKey)) throw conflict("Поиск уже выполняется.");
    busy.add(scopeKey);
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once("close", abort);
    try {
      const j = schema.jobs;
      const existing = db
        .select({ jobUrl: j.jobUrl, employer: j.employer })
        .from(j)
        .where(
          and(
            privateDataScopeFilter(j),
            inArray(j.status, ["applied", "in_progress"]),
          ),
        )
        .all();
      const result = await searchVacancies(
        parsed.data,
        existing,
        AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      );
      if (!ready()) throw conflict("Поиск остановлен.");
      res.setHeader("Cache-Control", "no-store");
      ok(res, result);
    } finally {
      res.off("close", abort);
      busy.delete(scopeKey);
    }
  });
}
