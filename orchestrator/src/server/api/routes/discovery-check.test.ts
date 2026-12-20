import { expect, it, vi } from "vitest";
import { startServer, stopServer } from "./test-utils";

const check = vi.hoisted(() => vi.fn());
vi.mock("@server/services/local-tasks/check-opportunity", () => ({
  checkOpportunity: check,
}));
it("checks only links from the active profile and rejects stale results", async () => {
  const instance = await startServer();
  try {
    const { db } = await import("@server/db");
    const endpoint = instance.baseUrl + "/api/local-agents/discovery";
    const request = (body: unknown) =>
      fetch(endpoint + "/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const url = "https://hh.ru/vacancy/999";
    expect((await fetch(endpoint)).status).toBe(200);
    expect((await request({ url, user: "someone" })).status).toBe(400);
    const insert = db.$client.prepare(
      "INSERT OR REPLACE INTO local_discovery(tenant,user,profile,snapshot) VALUES(?,?,?,?)",
    );
    const put = (user: string, updatedAt: number) =>
      insert.run(
        "tenant_default",
        user,
        "default",
        JSON.stringify({ updatedAt, hits: [{ url }], reports: [] }),
      );
    put("other", 1);
    expect((await request({ url })).status).toBe(409);
    expect(check).not.toHaveBeenCalled();
    put("test-user", 1);
    check.mockImplementationOnce(() => {
      put("test-user", 2);
      return { state: "closed" };
    });
    expect((await request({ url })).status).toBe(409);
    check.mockResolvedValueOnce({ state: "open" });
    expect(await (await request({ url })).json()).toMatchObject({
      ok: true,
      data: { state: "open" },
    });
  } finally {
    await stopServer(instance);
  }
}, 30000);
