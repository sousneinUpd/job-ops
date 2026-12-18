import { createHash } from "node:crypto";
import { notFound, toAppError } from "@infra/errors";
import { fail, ok } from "@infra/http";
import { db, schema } from "@server/db";
import {
  initialCreationRank,
  rejectionOrder,
} from "@server/services/applicationTracking";
import {
  companyBucket,
  groupChecks,
  scanCompany,
} from "@server/services/company-scan";
import { companyTree } from "@server/services/company-tracker";
import { research } from "@server/services/interview-research";
import {
  inspectPosition,
  type PositionResult,
  publicPosting,
} from "@server/services/position-check";
import { archived, rejectionKinds } from "@server/services/rejection-kind";
import { verifyHit } from "@server/services/verify-opening";
import {
  getPrivateDataScope,
  privateDataScopeFilter,
} from "@server/tenancy/private-scope";
import {
  bucket,
  classify,
  employerKey,
  type Report,
} from "@shared/availability";
import { isoDay } from "@shared/reapply";
import { and, asc, inArray, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
export const watchRouter = Router();
const client = db.$client;
const pending = new Set<string>();
const queues = [Promise.resolve(), Promise.resolve()];
let turn = 0;
function list() {
  client.exec(`CREATE TABLE IF NOT EXISTS job_watch(job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,event TEXT,mode TEXT,contact TEXT,note TEXT);
CREATE TABLE IF NOT EXISTS position_checks(job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,event TEXT,link TEXT,report TEXT,confirmed TEXT);
CREATE TABLE IF NOT EXISTS employer_watch(scope TEXT,company TEXT,report TEXT,PRIMARY KEY(scope,company))`);
  const j = schema.jobs,
    t = schema.stageEvents;
  const scope = getPrivateDataScope().scopeKey;
  const events = db
    .select({
      job: t.applicationId,
      title: t.title,
      outcome: t.outcome,
      ord: sql<number>`rowid`,
      id: t.id,
      meta: t.metadata,
      from: t.fromStage,
      at: t.occurredAt,
      stage: t.toStage,
    })
    .from(t)
    .where(privateDataScopeFilter(t))
    .orderBy(
      asc(initialCreationRank),
      asc(rejectionOrder),
      asc(t.occurredAt),
      sql`rowid ASC`,
    )
    .all();
  const kind = rejectionKinds();
  const latest = new Map(events.map((e) => [e.job, e]));
  const positionRead = client.prepare(
    "select report,confirmed from position_checks where job_id=? and event=? and link=?",
  );
  const manual = client.prepare("select * from job_watch where job_id=?");
  const read = client
    .prepare("select report from employer_watch where scope=? and company=?")
    .pluck();
  const vacancies = db
    .select({
      id: j.id,
      name: j.employer,
      title: j.title,
      link: j.jobUrl,
      updatedAt: j.updatedAt,
      date: j.appliedAt,
      outcome: j.outcome,
    })
    .from(j)
    .where(
      and(
        privateDataScopeFilter(j),
        inArray(j.status, ["applied", "in_progress"]),
      ),
    )
    .all();
  const tree = companyTree(
    scope,
    vacancies,
    [...events].sort((a, b) => a.ord - b.ord),
    kind,
  );
  const rows = vacancies.map((row) => {
    const node = tree.get(row.id)!;
    const ev = latest.get(row.id),
      event = ev?.id || "",
      stage = ev?.stage || "applied";
    const key = employerKey(row.name, row.id);
    const m = manual.get(row.id) as
      | { event: string; mode: string; contact: string; note: string }
      | undefined;
    const current = m?.event === event ? m : undefined;
    const date = ev ? isoDay(ev.at * 1000) : row.date?.slice(0, 10) || "";
    const contact = current?.contact || date;
    const report = JSON.parse(String(read.get(scope, key) || "null")) as
      | (Report & { snapshot?: string })
      | null;
    const mode =
      row.outcome === "withdrawn" ? "withdrawn" : current?.mode || "";
    const saved = positionRead.get(row.id, event, row.link) as
      | { report: string | null; confirmed: string | null }
      | undefined;
    const position = saved?.report
      ? (JSON.parse(saved.report) as PositionResult)
      : null;
    const confirmed = saved?.confirmed || "";
    const category =
      ev && row.outcome === "rejected" && stage === "closed"
        ? kind(event, row.link, ev.from, ev.meta)
        : null;
    const historic = !!category && !!ev && archived(ev.at, ev.meta);
    const review = category === "automatic" || category === "unconfirmed";

    return {
      ...node,
      updatedAt: row.updatedAt,
      category,
      historic,
      review,
      title: row.title,
      link: row.link,
      position,
      confirmed,
      checking: checking.has(row.id),
      id: row.id,
      name: row.name,
      key,
      event,
      stage,
      contact,
      mode,
      note:
        current?.note ||
        (category && (ev?.meta as { note?: string })?.note) ||
        (mode === "withdrawn" &&
          (ev?.meta as { note?: string } | null)?.note) ||
        "",
      report,
      pending: pending.has(scope + "|" + key),
      bucket: bucket(stage, contact, isoDay(Date.now()), mode),
    };
  });
  for (const group of groupChecks(rows).values()) {
    const snapshot = fingerprint(group);
    for (const r of group) {
      if (r.report?.snapshot !== snapshot) r.report = null;
      r.bucket = companyBucket(r);
      // Keep the underlying mode in job_watch so it resumes only after expiry.
      if (r.hold && r.bucket !== "board" && r.bucket !== "withdrawn") {
        r.bucket = "freeze";
      }
    }
  }
  return rows;
}
function fingerprint(
  rows: {
    id: string;
    event: string;
    link: string;
    confirmed: string;
    category: string | null;
  }[],
) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        rows
          .map((r) => [r.id, r.event, r.link, r.confirmed, r.category])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ),
    )
    .digest("hex");
}
type Row = ReturnType<typeof list>[number];
async function inspect(row: Row) {
  const result = await inspectPosition(row);
  if (row.position?.state === "closed" && result.state === "unknown") {
    result.state = "closed";
    result.note = "Ранее подтверждено закрытие. " + result.note;
  }
  client
    .prepare(`INSERT INTO position_checks(job_id,event,link,report) SELECT id,?,?,? FROM jobs WHERE id=? AND job_url=?
 ON CONFLICT(job_id) DO UPDATE SET event=excluded.event,link=excluded.link,report=excluded.report,confirmed=CASE WHEN position_checks.event=excluded.event AND position_checks.link=excluded.link THEN position_checks.confirmed END`)
    .run(row.event, row.link, JSON.stringify(result), row.id, row.link);

  return result;
}
const checking = new Set<string>();
const lanes = [Promise.resolve(), Promise.resolve()];
let turnIndex = 0;
function checkPosition(row: Row) {
  if (
    (row.stage !== "applied" && !row.review) ||
    checking.has(row.id) ||
    row.pending
  )
    return;
  checking.add(row.id);
  const i = turnIndex++ % lanes.length;
  lanes[i] = lanes[i]
    .then(async () => {
      await inspect(row);
      client
        .prepare("delete from employer_watch where scope=? and company=?")
        .run(getPrivateDataScope().scopeKey, row.key);
      await new Promise((resolve) => setTimeout(resolve, 900));
    })
    .finally(() => checking.delete(row.id))
    .catch(() => {});
}
async function catalog(row: Row): Promise<Report> {
  const data = await research(
    ["result", "career", "hh", "habr", "hit", "title", "complete", "note"],
    "Проверь открытые вакансии Android, Kotlin Android, KMP (middle, senior или lead) на " +
      isoDay(Date.now()) +
      " у работодателя " +
      JSON.stringify(row.name) +
      ". Не учитывай другие компании группы, backend, стажёров и архив. Ищи до первой подходящей действующей вакансии, затем сразу верни результат. Открой карьерный каталог компании, hh.ru и career.habr.com по этому работодателю. Верни публичные HTTPS URL реально просмотренных каталогов с фильтром работодателя в career, hh, habr. Если проверена действующая вакансия с возможностью отклика, result=open, hit=прямая ссылка, title=название. Только если ВСЕ три списка доступны и просмотрены полностью и на них нет таких вакансий, complete=yes и result=empty. Блокировки, неполная выдача, пустые сниппеты, отсутствие сайта или профиля, устаревшие данные — result=unknown, complete=no. Не заполняй недоступные ссылки. В note конкретно укажи результат и ограничения.",
    true,
  );
  return verifyHit(classify(data, new Date().toISOString()), row.key);
}
function schedule(group: Row[], force: boolean) {
  const row = group[0];
  if (!row || group.some((r) => r.checking)) return;
  const scope = getPrivateDataScope().scopeKey,
    key = scope + "|" + row.key;
  if (pending.has(key) || row.key.startsWith("unknown:")) return;
  const age = Date.now() - Date.parse(row.report?.checked || "");
  if (
    age <
    (force ? 60000 : row.report?.state === "unknown" ? 86400000 : 604800000)
  )
    return;
  pending.add(key);
  const lane = turn++ % queues.length;
  queues[lane] = queues[lane]
    .then(async () => {
      let report: Report;
      try {
        report = await scanCompany(
          group,
          publicPosting,
          inspect,
          () => catalog(row),
          force,
        );
      } catch {
        report = {
          state: "unknown",
          links: [],
          checked: new Date().toISOString(),
          note: "Ошибка поиска. Проверьте подключение Codex.",
        };
      }
      client
        .prepare(
          "insert or replace into employer_watch(scope,company,report) values(?,?,?)",
        )
        .run(
          scope,
          row.key,
          JSON.stringify({ ...report, snapshot: fingerprint(group) }),
        );
    })
    .finally(() => pending.delete(key))
    .catch(() => {});
}
// Editing a contact must not save a temporary hold over a previous manual choice.
function responseRows() {
  return list().map((row) =>
    row.hold && row.bucket === "freeze" ? { ...row, mode: "freeze" } : row,
  );
}
watchRouter.get("/", (_req, res) => {
  try {
    return ok(res, responseRows());
  } catch (e) {
    return fail(res, toAppError(e));
  }
});
watchRouter.post("/", (req, res) => {
  try {
    const { action, id, date } = z
      .object({
        action: z.enum([
          "auto",
          "personal",
          "automatic",
          "vacancy",
          "one",
          "all",
          "confirmClosed",
          "undoClosed",
          "check",
          "silent",
          "matching",
          "freeze",
          "board",
          "contact",
          "reset",
        ]),
        id: z.string().optional(),
        date: z.string().date().optional(),
      })
      .parse(req.body);
    const rows = list();
    if (action === "all" || action === "auto") {
      for (const group of groupChecks(rows).values()) {
        if (group.some((r) => r.hold || r.mode === "freeze")) continue;
        if (
          !group.some(
            (r) =>
              !r.historic &&
              (r.stage === "applied" ||
                r.review ||
                r.category === "vacancy" ||
                r.mode === "matching"),
          )
        )
          continue;
        if (
          action === "auto" &&
          !group.some(
            (r) =>
              r.stage !== "closed" &&
              !r.confirmed &&
              r.position?.state !== "closed" &&
              ["silent", "empty", "matching"].includes(r.bucket),
          )
        )
          continue;
        schedule(group, action === "all");
      }
    } else {
      const row = rows.find((r) => r.id === id);
      if (!row || (row.stage === "closed" && !row.category))
        throw notFound("Нет активной карточки");
      if (
        action === "silent" &&
        (row.stage !== "applied" || row.hold || row.bucket === "empty")
      )
        throw notFound("Нет активного отклика");
      if (
        action === "automatic" ||
        action === "personal" ||
        action === "vacancy"
      ) {
        if (!row.category) throw notFound("Нет отказа");
        client
          .prepare(
            "insert or replace into rejection_labels(event_id,kind) values(?,?)",
          )
          .run(row.event, action);
      } else if (action === "one") checkPosition(row);
      else if (action === "confirmClosed" || action === "undoClosed") {
        if (row.stage !== "applied") throw notFound("Нет отклика");
        if (action === "confirmClosed") {
          client
            .prepare(
              "insert into position_checks(job_id,event,link,confirmed) values(?,?,?,?) on conflict(job_id) do update set event=excluded.event,link=excluded.link,confirmed=excluded.confirmed,report=case when position_checks.event=excluded.event and position_checks.link=excluded.link then position_checks.report end",
            )
            .run(
              row.id,
              row.event,
              row.link,
              "Закрытие подтверждено вручную · " + isoDay(Date.now()),
            );
        } else
          client
            .prepare("update position_checks set confirmed=null where job_id=?")
            .run(row.id);
        client
          .prepare(
            "update job_watch set mode='' where job_id=? and mode='board'",
          )
          .run(row.id);
      } else if (action === "check")
        schedule(
          rows.filter((r) => r.companyId === row.companyId),
          true,
        );
      else {
        if (action === "contact" && (!date || date > isoDay(Date.now())))
          throw notFound("Проверьте дату");
        const contact = action === "contact" ? date : row.contact;
        const mode =
          action === "reset"
            ? ""
            : action === "contact"
              ? row.mode === "board"
                ? ""
                : row.mode
              : action;
        client
          .prepare(
            "insert or replace into job_watch(job_id,event,mode,contact,note) values(?,?,?,?,?)",
          )
          .run(row.id, row.event, mode, contact, row.note);
      }
      // Only explicit edits change recency. Polling and checking a posting must not reorder the board.
      if (action !== "check" && action !== "one")
        client
          .prepare("update jobs set updated_at=? where id=?")
          .run(new Date().toISOString(), row.id);
    }
    return ok(res, responseRows());
  } catch (e) {
    return fail(res, toAppError(e));
  }
});
