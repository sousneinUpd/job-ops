import { defaultSearch } from "@shared/discovery";
import { afterEach, describe, expect, it } from "vitest";
import { startServer, stopServer } from "./test-utils";

let instance: Awaited<ReturnType<typeof startServer>> | undefined;

afterEach(async () => {
  if (instance) await stopServer(instance);
  instance = undefined;
});

async function request(body?: unknown) {
  if (!instance) throw new Error("Server not started");
  const response = await fetch(
    `${instance.baseUrl}/api/local-agents/discovery/settings`,
    {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "content-type": "application/json",
        "x-request-id": "discovery-settings-test",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
  const json = await response.json();
  expect(response.headers.get("x-request-id")).toBe("discovery-settings-test");
  expect(json.meta.requestId).toBe("discovery-settings-test");
  return { status: response.status, json };
}

async function settings(body?: unknown) {
  const { status, json } = await request(body);
  expect(status).toBe(200);
  expect(json.ok).toBe(true);
  return json.data;
}

describe("discovery settings", () => {
  it("returns defaults and persists a partial region selection", async () => {
    instance = await startServer();
    expect(await settings()).toEqual(defaultSearch);
    const selection = {
      regions: ["cis", "world"],
      countries: ["40", "16"],
      habr: false,
      includeLeads: true,
      keywords: "Android, Kotlin",
    };
    expect(await settings(selection)).toEqual(selection);
    expect(await settings()).toEqual(selection);
  });

  it("rejects invalid and stale submissions without overwriting saved settings", async () => {
    instance = await startServer();
    const saved = { ...defaultSearch, regions: ["ru"], keywords: "Kotlin" };
    expect(await settings(saved)).toEqual(saved);
    for (const patch of [
      { regions: [] },
      { regions: ["unknown"] },
      { regions: ["ru", "ru"] },
      { regions: ["cis"], countries: [] },
      { countries: ["999"] },
      { countries: ["40", "40"] },
      { keywords: "a".repeat(121) },
      { tenantId: "other" },
      { userId: "other" },
      { profileId: "other" },
      { unexpected: true },
    ]) {
      const { status, json } = await request({ ...defaultSearch, ...patch });
      expect(status).toBe(400);
      expect(json).toMatchObject({
        ok: false,
        error: { code: "INVALID_REQUEST" },
      });
      expect(await settings()).toEqual(saved);
    }
    const { status } = await request({ regions: ["ru"] });
    expect(status).toBe(400);
    expect(await settings()).toEqual(saved);
  });
});
