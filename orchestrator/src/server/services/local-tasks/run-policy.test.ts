import { describe, expect, it } from "vitest";
import { decideRun, type RunRequest, taskKey } from "./run-policy";

const now = Date.UTC(2026, 11, 18, 8);
const day = 86_400_000;
const base: RunRequest = {
  scope: { tenantId: "acme", userId: "alex" },
  profileId: "android",
  task: "discovery",
  trigger: "schedule",
  enabled: true,
  scheduled: true,
  status: "ready",
  dueAt: now,
  now,
};

describe("local task admission", () => {
  it("allows a single catch-up after a long shutdown", () => {
    const late = { ...base, dueAt: now - 7 * day };
    expect(decideRun(late)).toBe("enqueue");
    expect(decideRun({ ...late, lastAcceptedAt: now })).toBe("cooldown");
  });

  it("does not replay the same slot after a day", () => {
    expect(
      decideRun({ ...base, dueAt: now - 2 * day, lastAcceptedAt: now - day }),
    ).toBe("already-run");
  });

  it("enforces 24 hours even if an earlier manual run was near midnight", () => {
    expect(decideRun({ ...base, lastAcceptedAt: now - day + 1 })).toBe(
      "cooldown",
    );
    expect(decideRun({ ...base, lastAcceptedAt: now - day })).toBe("enqueue");
  });

  it("does not start early or when automatic runs are off", () => {
    expect(decideRun({ ...base, dueAt: now + 1 })).toBe("not-due");
    expect(decideRun({ ...base, scheduled: false })).toBe("manual-only");
  });

  it("allows manual runs outside the schedule", () => {
    expect(
      decideRun({
        ...base,
        trigger: "manual",
        scheduled: false,
        dueAt: null,
        lastAcceptedAt: now - 1,
      }),
    ).toBe("enqueue");
  });

  it.each([
    "manual",
    "schedule",
  ] as const)("respects locks for %s", (trigger) => {
    const request = { ...base, trigger };
    expect(decideRun({ ...request, enabled: false })).toBe("disabled");
    for (const status of [
      "paused",
      "stopped",
      "queued",
      "running",
      "waiting-network",
    ] as const) {
      expect(decideRun({ ...request, status })).toBe(status);
    }
  });

  it("rejects incomplete scope and invalid clock values", () => {
    expect(() => taskKey({ ...base, profileId: " " })).toThrow();
    expect(() =>
      taskKey({ ...base, scope: { tenantId: "", userId: null } }),
    ).toThrow();
    expect(decideRun({ ...base, now: NaN })).toBe("invalid-time");
    expect(decideRun({ ...base, dueAt: null })).toBe("invalid-time");
    expect(decideRun({ ...base, lastAcceptedAt: NaN })).toBe("invalid-time");
  });

  it("shares a lock across triggers and isolates owners, profiles and tasks", () => {
    const key = taskKey(base);
    const manual = { ...base, trigger: "manual" as const };
    expect(taskKey(manual)).toBe(key);
    const identities = [
      key,
      taskKey({ ...base, scope: { tenantId: "acme", userId: null } }),
      taskKey({ ...base, scope: { tenantId: "other", userId: "alex" } }),
      taskKey({ ...base, scope: { tenantId: "acme:alex", userId: null } }),
      taskKey({ ...base, profileId: "kmp" }),
      taskKey({ ...base, task: "inbox" }),
    ];
    expect(new Set(identities).size).toBe(identities.length);
  });
});
