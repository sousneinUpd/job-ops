import type Database from "better-sqlite3";
import { decideRun, type RunRequest, taskKey } from "./run-policy";

const leaseMs = 120_000;
const tasks: readonly RunRequest["task"][] = [
  "discovery",
  "availability",
  "inbox",
  "freezes",
  "prepare",
  "dry-run",
];

type QueueOwner = Pick<RunRequest, "scope" | "profileId">;
type EnqueueRequest = Pick<
  RunRequest,
  "task" | "trigger" | "enabled" | "scheduled" | "dueAt"
>;
type Mode = "ready" | "paused" | "stopped";
type ActiveStatus = "queued" | "running" | "waiting-network";
type FinishStatus = "done" | "failed" | "waiting-network";

export type LocalTaskRun = {
  id: number;
  task: RunRequest["task"];
  trigger: RunRequest["trigger"];
  status: ActiveStatus | FinishStatus | "cancelled";
  acceptedAt: number;
  updatedAt: number;
  attempts: number;
};

type Claim = Pick<LocalTaskRun, "id" | "attempts">;
type Admission = {
  decision: ReturnType<typeof decideRun>;
  id?: number;
};

const runFields = `
  id, task, trigger, status,
  accepted_at AS acceptedAt, updated_at AS updatedAt, attempts
`;

