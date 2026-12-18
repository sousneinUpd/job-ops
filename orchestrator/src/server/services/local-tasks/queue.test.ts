import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installTaskQueue, localQueue } from "./queue";

describe("local task queue", () => {
  let directory: string;
  let first: Database.Database;
  let second: Database.Database;
  let now: number;
  const owner = {
    scope: { tenantId: "tenant-a", userId: "user-a" },
    profileId: "profile-a",
  };
  const request = {
    task: "discovery" as const,
    trigger: "manual" as const,
    enabled: true,
    scheduled: true,
    dueAt: 0,
  };

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "jobops-queue-"));
    const file = join(directory, "queue.sqlite");
    first = new Database(file);
    second = new Database(file);
    installTaskQueue(first);
    installTaskQueue(second);
    now = 1_000_000;
  });

  afterEach(() => {
    second.close();
    first.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const queues = () =>
    [
      localQueue(first, owner, () => now),
      localQueue(second, owner, () => now),
    ] as const;

  it("deduplicates across connections and remembers accepted runs", () => {
    const [a, b] = queues();
    const accepted = a.enqueue(request);
    expect(accepted.decision).toBe("enqueue");
    expect(typeof accepted.id).toBe("number");
    expect(b.enqueue({ ...request, trigger: "schedule" }).decision).toBe(
      "queued",
    );
    const run = b.claim();
    expect(run?.id).toBe(accepted.id);
    expect(a.claim()).toBeUndefined();
    if (!run) throw new Error("Missing claim");
    expect(b.finish(run, "done")).toBe(true);
    expect(a.enqueue({ ...request, trigger: "schedule" }).decision).toBe(
      "cooldown",
    );
    now += 86_400_000;
    expect(a.enqueue({ ...request, trigger: "schedule" }).decision).toBe(
      "already-run",
    );
    const today = { ...request, dueAt: now };
    expect(a.enqueue({ ...today, trigger: "schedule" }).decision).toBe(
      "enqueue",
    );
  });

  it("recovers a claim after closing both connections and reopening the file", () => {
    const [a] = queues();
    a.enqueue(request);
    const claim = a.claim();
    if (!claim) throw new Error("Missing claim");
    first.close();
    second.close();
    const file = join(directory, "queue.sqlite");
    first = new Database(file);
    second = new Database(file);
    installTaskQueue(first);
    const [reopened] = queues();
    expect(reopened.claim()).toBeUndefined();
    now += 120_000;
    expect(reopened.claim()).toMatchObject({ id: claim.id, attempts: 2 });
    expect(reopened.finish(claim, "done")).toBe(false);
  });

  it("retains the latest 100 attempts in reverse order when timestamps tie", () => {
    const [a] = queues();
    for (let i = 0; i < 101; i++) {
      a.enqueue(request);
      const run = a.claim();
      if (!run) throw new Error("Missing claim");
      expect(a.finish(run, "done")).toBe(true);
    }
    const ids = a.recent().map((run) => run.id);
    expect(ids).toHaveLength(100);
    expect(new Set(ids).size).toBe(100);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
  });

  it("keeps network waits unique and resumes them", () => {
    const [a, b] = queues();
    const accepted = a.enqueue(request);
    const run = a.claim();
    if (!run) throw new Error("Missing claim");
    expect(a.finish(run, "waiting-network")).toBe(true);
    expect(b.claim()).toBeUndefined();
    expect(b.enqueue(request).decision).toBe("waiting-network");
    expect(b.resumeNetwork()).toBe(1);
    expect(b.resumeNetwork()).toBe(0);
    expect(b.claim()?.id).toBe(accepted.id);
  });

  it("persists pause and stop, revoking claims and cancelling pending work", () => {
    const [a, b] = queues();
    a.enqueue(request);
    a.enqueue({ ...request, task: "inbox" });
    a.setMode("paused");
    expect(b.mode()).toBe("paused");
    expect(b.claim()).toBeUndefined();
    b.setMode("ready");
    const run = a.claim();
    if (!run) throw new Error("Missing claim");
    b.setMode("stopped");
    expect(a.heartbeat(run)).toBe(false);
    expect(a.finish(run, "done")).toBe(false);
    expect(a.recent().every((item) => item.status === "cancelled")).toBe(true);
    expect(a.recent()).toHaveLength(2);
    a.setMode("ready");
    expect(b.claim()).toBeUndefined();
  });

  it("recovers at the exact lease boundary and rejects stale workers", () => {
    const [a, b] = queues();
    a.enqueue(request);
    const old = a.claim();
    if (!old) throw new Error("Missing claim");
    expect(old.attempts).toBe(1);
    now += 119_999;
    expect(b.claim()).toBeUndefined();
    now++;
    expect(a.heartbeat(old)).toBe(false);
    expect(a.finish(old, "done")).toBe(false);
    const recovered = b.claim();
    if (!recovered) throw new Error("Missing recovery");
    expect(recovered.id).toBe(old.id);
    expect(recovered.attempts).toBe(2);
    expect(a.finish(old, "done")).toBe(false);
    now += 100_000;
    expect(b.heartbeat(recovered)).toBe(true);
    now += 119_999;
    expect(a.claim()).toBeUndefined();
    expect(b.finish(recovered, "done")).toBe(true);
  });

  it("isolates owners and profiles and rejects delivery", () => {
    const [a] = queues();
    a.enqueue(request);
    const run = a.claim();
    if (!run) throw new Error("Missing claim");
    for (const identity of [
      { ...owner, scope: { ...owner.scope, tenantId: "tenant-b" } },
      { ...owner, scope: { ...owner.scope, userId: "user-b" } },
      { ...owner, scope: { ...owner.scope, userId: null } },
      { ...owner, profileId: "profile-b" },
    ]) {
      const other = localQueue(second, identity, () => now);
      expect(other.recent()).toHaveLength(0);
      expect(other.heartbeat(run)).toBe(false);
      expect(other.finish(run, "done")).toBe(false);
      expect(other.enqueue(request).decision).toBe("enqueue");
    }
    expect(() =>
      a.enqueue({ ...request, task: "send" as typeof request.task }),
    ).toThrow();
  });
});
