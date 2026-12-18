import type { AgentState } from "@shared/local-agents";
import { afterEach, describe, expect, it } from "vitest";
import { startServer, stopServer } from "./test-utils";

let instance: Awaited<ReturnType<typeof startServer>> | undefined;

afterEach(async () => {
  if (instance) await stopServer(instance);
  instance = undefined;
});

async function request(body?: unknown, suffix = "") {
  if (!instance) throw new Error("Server not started");
  const response = await fetch(
    `${instance.baseUrl}/api/local-agents${suffix}`,
    {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "content-type": "application/json",
        "x-request-id": "agent-test",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
  const json = await response.json();
  expect(response.headers.get("x-request-id")).toBe("agent-test");
  expect(json.meta.requestId).toBe("agent-test");
  return { status: response.status, json };
}

async function state(body?: unknown): Promise<AgentState> {
  const { status, json } = await request(body);
  expect(status).toBe(200);
  expect(json.ok).toBe(true);
  return json.data;
}

async function invalid(body: unknown) {
  const { status, json } = await request(body);
  expect(status).toBe(400);
  expect(json).toMatchObject({ ok: false, error: { code: "INVALID_REQUEST" } });
}

async function conflict(body: unknown) {
  const { status, json } = await request(body);
  expect(status).toBe(409);
  expect(json).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
}

describe("local agent controls", () => {
  it("returns defaults and rejects unknown fields, scope overrides and delivery", async () => {
    instance = await startServer();
    expect(await state()).toMatchObject({
      mode: "ready",
      schedule: { enabled: false, hour: 10, tasks: ["dry-run", "freezes"] },
      runs: [],
    });
    for (const body of [
      {},
      { action: "run", task: "send" },
      { action: "run", task: "dry-run", tenantId: "other" },
      { action: "run", task: "freezes", userId: "other" },
      { action: "run", task: "dry-run", profileId: "other" },
      { action: "run", task: "dry-run", send: true },
      { action: "mode", mode: "invalid" },
    ])
      await invalid(body);
    expect((await state()).runs).toHaveLength(0);
  });

  it("persists schedule and validates its bounds and selected tasks", async () => {
    instance = await startServer();
    for (const schedule of [
      { enabled: true, hour: 10, tasks: [] },
      { enabled: true, hour: 24, tasks: ["dry-run"] },
      { enabled: true, hour: -1, tasks: ["dry-run"] },
      { enabled: true, hour: 10, tasks: ["send"] },
    ])
      await invalid({ action: "schedule", schedule });
    const schedule = { enabled: true, hour: 8, tasks: ["freezes"] };
    expect((await state({ action: "schedule", schedule })).schedule).toEqual(
      schedule,
    );
    expect((await state()).schedule).toEqual(schedule);
  });

  it("blocks manual runs while paused or stopped and explicitly resumes", async () => {
    instance = await startServer();
    for (const mode of ["paused", "stopped"]) {
      expect((await state({ action: "mode", mode })).mode).toBe(mode);
      await conflict({ action: "run", task: "dry-run" });
      expect((await state({ action: "mode", mode: "ready" })).mode).toBe(
        "ready",
      );
    }
    await state({ action: "resume-network" });
  });

  it("runs local checks asynchronously and exposes summaries", async () => {
    instance = await startServer();
    for (const task of ["dry-run", "freezes"] as const) {
      await state({ action: "run", task });
      await expect
        .poll(
          async () => {
            const run = (await state()).runs.find(
              (entry) => entry.task === task,
            );
            return run?.status;
          },
          { timeout: 10000 },
        )
        .toBe("done");
      const run = (await state()).runs.find((entry) => entry.task === task);
      expect(run).toMatchObject({ task, trigger: "manual", attempts: 1 });
      expect(run?.summary).toEqual(expect.any(String));
      expect(run?.summary?.length).toBeGreaterThan(0);
    }
  });
});

it("rejects scope overrides, invented sources and arbitrary board URLs before networking", async () => {
  instance = await startServer();
  const body = {
    sources: ["ashby"],
    query: "Android",
    ashby: ["demo"],
    greenhouse: [],
  };
  for (const patch of [
    { tenant: "other" },
    { sources: ["linkedin"] },
    { ashby: ["https://example.org"] },
    { sources: ["hh", "hh"] },
    { query: " " },
    { ashby: [] },
  ]) {
    expect((await request({ ...body, ...patch }, "/search")).status).toBe(400);
  }
  await state({ action: "mode", mode: "paused" });
  expect((await request(body, "/search")).status).toBe(409);
});
