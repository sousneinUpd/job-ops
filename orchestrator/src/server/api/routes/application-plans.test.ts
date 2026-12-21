import { fixturePdf } from "@server/services/local-tasks/cv-fixture";
import { expect, it, vi } from "vitest";
import { startServer, stopServer } from "./test-utils";

vi.mock("@server/services/local-tasks/card-outline", () => ({
  localCardOutline: vi.fn().mockResolvedValue({ summary: "Android" }),
}));
it("checks multiple created vacancies against current scoped data without applying or sending", async () => {
  const server = await startServer();
  try {
    async function request(path: string, body?: object, status = 200) {
      const response = await fetch(
        server.baseUrl + "/api/" + path,
        body
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {},
      );
      const json = await response.json();
      expect(response.status, JSON.stringify(json.error)).toBe(status);
      return json.data;
    }
    const create = async (n: number, company = "Example") =>
      (
        await request("interviews", {
          title: "Android",
          description: "Android",
          company,
          url: "https://hh.ru/vacancy/" + n,
          mail: "hr@example.org",
        })
      ).id;
    const ids = [await create(110), await create(111)];
    const other = await create(112, "Another");
    const before = await request("interviews/" + ids[0]);
    const path = "local-agents/plans/";
    const profile = path + "background";
    expect(await request(profile)).toEqual({});
    await request(profile, { language: "ru", facts: "Пример" });
    await request(profile, { language: "en", facts: "Sample" });
    await request(profile, { language: "ru", facts: "Обновлено" });
    await request(profile, { language: "ru", facts: " ", user: "other" }, 400);
    expect(await request(profile)).toEqual({ ru: "Обновлено", en: "Sample" });
    const rows = await request(path + "options", { ids });
    expect(rows.map((r: { id: string }) => r.id)).toEqual(ids);
    await request(path + "options", { ids: [...ids, other] }, 400);
    await request(path + "options", { ids: ["missing"] }, 404);
    const target = { market: "ru", language: "ru" };
    const version = await request("local-agents/cvs", {
      ...target,
      title: "Android",
      pdf: fixturePdf().toString("base64"),
    });
    const input = {
      ...target,
      mode: "manual",
      items: ids.map((id) => ({
        id,
        draft: "Hello",
        channels: ["email", "hh"],
      })),
    };
    const first = await request(path + "preview", input);
    expect(first.rows).toHaveLength(2);
    expect(first.rows[0]).toMatchObject({
      cv: { id: version.id },
      channels: { email: "hr@example.org", hh: "https://hh.ru/vacancy/110" },
    });
    await request(
      path + "preview",
      { ...input, cvId: version.id, language: "en" },
      409,
    );
    await request(path + "preview", { ...input, send: true }, 400);
    await request("interviews/" + ids[0], {
      action: "save",
      mail: "new@example.org",
      previous: { mail: "hr@example.org" },
      confirmed: true,
    });
    const second = await request(path + "preview", input);
    expect(second.rows[0].channels.email).toBe("new@example.org");
    expect(second.rows[1].channels.email).toBe("hr@example.org");
    const alternate = await request("local-agents/cvs", {
      ...target,
      title: "Variant B",
      pdf: fixturePdf().toString("base64"),
    });
    const custom = await request(path + "preview", {
      ...input,
      cvId: version.id,
      items: [input.items[0], { ...input.items[1], cvId: alternate.id }],
    });
    expect(custom.rows.map((r: { cv: { id: string } }) => r.cv.id)).toEqual([
      version.id,
      alternate.id,
    ]);
    const after = await request("interviews/" + ids[0]);
    expect(after.job.appliedAt).toBeFalsy();
    expect(after.events).toEqual(before.events);
    expect(after.job.status).toBe(before.job.status);
    await request("jobs/" + ids[0] + "/stages", { toStage: "applied" });
    await request(path + "preview", input, 409);
  } finally {
    await stopServer(server);
  }
});