export function installTaskQueue(db: Database.Database): void {
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS local_task_queue_modes (
        owner_key TEXT PRIMARY KEY NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('ready', 'paused', 'stopped'))
      );

      CREATE TABLE IF NOT EXISTS local_task_queue_runs (
        id INTEGER PRIMARY KEY,
        owner_key TEXT NOT NULL,
        task TEXT NOT NULL CHECK (
          task IN ('discovery', 'availability', 'inbox', 'freezes', 'prepare', 'dry-run')
        ),
        trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'schedule')),
        status TEXT NOT NULL CHECK (
          status IN ('queued', 'running', 'waiting-network', 'done', 'failed', 'cancelled')
        ),
        accepted_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        lease_until INTEGER,
        CHECK ((status = 'running') = (lease_until IS NOT NULL))
      );

      CREATE UNIQUE INDEX IF NOT EXISTS local_task_queue_active_task
        ON local_task_queue_runs (owner_key, task)
        WHERE status IN ('queued', 'running', 'waiting-network');

      CREATE UNIQUE INDEX IF NOT EXISTS local_task_queue_running_owner
        ON local_task_queue_runs (owner_key)
        WHERE status = 'running';

      CREATE INDEX IF NOT EXISTS local_task_queue_history
        ON local_task_queue_runs (owner_key, accepted_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS local_task_queue_task_history
        ON local_task_queue_runs (owner_key, task, accepted_at DESC);
    `);
  }).immediate();
}

export function localQueue(
  db: Database.Database,
  owner: QueueOwner,
  clock = Date.now,
) {
  const { tenantId, userId } = owner.scope;
  const { profileId } = owner;
  // Copy the trusted owner once; every statement uses the full identity.
  const identity = { scope: { tenantId, userId }, profileId };
  taskKey({ ...identity, task: "discovery" });
  const ownerKey = JSON.stringify([tenantId, userId, profileId]);

  const readMode = db.prepare<[string], { mode: Mode }>(
    "SELECT mode FROM local_task_queue_modes WHERE owner_key = ?",
  );
  const writeMode = db.prepare(`
    INSERT INTO local_task_queue_modes (owner_key, mode) VALUES (?, ?)
    ON CONFLICT(owner_key) DO UPDATE SET mode = excluded.mode
  `);
  const cancel = db.prepare(`
    UPDATE local_task_queue_runs
    SET status = 'cancelled', updated_at = ?, lease_until = NULL
    WHERE owner_key = ? AND status IN ('queued', 'running', 'waiting-network')
  `);
  const activeTask = db.prepare<
    [string, RunRequest["task"]],
    { status: ActiveStatus }
  >(`
    SELECT status FROM local_task_queue_runs
    WHERE owner_key = ? AND task = ?
      AND status IN ('queued', 'running', 'waiting-network')
  `);
  const lastAccepted = db
    .prepare<[string, RunRequest["task"]], { acceptedAt: number | null }>(`
      SELECT MAX(accepted_at) AS acceptedAt FROM local_task_queue_runs
      WHERE owner_key = ? AND task = ?
    `)
    .safeIntegers(false);
  const insert = db.prepare(`
    INSERT INTO local_task_queue_runs
      (owner_key, task, trigger, status, accepted_at, updated_at)
    VALUES (?, ?, ?, 'queued', ?, ?)
  `);
  const running = db
    .prepare<[string], { id: number; leaseUntil: number }>(`
      SELECT id, lease_until AS leaseUntil FROM local_task_queue_runs
      WHERE owner_key = ? AND status = 'running'
    `)
    .safeIntegers(false);
  const nextQueued = db
    .prepare<[string], { id: number }>(`
      SELECT id FROM local_task_queue_runs
      WHERE owner_key = ? AND status = 'queued'
      ORDER BY accepted_at, id LIMIT 1
    `)
    .safeIntegers(false);
  const acquire = db
    .prepare<[number, number, string, number], LocalTaskRun>(`
      UPDATE local_task_queue_runs
      SET status = 'running', attempts = attempts + 1,
          updated_at = ?, lease_until = ?
      WHERE owner_key = ? AND id = ?
      RETURNING ${runFields}
    `)
    .safeIntegers(false);
  const renew = db.prepare(`
    UPDATE local_task_queue_runs
    SET updated_at = ?, lease_until = ?
    WHERE owner_key = ? AND id = ? AND attempts = ?
      AND status = 'running' AND lease_until > ?
  `);
  const complete = db.prepare(`
    UPDATE local_task_queue_runs
    SET status = ?, updated_at = ?, lease_until = NULL
    WHERE owner_key = ? AND id = ? AND attempts = ?
      AND status = 'running' AND lease_until > ?
  `);
  const resume = db.prepare(`
    UPDATE local_task_queue_runs
    SET status = 'queued', updated_at = ?
    WHERE owner_key = ? AND status = 'waiting-network'
  `);
  const history = db
    .prepare<[string], LocalTaskRun>(`
      SELECT ${runFields} FROM local_task_queue_runs WHERE owner_key = ?
      ORDER BY accepted_at DESC, id DESC LIMIT 100
    `)
    .safeIntegers(false);

  function mode(): Mode {
    return readMode.get(ownerKey)?.mode ?? "ready";
  }

  function currentTime() {
    const now = clock();
    if (!Number.isSafeInteger(now) || !Number.isSafeInteger(now + leaseMs)) {
      throw new Error("Invalid local task clock");
    }
    return now;
  }

  function validClaim(run: Claim) {
    return (
      run != null &&
      Number.isSafeInteger(run.id) &&
      Number.isSafeInteger(run.attempts) &&
      run.attempts > 0
    );
  }

  // Read admission state under a write lock, so independent connections
  // cannot both accept the same task from identical pre-insert state.
  const enqueue = db.transaction(
    ({
      task,
      trigger,
      enabled,
      scheduled,
      dueAt,
    }: EnqueueRequest): Admission => {
      if (!tasks.includes(task)) {
        throw new Error("Unknown local task");
      }
      if (trigger !== "manual" && trigger !== "schedule") {
        throw new Error("Unknown local task trigger");
      }
      const queueMode = mode();
      const status =
        queueMode === "ready"
          ? (activeTask.get(ownerKey, task)?.status ?? "ready")
          : queueMode;
      const lastAcceptedAt =
        lastAccepted.get(ownerKey, task)?.acceptedAt ?? undefined;
      const now = clock();
      const decision = decideRun({
        task,
        trigger,
        enabled,
        scheduled,
        dueAt,
        ...identity,
        status,
        now,
        lastAcceptedAt,
      });
      if (decision !== "enqueue") return { decision };

      const { lastInsertRowid } = insert.run(ownerKey, task, trigger, now, now);
      return { decision, id: Number(lastInsertRowid) };
    },
  );

  const setMode = db.transaction((next: Mode) => {
    writeMode.run(ownerKey, next);
    if (next === "stopped") {
      cancel.run(currentTime(), ownerKey);
    }
  });

  const claim = db.transaction((): LocalTaskRun | undefined => {
    if (mode() !== "ready") return undefined;
    const now = currentTime();
    const existing = running.get(ownerKey);
    if (existing && existing.leaseUntil > now) return undefined;

    // Recover an expired assignment before handing out another task.
    const candidate = existing ?? nextQueued.get(ownerKey);
    if (!candidate) return undefined;
    return acquire.get(now, now + leaseMs, ownerKey, candidate.id);
  });

  const heartbeat = db.transaction((run: Claim): boolean => {
    if (!validClaim(run)) return false;
    const now = currentTime();
    return (
      renew.run(now, now + leaseMs, ownerKey, run.id, run.attempts, now)
        .changes === 1
    );
  });

  const finish = db.transaction((run: Claim, status: FinishStatus): boolean => {
    if (
      !validClaim(run) ||
      (status !== "done" && status !== "failed" && status !== "waiting-network")
    ) {
      return false;
    }
    const now = currentTime();
    return (
      complete.run(status, now, ownerKey, run.id, run.attempts, now).changes ===
      1
    );
  });

  const resumeNetwork = db.transaction(
    () => resume.run(currentTime(), ownerKey).changes,
  );

  return {
    enqueue: enqueue.immediate,
    mode,
    setMode: setMode.immediate,
    claim: claim.immediate,
    heartbeat: heartbeat.immediate,
    finish: finish.immediate,
    resumeNetwork: resumeNetwork.immediate,
    recent: () => history.all(ownerKey),
  };
}
