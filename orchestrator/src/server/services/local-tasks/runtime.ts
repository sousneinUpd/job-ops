import { conflict } from "@infra/errors";
import { logger } from "@infra/logger";
import { getRequestId } from "@infra/request-context";
import { jobKey } from "@shared/android-profile";
import type { DiscoveryState } from "@shared/discovery";
import { defaultSearch, type SearchSettings } from "@shared/discovery";
import type {
  AgentAction,
  AgentSchedule,
  AgentState,
} from "@shared/local-agents";
import { isoDay } from "@shared/reapply";
import type Database from "better-sqlite3";
import { discover } from "./discovery";
import { type LocalTaskRun, localQueue } from "./queue";
import { searchSettingsSchema } from "./regional-search";
import { installAgentTables } from "./tables";

type Owner = { tenant: string; user: string; profile: string };
type Config = Owner & { schedule: string; configured_at: number };
const defaults: AgentSchedule = {
  enabled: false,
  hour: 10,
  tasks: ["dry-run", "freezes"],
};

function inspect(
  db: Database.Database,
  owner: Owner,
  run: LocalTaskRun,
  now: number,
) {
  if (run.task === "dry-run") {
    const counts = db
      .prepare(`SELECT count(*) AS total,
      count(*) FILTER (WHERE trim(coalesce(job_description,''))='') AS missing,
      count(*) FILTER (WHERE trim(coalesce(salary,''))='' AND salary_min_amount IS NULL AND salary_max_amount IS NULL) AS unpaid
      FROM jobs WHERE tenant_id=? AND user_id=?`)
      .get(owner.tenant, owner.user) as {
      total: number;
      missing: number;
      unpaid: number;
    };
    return `Вакансий: ${counts.total} · без описания: ${counts.missing} · без зарплаты: ${counts.unpaid}`;
  }
  if (run.task === "freezes") {
    if (
      !db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='rejection_freezes'",
        )
        .get()
    )
      return "Нет зарегистрированных фризов";
    const counts = db
      .prepare(`SELECT count(*) AS total, count(*) FILTER (WHERE f.due<=?) AS due
      FROM rejection_freezes f JOIN stage_events e ON e.id=f.event_id
      JOIN jobs j ON j.id=e.application_id
      WHERE j.tenant_id=? AND j.user_id=? AND e.tenant_id=j.tenant_id AND e.user_id=j.user_id
      AND f.reapplied_at IS NULL AND e.outcome='rejected'
      AND NOT EXISTS (SELECT 1 FROM stage_events later WHERE later.application_id=e.application_id
        AND later.tenant_id=e.tenant_id AND later.user_id=e.user_id AND later.rowid>e.rowid
        AND later.to_stage IN ('applied','closed'))`)
      .get(isoDay(now), owner.tenant, owner.user) as {
      total: number;
      due: number;
    };
    return `Фризов: ${counts.total} · истекло: ${counts.due} · в ожидании: ${counts.total - counts.due}`;
  }
  throw new Error("Unregistered local task");
}

