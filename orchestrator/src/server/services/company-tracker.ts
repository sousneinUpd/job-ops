import { createHash } from "node:crypto";
import { db } from "@server/db";
import { employerKey, freezesCompany } from "@shared/availability";
import { isoDay, plusMonths } from "@shared/reapply";
import type { Kind } from "./rejection-kind";

type Event = {
  id: string;
  job: string;
  from: string | null;
  stage: string;
  at: number;
  meta: unknown;
  outcome: string | null;
  title: string;
};
type Meta = {
  reasonCode?: string;
  note?: string;
  rejectionStage?: string;
  eventType?: string;
};
type Vacancy = { id: string; name: string; link: string };
type Hold = {
  until: string | null;
  job: string;
  event: string;
  stage: string;
  reason: string;
};
function meta(e: Event) {
  return (e.meta || {}) as Meta;
}
export function splitAttempts(events: Event[]) {
  const attempts: Event[][] = [];
  // Insertion order defines membership. Editing a date only reorders the timeline.
  for (const e of events) {
    const m = meta(e);
    if (
      !attempts.length ||
      (e.stage === "applied" &&
        m.eventType !== "note" &&
        (e.from === "closed" ||
          m.reasonCode === "freeze_reapply" ||
          m.reasonCode === "new_attempt"))
    )
      attempts.push([]);
    attempts[attempts.length - 1].push(e);
  }
  return attempts;
}
export function companyHold(
  e: Event,
  kind: Kind,
  months = 6,
  today = isoDay(Date.now()),
): Hold | null {
  const m = meta(e),
    stage = m.rejectionStage || e.from || "",
    reason = m.note?.trim() || "";
  if (
    kind !== "personal" ||
    e.stage !== "closed" ||
    e.outcome !== "rejected" ||
    m.eventType === "note"
  )
    return null;
  if (!freezesCompany(stage, reason, m.reasonCode)) return null;
  if (months <= 0) return null;
  if (m.reasonCode === "undated_history")
    return { until: null, job: e.job, event: e.id, stage, reason };
  const date = isoDay(e.at * 1000),
    until = plusMonths(date, months);
  return date <= today && until > today
    ? { until, job: e.job, event: e.id, stage, reason }
    : null;
}
export function companyTree(
  scope: string,
  jobs: Vacancy[],
  events: Event[],
  kind: (
    id: string,
    url: string,
    from: string | null,
    metadata: unknown,
  ) => Kind,
) {
  const sql = db.$client;
  sql.exec(`CREATE TABLE IF NOT EXISTS application_companies(id TEXT PRIMARY KEY,scope TEXT NOT NULL,employer_key TEXT NOT NULL,UNIQUE(scope,employer_key));
 CREATE TABLE IF NOT EXISTS company_vacancies(job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,company_id TEXT NOT NULL REFERENCES application_companies(id));
 CREATE TABLE IF NOT EXISTS application_attempts(id TEXT PRIMARY KEY REFERENCES stage_events(id) ON DELETE CASCADE,job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS attempt_events(event_id TEXT PRIMARY KEY REFERENCES stage_events(id) ON DELETE CASCADE,attempt_id TEXT NOT NULL REFERENCES application_attempts(id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS attempt_snapshots(next_event TEXT PRIMARY KEY REFERENCES stage_events(id) ON DELETE CASCADE,data TEXT NOT NULL);`);
  const table = (name: string) =>
    sql
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(name);
  const info = table("interview_info")
    ? sql.prepare("select data from interview_info where job_id=?").pluck()
    : null;
  if (info)
    sql.exec(`CREATE TRIGGER IF NOT EXISTS capture_previous_attempt AFTER INSERT ON stage_events
 WHEN NEW.to_stage='applied' AND (NEW.metadata IS NULL OR json_valid(NEW.metadata)) AND coalesce(json_extract(NEW.metadata,'$.eventType'),'')!='note' AND (NEW.from_stage='closed' OR json_extract(NEW.metadata,'$.reasonCode') IN ('freeze_reapply','new_attempt'))
 BEGIN INSERT OR IGNORE INTO attempt_snapshots SELECT NEW.id,data FROM interview_info WHERE job_id=NEW.application_id; END;`);
  const months = table("rejection_freezes")
    ? sql
        .prepare("select months from rejection_freezes where event_id=?")
        .pluck()
    : null;
  const snapshot = sql
    .prepare("select data from attempt_snapshots where next_event=?")
    .pluck();
  const company = sql.prepare(
    "insert or ignore into application_companies values(?,?,?)",
  );
  const vacancy = sql.prepare(
    "insert into company_vacancies values(?,?) on conflict(job_id) do update set company_id=excluded.company_id where company_id<>excluded.company_id",
  );
  const add = sql.prepare(
    "insert or ignore into application_attempts values(?,?)",
  );
  const link = sql.prepare(
    "insert into attempt_events values(?,?) on conflict(event_id) do update set attempt_id=excluded.attempt_id where attempt_id<>excluded.attempt_id",
  );
  const byJob = new Map<string, Event[]>(),
    holds = new Map<string, Hold>();
  for (const e of events) {
    const group = byJob.get(e.job) || [];
    group.push(e);
    byJob.set(e.job, group);
  }
  const project = () =>
    jobs.map((job) => {
      const key = employerKey(job.name, job.id);
      const companyId = createHash("sha256")
        .update(JSON.stringify([scope, key]))
        .digest("hex");
      company.run(companyId, scope, key);
      vacancy.run(job.id, companyId);
      const groups = splitAttempts(byJob.get(job.id) || []);
      const attempts = groups.map((group, i) => {
        const id = group[0].id;
        add.run(id, job.id);
        for (const e of group) {
          link.run(e.id, id);
          if (e.stage !== "closed") continue;
          const hold = companyHold(
            e,
            kind(e.id, job.link, e.from, e.meta),
            Number(months?.get(e.id) ?? 6),
          );
          if (
            hold &&
            (!holds.has(companyId) ||
              (hold.until ?? "") > (holds.get(companyId)?.until || ""))
          )
            holds.set(companyId, hold);
        }
        const next = groups[i + 1]?.[0];
        const data = JSON.parse(
          String((next ? snapshot.get(next.id) : info?.get(job.id)) || "{}"),
        );
        const contact = [data.name, data.tg, data.mail]
          .filter(Boolean)
          .join(" · ");
        return {
          id,
          contact,
          events: group
            .map((e) => ({
              id: e.id,
              stage: e.stage,
              title: e.title,
              at: meta(e).reasonCode === "undated_history" ? null : e.at,
              note: meta(e).note || "",
              outcome: e.outcome,
              after: meta(e).rejectionStage || e.from,
            }))
            .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity)),
        };
      });
      return { job: job.id, companyId, attempts };
    });
  const rows: ReturnType<typeof project> = sql.transaction(project)();
  return new Map(
    rows.map((row) => [
      row.job,
      { ...row, hold: holds.get(row.companyId) || null },
    ]),
  );
}
