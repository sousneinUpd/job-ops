import type { PrivateDataScope } from "@server/tenancy/private-scope";

const dayMs = 24 * 60 * 60 * 1000;

type TaskIdentity = {
  scope: Pick<PrivateDataScope, "tenantId" | "userId">;
  profileId: string;
  task:
    | "discovery"
    | "availability"
    | "inbox"
    | "freezes"
    | "prepare"
    | "dry-run";
};

export type RunRequest = TaskIdentity & {
  trigger: "manual" | "schedule";
  enabled: boolean;
  scheduled: boolean;
  status:
    | "ready"
    | "paused"
    | "stopped"
    | "queued"
    | "running"
    | "waiting-network";
  // UTC milliseconds. The caller computes the latest local schedule slot.
  dueAt: number | null;
  now: number;
  lastAcceptedAt?: number;
};

// Use the authenticated server scope, never an identity from the request body.
// JSON tuples avoid collisions between identifiers containing separators.
export function taskKey({ scope, profileId, task }: TaskIdentity) {
  const { tenantId, userId } = scope;
  if (
    !tenantId.trim() ||
    !profileId.trim() ||
    (userId !== null && !userId.trim())
  ) {
    throw new Error("Missing local task owner or profile");
  }
  return JSON.stringify([tenantId, userId, profileId, task]);
}

// Evaluate against current state inside the same transaction as the queue insert.
// Admission alone does not acquire a lock or authorize external delivery.
export function decideRun(request: RunRequest) {
  taskKey(request);
  const { enabled, status, now, trigger, scheduled, dueAt, lastAcceptedAt } =
    request;
  if (!enabled) return "disabled";
  if (status !== "ready") return status;
  if (!Number.isSafeInteger(now)) return "invalid-time";
  if (trigger === "manual") return "enqueue";
  if (!scheduled) return "manual-only";
  if (dueAt === null || !Number.isSafeInteger(dueAt)) return "invalid-time";
  if (now < dueAt) return "not-due";
  if (lastAcceptedAt !== undefined) {
    if (!Number.isSafeInteger(lastAcceptedAt)) return "invalid-time";
    if (now - lastAcceptedAt < dayMs) return "cooldown";
    if (lastAcceptedAt >= dueAt) return "already-run";
  }
  return "enqueue";
}