export function createLocalAgents(
  db: Database.Database,
  clock = Date.now,
  lookup: typeof discover = discover,
) {
  installAgentTables(db);
  const read = db.prepare<[string, string, string], Config>(
    "SELECT * FROM local_agent_profiles WHERE tenant=? AND user=? AND profile=?",
  );
  const save =
    db.prepare(`INSERT INTO local_agent_profiles(tenant,user,profile,schedule,configured_at) VALUES(?,?,?,?,?)
    ON CONFLICT(tenant,user,profile) DO UPDATE SET schedule=excluded.schedule, configured_at=excluded.configured_at`);
  const result = db.prepare<[number], { summary: string }>(
    "SELECT summary FROM local_agent_results WHERE run_id=?",
  );
  const record = db.prepare(
    "INSERT INTO local_agent_results(run_id,summary) VALUES(?,?)",
  );
  const queue = (o: Owner) =>
    localQueue(
      db,
      { scope: { tenantId: o.tenant, userId: o.user }, profileId: o.profile },
      clock,
    );

  function state(owner: Owner): AgentState {
    const q = queue(owner);
    const config = read.get(owner.tenant, owner.user, owner.profile);
    return {
      mode: q.mode(),
      schedule: config
        ? JSON.parse(config.schedule)
        : structuredClone(defaults),
      runs: q.recent().map((run) => ({
        ...run,
        summary: result.get(run.id)?.summary ?? null,
      })),
    };
  }

  const controllers = new Map<string, AbortController>();
  const key = (o: Owner) => JSON.stringify([o.tenant, o.user, o.profile]);
  function readSnapshot(owner: Owner): DiscoveryState {
    const row = db
      .prepare(
        "SELECT snapshot FROM local_discovery WHERE tenant=? AND user=? AND profile=?",
      )
      .get(owner.tenant, owner.user, owner.profile) as
      | { snapshot: string }
      | undefined;
    if (!row) return { updatedAt: null, hits: [], reports: [] };
    return JSON.parse(row.snapshot);
  }
  const readView = db.prepare<
    [string, string, string, string],
    { viewed_at: number }
  >(
    "SELECT viewed_at FROM local_discovery_views WHERE tenant=? AND user=? AND profile=? AND job_key=?",
  );
  function setViewed(owner: Owner, url: string, viewed: boolean) {
    return db
      .transaction(() => {
        if (!readSnapshot(owner).hits.some((hit) => hit.url === url))
          throw conflict(
            "Вакансии нет в текущей подборке. Обновите результаты поиска.",
          );
        const keys = [
          owner.tenant,
          owner.user,
          owner.profile,
          jobKey(url),
        ] as const;
        if (!viewed) {
          db.prepare(
            "DELETE FROM local_discovery_views WHERE tenant=? AND user=? AND profile=? AND job_key=?",
          ).run(...keys);
          return { viewedAt: null };
        }
        const viewedAt = readView.get(...keys)?.viewed_at ?? clock();
        db.prepare(
          "INSERT OR IGNORE INTO local_discovery_views(tenant,user,profile,job_key,viewed_at) VALUES(?,?,?,?,?)",
        ).run(...keys, viewedAt);
        return { viewedAt };
      })
      .immediate();
  }
  function discovery(owner: Owner): DiscoveryState {
    const data = readSnapshot(owner);
    if (!data.hits.length) return data;
    const links = db
      .prepare(
        "SELECT job_url FROM jobs WHERE tenant_id=? AND user_id=? AND status IN ('applied','in_progress')",
      )
      .all(owner.tenant, owner.user) as { job_url: string }[];
    const known = new Set(links.map((j) => jobKey(j.job_url)));
    for (const h of data.hits) {
      const normalized = jobKey(h.url);
      h.duplicate = known.has(normalized);
      h.viewedAt =
        readView.get(owner.tenant, owner.user, owner.profile, normalized)
          ?.viewed_at ?? null;
    }
    return data;
  }
  function searchSettings(owner: Owner, next?: SearchSettings): SearchSettings {
    const keys = [owner.tenant, owner.user, owner.profile] as const;
    if (next) {
      const valid = searchSettingsSchema.parse(next);
      db.prepare(
        "INSERT OR REPLACE INTO local_discovery_settings(tenant,user,profile,config) VALUES(?,?,?,?)",
      ).run(...keys, JSON.stringify(valid));
      return valid;
    }
    const row = db
      .prepare(
        "SELECT config FROM local_discovery_settings WHERE tenant=? AND user=? AND profile=?",
      )
      .get(...keys) as { config: string } | undefined;
    return row
      ? searchSettingsSchema.parse(JSON.parse(row.config))
      : structuredClone(defaultSearch);
  }
  async function runDiscovery(owner: Owner) {
    const controller = new AbortController();
    controllers.set(key(owner), controller);
    try {
      const snapshot = await lookup(
        AbortSignal.any([controller.signal, AbortSignal.timeout(85000)]),
        searchSettings(owner),
      );
      controller.signal.throwIfAborted();
      if (!snapshot.reports.some((r) => !r.error)) throw Error("Unavailable");
      return snapshot;
    } finally {
      if (controllers.get(key(owner)) === controller)
        controllers.delete(key(owner));
    }
  }
  async function runOne(owner: Owner) {
    if (!db.open) return;
    try {
      const q = queue(owner);
      const run = q.claim();
      if (!run) return;
      let summary: string;
      let snapshot: DiscoveryState | undefined;
      let outcome: "done" | "failed" = "done";
      try {
        if (run.task === "discovery") {
          snapshot = await runDiscovery(owner);
          summary =
            "Найдено " +
            snapshot.hits.length +
            " · РФ " +
            snapshot.hits.filter((h) => h.region === "ru").length +
            " · СНГ " +
            snapshot.hits.filter((h) => h.region === "cis").length +
            " · Мир " +
            snapshot.hits.filter((h) => h.region === "world").length;
        } else summary = inspect(db, owner, run, clock());
      } catch {
        outcome = "failed";
        summary =
          run.task === "discovery"
            ? "Поиск не завершён. Предыдущие результаты сохранены."
            : "Не удалось проверить локальные записи";
        logger.warn("Local inspection failed", {
          requestId: getRequestId(),
          runId: run.id,
          task: run.task,
        });
      }
      if (!db.open) return;
      db.transaction(() => {
        if (q.finish(run, outcome)) {
          record.run(run.id, summary);
          if (snapshot && outcome === "done")
            db.prepare(
              "INSERT OR REPLACE INTO local_discovery(tenant,user,profile,snapshot) VALUES(?,?,?,?)",
            ).run(
              owner.tenant,
              owner.user,
              owner.profile,
              JSON.stringify(snapshot),
            );
        }
      }).immediate();
      setImmediate(runOne, owner);
    } catch {
      logger.error("Local queue unavailable", { requestId: getRequestId() });
    }
  }

  function control(owner: Owner, action: AgentAction) {
    const snapshot = db
      .transaction(() => {
        const keys = [owner.tenant, owner.user, owner.profile] as const;
        const q = queue(owner);
        if (action.action === "schedule" || !read.get(...keys)) {
          save.run(
            ...keys,
            JSON.stringify(
              action.action === "schedule" ? action.schedule : defaults,
            ),
            clock(),
          );
        }
        if (action.action === "mode") q.setMode(action.mode);
        if (action.action === "resume-network") q.resumeNetwork();
        if (action.action === "run") {
          const { decision } = q.enqueue({
            task: action.task,
            trigger: "manual",
            enabled: true,
            scheduled: false,
            dueAt: null,
          });
          if (decision !== "enqueue")
            throw conflict("Задача уже запущена или очередь приостановлена");
        }
        return state(owner);
      })
      .immediate();
    if (action.action === "mode" && action.mode === "stopped")
      controllers.get(key(owner))?.abort();
    if (snapshot.mode === "ready") setImmediate(runOne, owner);
    return snapshot;
  }

  function tick() {
    if (!db.open) return;
    const owners = db
      .prepare("SELECT tenant,user,profile FROM local_agent_profiles")
      .all() as Owner[];
    for (const owner of owners) {
      try {
        db.transaction(() => {
          const config = read.get(owner.tenant, owner.user, owner.profile);
          if (!config) return;
          const schedule: AgentSchedule = JSON.parse(config.schedule);
          if (!schedule.enabled) return;
          const now = clock();
          const slot = new Date(now);
          slot.setHours(schedule.hour, 0, 0, 0);
          if (slot.getTime() > now) slot.setDate(slot.getDate() - 1);
          if (slot.getTime() < config.configured_at) return;
          const q = queue(owner);
          for (const task of schedule.tasks) {
            q.enqueue({
              task,
              trigger: "schedule",
              enabled: true,
              scheduled: true,
              dueAt: slot.getTime(),
            });
          }
        }).immediate();
        runOne(owner);
      } catch {
        logger.warn("Local schedule unavailable", {
          requestId: getRequestId(),
        });
      }
    }
  }
  return { state, control, tick, discovery, setViewed, searchSettings };
}
