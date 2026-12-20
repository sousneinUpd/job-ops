import { conflict, notFound, toAppError } from "@infra/errors";
import { fail, ok } from "@infra/http";
import { db, schema } from "@server/db";
import { transitionStage } from "@server/services/applicationTracking";
import { latestFreezes } from "@server/services/company-tracker";
import { readVacancy, research } from "@server/services/interview-research";
import { rejectionKinds } from "@server/services/rejection-kind";
import { privateDataScopeFilter } from "@server/tenancy/private-scope";
import { employerKey, freezesCompany } from "@shared/availability";
import {
  type FollowUp,
  isoDay,
  plusMonths,
  type VacancyHit,
} from "@shared/reapply";
import { and, desc, eq, sql as expression } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
export const followUpsRouter = Router();
const sql = db.$client;
const pending = new Set<string>();
let queue = Promise.resolve();
function ensureTable() {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS rejection_freezes(event_id TEXT PRIMARY KEY REFERENCES stage_events(id) ON DELETE CASCADE, rejected TEXT NOT NULL, months INTEGER NOT NULL DEFAULT 6,due TEXT NOT NULL,shown_at TEXT,reacted_at TEXT,reaction TEXT,checked_at TEXT,results TEXT NOT NULL DEFAULT '[]',error TEXT NOT NULL DEFAULT '',reapplied_at TEXT); CREATE INDEX IF NOT EXISTS freeze_due ON rejection_freezes(due)",
  );
}
function list(): FollowUp[] {
  ensureTable();
  const t = schema.stageEvents,
    j = schema.jobs;
  const events = db
    .select({
      eligible: expression<number>`(${j.outcome}='rejected' OR EXISTS (SELECT 1 FROM stage_events AS revision WHERE revision.application_id=${j.id} AND revision.rowid > stage_events.rowid AND json_extract(revision.metadata,'$.reasonCode')='review_status' AND NOT EXISTS (SELECT 1 FROM stage_events AS newer WHERE newer.application_id=revision.application_id AND newer.rowid>revision.rowid AND newer.to_stage='applied')))`,
      id: t.id,
      meta: t.metadata,
      from: t.fromStage,
      jobId: j.id,
      title: j.title,
      company: j.employer,
      url: j.jobUrl,
      occurredAt: t.occurredAt,
    })
    .from(t)
    .innerJoin(j, eq(t.applicationId, j.id))
    .where(
      and(
        privateDataScopeFilter(j),
        privateDataScopeFilter(t),
        eq(t.toStage, "closed"),
        eq(t.outcome, "rejected"),

        expression`coalesce(json_extract(${t.metadata}, '$.reasonCode'),'') <> 'undated_history'`,
      ),
    )
    .orderBy(desc(expression`stage_events.rowid`))
    .all();
  const read = sql.prepare(
    "SELECT rejected,months,due,shown_at as shownAt,reacted_at as reactedAt,reaction,checked_at as checkedAt,results,error,reapplied_at FROM rejection_freezes WHERE event_id=?",
  );
  const seen = new Set<string>();
  const rows: FollowUp[] = [];
  const kind = rejectionKinds();
  const holds = latestFreezes(
    events.map((e, i) => ({
      id: e.id,
      job: e.jobId,
      company: employerKey(e.company, e.jobId),
      at: e.occurredAt,
      from: e.from,
      meta: e.meta,
      kind: kind(e.id, e.url, e.from, e.meta),
      months: (read.get(e.id) as { months: number } | undefined)?.months ?? 6,
      order: -i,
    })),
  );
  for (const { meta, from, eligible, ...event } of events) {
    const hold = holds.get(employerKey(event.company, event.jobId));
    if (hold && hold.event !== event.id) continue;
    if (!eligible && !hold) continue;
    if (seen.has(event.jobId)) continue;
    seen.add(event.jobId);
    if (kind(event.id, event.url, from, meta) !== "personal") continue;
    const m = meta as {
      reasonCode?: string;
      note?: string;
      rejectionStage?: string;
    } | null;
    const phase = m?.rejectionStage || from || "";
    if (
      m?.reasonCode === "position_only" ||
      (!hold &&
        !["", "applied", "created"].includes(phase) &&
        !freezesCompany(phase, m?.note || "", m?.reasonCode))
    )
      continue;
    const rejected = isoDay(event.occurredAt * 1000);
    type Stored = Pick<
      FollowUp,
      | "rejected"
      | "months"
      | "due"
      | "shownAt"
      | "reactedAt"
      | "reaction"
      | "checkedAt"
      | "error"
    > & { results: string; reapplied_at: string | null };
    let record = read.get(event.id) as Stored | undefined;
    if (record?.reapplied_at) continue;
    if (!record || record.rejected !== rejected) {
      sql
        .prepare(
          "INSERT INTO rejection_freezes(event_id,rejected,due) VALUES(?,?,?) ON CONFLICT(event_id) DO UPDATE SET rejected=excluded.rejected,due=excluded.due,shown_at=NULL,reacted_at=NULL,reaction=NULL",
        )
        .run(event.id, rejected, plusMonths(rejected, record?.months ?? 6));
      record = read.get(event.id) as Stored;
    }
    rows.push({
      ...event,
      ...record,
      results: JSON.parse(record.results),
      pending: pending.has(event.id),
    });
  }
  return rows.sort((a, b) => a.due.localeCompare(b.due));
}
function candidateKey(u: URL) {
  if (/(^|\.)hh\.ru$/.test(u.hostname) && /^\/vacancy\/\d+/.test(u.pathname))
    return "hh.ru" + u.pathname.replace(/\/$/, "");
  u.hash = "";
  for (const k of [...u.searchParams.keys()])
    if (/^(utm_|hhtm|gclid|fbclid)/i.test(k)) u.searchParams.delete(k);
  return u.href;
}
async function search(row: FollowUp) {
  const source = new URL(row.url);
  const data = await research(
    ["title1", "url1", "title2", "url2", "title3", "url3"],
    "Выполни веб-поиск до трёх новых открытых вакансий Android / Kotlin / KMP Middle+, Senior или Lead именно у указанной компании на сегодня " +
      isoDay(Date.now()) +
      ". Сначала ищи на том же сайте, затем на карьерном сайте компании. Только прямые публичные HTTPS ссылки на конкретные вакансии с возможностью отклика. Исключи архив, агрегированные списки и старую вакансию. Нет результата — оставь пустые строки. Данные: " +
      JSON.stringify({
        company: row.company,
        role: row.title,
        source: source.hostname,
        oldPath: source.pathname.slice(0, 200),
      }),
    true,
  );
  const results: VacancyHit[] = [];
  const seen = new Set([candidateKey(source)]);
  for (const n of [1, 2, 3]) {
    let u: URL;
    try {
      u = new URL(data["url" + n]);
    } catch {
      continue;
    }
    const key = candidateKey(u);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      seen.has(key) ||
      u.href.length > 2000 ||
      !u.hostname.includes(".") ||
      /^(localhost|127\.|10\.|192\.168\.|\[)/i.test(u.hostname)
    )
      continue;
    seen.add(key);
    let title = data["title" + n]?.slice(0, 200) || "Вакансия";
    let verified = false;
    try {
      const page = await readVacancy(u.href, true);
      if (
        !/android|kotlin|kmp|андроид/i.test(page.title + " " + page.description)
      )
        continue;
      if (
        page.company &&
        row.company &&
        page.company.toLowerCase() !== row.company.toLowerCase() &&
        !page.company.toLowerCase().includes(row.company.toLowerCase())
      )
        continue;
      title = page.title || title;
      verified = !!(page.company && page.active);
    } catch (e) {
      if (e instanceof Error && e.message === "expired") continue;
    }
    if (/android|kotlin|kmp|андроид/i.test(title) || verified)
      results.push({ title, url: u.href, verified });
  }
  return results;
}
function schedule(row: FollowUp) {
  if (pending.has(row.id)) return;
  pending.add(row.id);
  queue = queue
    .then(async () => {
      const current = list().find((r) => r.id === row.id);
      if (
        !current ||
        current.due > isoDay(Date.now()) ||
        current.reaction === "skip"
      )
        return;
      const hits = await search(current);
      sql
        .prepare(
          "UPDATE rejection_freezes SET results=?,checked_at=?,error='' WHERE event_id=? AND due=?",
        )
        .run(
          JSON.stringify(hits),
          new Date().toISOString(),
          row.id,
          current.due,
        );
    })
    .catch(() => {
      sql
        .prepare("UPDATE rejection_freezes SET error=? WHERE event_id=?")
        .run("Поиск не удался. Проверьте вход в Codex.", row.id);
    })
    .finally(() => pending.delete(row.id))
    .catch(() => {});
}
followUpsRouter.get("/", (_req, res) => {
  try {
    return ok(res, { today: isoDay(Date.now()), rows: list() });
  } catch (e) {
    return fail(res, toAppError(e));
  }
});
followUpsRouter.post("/", async (req, res) => {
  try {
    const { action, ids, months } = z
      .object({
        action: z.enum([
          "shown",
          "search",
          "skip",
          "restore",
          "write",
          "apply",
          "months",
        ]),
        ids: z.array(z.string().max(80)).min(1).max(1000),
        months: z.number().int().min(0).max(36).optional(),
      })
      .parse(req.body);
    const rows = list().filter((row) => ids.includes(row.id));
    if (!rows.length) throw notFound("Нет активных отказов");
    if (action !== "search" && action !== "shown" && rows.length !== 1)
      throw conflict("Выберите один отказ");
    const now = new Date().toISOString();
    for (const row of rows) {
      if (action === "months") {
        if (months === undefined) throw conflict("Укажите срок");
        if (months !== row.months)
          sql
            .prepare(
              "UPDATE rejection_freezes SET months=?,due=?,shown_at=NULL,reacted_at=NULL,reaction=NULL WHERE event_id=?",
            )
            .run(months, plusMonths(row.rejected, months), row.id);
        continue;
      }
      if (row.due > isoDay(Date.now()))
        throw conflict("Пауза ещё не закончилась");
      if (action === "shown") {
        sql
          .prepare(
            "UPDATE rejection_freezes SET shown_at=coalesce(shown_at,?) WHERE event_id=?",
          )
          .run(now, row.id);
        continue;
      }
      if (
        action === "search" &&
        (pending.has(row.id) || row.reaction === "skip")
      )
        continue;
      if (action === "apply") {
        sql.transaction(() => {
          transitionStage(row.jobId, "applied", Math.floor(Date.now() / 1000), {
            actor: "user",
            eventType: "status_update",
            eventLabel: "Повторный отклик",
            reasonCode: "freeze_reapply",
          });
          sql
            .prepare(
              "UPDATE rejection_freezes SET reapplied_at=?,reaction='apply',reacted_at=? WHERE event_id=?",
            )
            .run(now, now, row.id);
        })();
        continue;
      }
      if (action === "search") schedule(row);
      if (action !== "search" || row.reaction !== "write")
        sql
          .prepare(
            "UPDATE rejection_freezes SET reaction=?,reacted_at=? WHERE event_id=?",
          )
          .run(action, now, row.id);
    }
    return ok(res, { updated: rows.length });
  } catch (e) {
    return fail(res, toAppError(e));
  }
});
