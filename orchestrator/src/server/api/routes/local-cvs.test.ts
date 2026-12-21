import { fixturePdf } from "@server/services/local-tasks/cv-fixture";
import { expect, it } from "vitest";
import { startServer, stopServer } from "./test-utils";

it("uploads a private PDF, previews a match and streams only the requested file", async () => {
  const server = await startServer();
  try {
    const url = `${server.baseUrl}/api/local-agents/cvs`;
    const post = (path: string, body: unknown) =>
      fetch(url + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const criteria = { market: "ru", language: "ru" };
    const pdf = fixturePdf();
    const fields = {
      ...criteria,
      title: "Example",
      pdf: pdf.toString("base64"),
    };
    expect((await post("", { ...fields, user: "other" })).status).toBe(400);
    expect((await post("", { ...fields, pdf: "YWJj" })).status).toBe(400);
    const saved = await post("", fields);
    expect(saved.status).toBe(200);
    const { data } = await saved.json();
    expect(data).not.toHaveProperty("pdf");
    expect((await (await fetch(url)).json()).data).toEqual([data]);
    expect(
      (await (await post("/preview", { ...criteria, company: "Acme" })).json())
        .data,
    ).toEqual(data);
    expect(
      (
        await (
          await post("/preview", {
            ...criteria,
            company: "Acme",
            language: "en",
          })
        ).json()
      ).data,
    ).toBeNull();
    const experience = await fetch(url + "/" + data.id + "/experience");
    expect(experience.headers.get("cache-control")).toContain("no-store");
    expect((await experience.json()).data).toEqual({
      experience: expect.any(String),
    });
    expect((await fetch(url + "/missing/experience")).status).toBe(404);
    const file = await fetch(`${url}/${data.id}/file`);
    expect(file.headers.get("cache-control")).toContain("no-store");
    expect(file.headers.get("content-type")).toContain("application/pdf");
    expect(Buffer.from(await file.arrayBuffer())).toEqual(pdf);
    expect((await fetch(`${url}/missing/file`)).status).toBe(404);
  } finally {
    await stopServer(server);
  }
});
