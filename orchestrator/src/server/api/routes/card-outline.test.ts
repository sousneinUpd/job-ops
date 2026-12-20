import { expect, it, vi } from "vitest";
import { startServer, stopServer } from "./test-utils";

vi.mock("@server/services/local-tasks/card-outline", () => ({
  localCardOutline: vi.fn(),
}));
vi.mock("@server/services/interview-research", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@server/services/interview-research")
  >()),
  readVacancy: vi.fn().mockRejectedValue(Error()),
  research: vi.fn().mockRejectedValue(Error("Unexpected research")),
}));

import { readVacancy, research } from "@server/services/interview-research";
import { localCardOutline } from "@server/services/local-tasks/card-outline";

it("creates locally and applies or discards only current outline previews", async () => {
  const outline = vi.mocked(localCardOutline);
  outline.mockReset();
  outline.mockResolvedValue({ summary: "Initial", tg: "@example_hr" });
  const server = await startServer();
  try {
    async function request(path: string, body?: object) {
      const response = await fetch(
        server.baseUrl + "/api/interviews" + path,
        body
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {},
      );
      return { status: response.status, ...(await response.json()) };
    }
    vi.mocked(readVacancy).mockRejectedValueOnce(Error("expired"));
    const rejected = await request("", {
      url: "https://hh.ru/vacancy/123456",
      feedImport: true,
    });
    expect(rejected.status).toBe(422);
    expect(outline).not.toHaveBeenCalled();
    expect((await request("")).data).toEqual({});
    const created = await request("", {
      url: "https://example.org/one",
      company: "Acme",
      description: "Android vacancy",

      mail: "hr@example.org",
    });
    expect(created.ok).toBe(true);
    const path = "/" + created.data.id;
    await vi.waitFor(async () =>
      expect((await request(path)).data.details.summary).toBe("Initial"),
    );
    expect((await request(path)).data.details.tg).toBe("@example_hr");
    expect(research).not.toHaveBeenCalled();
    outline.mockResolvedValue({ summary: "Updated" });
    await request(path, { action: "structure", outlineProvider: "local" });
    await vi.waitFor(async () =>
      expect((await request(path)).data.outlinePreview?.details.summary).toBe(
        "Updated",
      ),
    );
    const preview = (await request(path)).data.outlinePreview;
    expect(preview.provider).toBe("local");
    expect((await request(path)).data.details.summary).toBe("Initial");
    expect(
      (
        await request(path, {
          action: "discard-outline",
          previewId: preview.id,
        })
      ).ok,
    ).toBe(true);
    expect(
      (await request(path, { action: "apply-outline", previewId: preview.id }))
        .status,
    ).toBe(409);
    await request(path, { action: "structure", outlineProvider: "local" });
    await vi.waitFor(async () =>
      expect((await request(path)).data.outlinePreview).toBeTruthy(),
    );
    const next = (await request(path)).data.outlinePreview;
    expect(
      (await request(path, { action: "apply-outline", previewId: next.id })).ok,
    ).toBe(true);
    expect((await request(path)).data.details).toMatchObject({
      summary: "Updated",
      outlineProvider: "local",
    });
    await request(path, { action: "structure", outlineProvider: "local" });
    await vi.waitFor(async () =>
      expect((await request(path)).data.outlinePreview).toBeTruthy(),
    );
    const stale = (await request(path)).data.outlinePreview;
    outline.mockRejectedValueOnce(Error("offline"));
    await request(path, { action: "structure" });
    await vi.waitFor(async () =>
      expect((await request(path)).data.details.error).toContain("локально"),
    );
    expect((await request(path)).data.details.summary).toBe("Updated");
    await request(path, {
      action: "save",
      jobDescription: "Changed description",
    });
    expect(
      (await request(path, { action: "apply-outline", previewId: stale.id }))
        .status,
    ).toBe(409);
    expect(research).not.toHaveBeenCalled();
  } finally {
    await stopServer(server);
  }
}, 40000);

it("does not use Codex when the local engine fails", async () => {
  vi.mocked(localCardOutline)
    .mockReset()
    .mockRejectedValue(Error("Engine unavailable"));
  const server = await startServer();
  try {
    const response = await fetch(server.baseUrl + "/api/interviews", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://example.org/two",
        company: "Acme",
        description: "Engine failure",
        tg: "@example_hr",
        mail: "hr@example.org",
      }),
    });
    const result = await response.json();
    expect(result.ok).toBe(true);
    {
      await vi.waitFor(() => expect(localCardOutline).toHaveBeenCalled());
      const card = await fetch(
        server.baseUrl + "/api/interviews/" + result.data.id,
      );
      const data = (await card.json()).data;
      expect(data.outlinePreview).toBeFalsy();
      expect(data.details.error).toContain("локально");
    }
    expect(research).not.toHaveBeenCalled();
  } finally {
    await stopServer(server);
  }
}, 40000);
