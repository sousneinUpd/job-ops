import { expect, it, vi } from "vitest";
import { startServer, stopServer } from "./test-utils";

vi.mock("@server/services/position-check", () => ({
  publicPosting: () => "",
  inspectPosition: async () => ({
    state: "closed",
    checked: new Date().toISOString(),
    note: "В архиве",
    url: "",
  }),
}));
vi.mock("@server/services/local-tasks/web-research", () => ({
  localWeb: vi.fn(),
}));
vi.mock("@server/services/interview-research", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@server/services/interview-research")
  >()),
  readVacancy: vi.fn().mockRejectedValue(Error()),
  research: vi.fn(async () => ({
    company: "Acme",
    title: "Android",
    summary: "Compose",
    middle: "",
    senior: "",
    telegram: "@example_hr",
    telegramUrl: "https://example.org/hr",
    email: "",
  })),
}));
it("creates without inference, deduplicates, enriches and keeps application dates", async () => {
  const server = await startServer();
  try {
    async function request(url: string, body?: object, method = "POST") {
      const response = await fetch(
        server.baseUrl + "/api/" + url,
        body
          ? {
              method,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {},
      );
      const result = await response.json();
      expect(result.ok, JSON.stringify(result.error)).toBe(true);
      return result.data;
    }
    const url = "https://hh.ru/vacancy/123";
    const local = await request("interviews/preview-hr", {
      url,
      description: "HR: @mobile_team\nРезюме: hr@mobile.org",
    });
    expect(local).toMatchObject({
      telegram: "@mobile_team",
      email: "hr@mobile.org",
      telegramUrl: url,
      emailUrl: url,
    });
    const { id } = await request("interviews", {
      url: url + "?utm_source=x",
      tg: "@myhr",
    });
    expect((await request("interviews", { url })).duplicate).toBe(true);
    expect(
      (
        await request("interviews", {
          url: "https://spb.hh.ru/vacancy/123/?from=search#foo",
        })
      ).id,
    ).toBe(id);
    const path = "interviews/" + id;
    const first = await request(path);
    expect(first.job.status).toBe("in_progress");
    expect(first.job.appliedAt).toBeFalsy();
    expect(first.events[0].toStage).toBe("created");
    expect(first.details.tg).toBe("@myhr");
    expect((await request("interviews"))[id].contact.tg).toBe("@myhr");
    await request(path, { action: "structure", outlineProvider: "codex" });
    await vi.waitFor(async () =>
      expect((await request(path)).outlinePreview).toBeTruthy(),
    );
    await request(path, {
      action: "apply-outline",
      previewId: (await request(path)).outlinePreview.id,
    });
    expect((await request(path)).job.appliedAt).toBeFalsy();
    await request(path, {
      action: "parse",
      outlineProvider: "codex",
      jobDescription: "Android at Acme",
    });
    await vi.waitFor(async () =>
      expect((await request(path)).details.summary).toBe("Compose"),
    );
    await request(path, { action: "hr", outlineProvider: "codex" });
    await vi.waitFor(async () =>
      expect((await request(path)).details.telegram).toBe("@example_hr"),
    );
    expect((await request(path)).details.tg).toBe("@myhr");
    const { research } = await import("@server/services/interview-research");
    const calls = vi.mocked(research).mock.calls.length;
    await request(path, { action: "salary" });
    await vi.waitFor(async () =>
      expect((await request(path)).details.error).toContain(
        "нет подтверждённых вилок",
      ),
    );
    expect(vi.mocked(research).mock.calls.length).toBe(calls);
    const { localWeb } = await import(
      "@server/services/local-tasks/web-research"
    );
    const { ResearchError } = await import(
      "@server/services/interview-research"
    );
    vi.mocked(research).mockRejectedValueOnce(new ResearchError("access"));
    vi.mocked(localWeb).mockResolvedValueOnce({
      senior: "300000 ₽",
      seniorUrl: url,
    });
    await request(path, { action: "salary", outlineProvider: "codex" });
    await vi.waitFor(async () =>
      expect((await request(path)).details.senior).toBe("300000 ₽"),
    );
    vi.mocked(localWeb).mockResolvedValueOnce({});
    await request(path, { action: "salary-web" });
    await vi.waitFor(async () =>
      expect((await request(path)).details.salaryNote).toContain("Предыдущие"),
    );
    expect((await request(path)).details.senior).toBe("300000 ₽");
    vi.mocked(localWeb).mockResolvedValueOnce({
      telegram: "@another_hr",
      telegramUrl: url,
    });
    await request(path, { action: "hr-web" });
    await vi.waitFor(async () =>
      expect((await request(path)).details.telegram).toBe("@another_hr"),
    );
    expect((await request(path)).details.tg).toBe("@myhr");
    const stages = "jobs/" + id + "/stages";
    const date = first.events[0].occurredAt - 86400;
    const ev = await request(stages, { toStage: "applied", occurredAt: date });
    const watch = "interviews/watch";
    const status = async (action: string, extra = {}) =>
      (await request(watch, { action, id, ...extra })).find(
        (r: { id: string }) => r.id === id,
      ).bucket;
    const current = async () =>
      (await request(watch)).find((r: { id: string }) => r.id === id);
    const previous = await current();
    expect(await status("silent")).toBe("silent");
    const moved = await current();
    expect(moved.contact).toBe(previous.contact);
    expect(Date.parse(moved.updatedAt)).toBeGreaterThan(
      Date.parse(previous.updatedAt),
    );
    expect(await status("reset")).toBe("board");
    expect(await status("contact", { date: "2020-01-01" })).toBe("silent");
    expect(await status("auto")).toBe("silent");
    expect(await status("confirmClosed")).toBe("empty");
    expect(await status("undoClosed")).toBe("silent");
    expect(await status("matching")).toBe("matching");
    expect(await status("freeze")).toBe("freeze");
    expect(await status("board")).toBe("board");
    expect(await status("reset")).toBe("silent");
    await status("one");
    await vi.waitFor(async () =>
      expect(
        (await request(watch)).find((r: { id: string }) => r.id === id).position
          ?.state,
      ).toBe("closed"),
    );
    expect(await status("all")).toBe("empty");
    await request(stages, {
      toStage: "recruiter_screen",
      occurredAt: date + 100,
    });
    await request(
      "jobs/" + id + "/events/" + ev.id,
      { occurredAt: date + 30 },
      "PATCH",
    );
    expect((await request("interviews"))[id].stage).toBe("recruiter_screen");
    const after = await request(path);
    expect(after.job.appliedAt).toBe(
      new Date((date + 30) * 1000).toISOString(),
    );
    expect(after.events.at(-1).toStage).toBe("recruiter_screen");
    for (const toStage of ["closed", "technical_interview", "onsite", "offer"])
      await request(stages, {
        toStage,
        occurredAt: date + 200,
        ...(toStage === "closed" ? { outcome: "rejected" } : {}),
      });
    const end = await request(path);
    expect(end.events.at(-1).toStage).toBe("offer");
    expect(end.job.outcome).toBeNull();
    const [closed] = await request("interviews/rejections/history");
    expect(closed.fromStage).toBe("recruiter_screen");
    await request(
      "jobs/" + id + "/events/" + closed.id,
      { metadata: { rejectionStage: "technical_interview", note: "Kotlin" } },
      "PATCH",
    );
    const rows = await request("interviews/rejections/history");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      fromStage: "recruiter_screen",
      metadata: { note: "Kotlin", rejectionStage: "technical_interview" },
    });
    expect((await request(path)).events.at(-1).toStage).toBe("offer");
  } finally {
    await stopServer(server);
  }
}, 40000);

it("searches on creation, supports preview and never overwrites saved contacts without confirmation", async () => {
  const server = await startServer();
  try {
    const request = async (path: string, body?: object) => {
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
      return response.json();
    };
    const url = "https://example.org/job";
    expect(
      (await request("/preview-hr", { url, outlineProvider: "codex" })).data
        .telegram,
    ).toBe("@example_hr");
    const path =
      "/" + (await request("", { url, outlineProvider: "codex" })).data.id;
    await vi.waitFor(async () =>
      expect((await request(path)).data.details.tg).toBe("@example_hr"),
    );
    const previous = { tg: "@example_hr", name: "", mail: "" };
    const patch = { action: "save", tg: "@other_hr", previous };
    expect((await request(path, patch)).ok).toBe(false);
    expect((await request(path, { ...patch, confirmed: true })).ok).toBe(true);
    expect((await request(path, { ...patch, confirmed: true })).ok).toBe(false);
    await request(path, { action: "hr", outlineProvider: "codex" });
    await vi.waitFor(async () =>
      expect((await request(path)).data.details.hrState).toBe(""),
    );
    expect((await request(path)).data.details.tg).toBe("@other_hr");
    const full =
      "/" +
      (
        await request("", {
          url: url + "/full",
          tg: "@known_hr",
          mail: "hr@example.org",
        })
      ).data.id;
    await vi.waitFor(async () =>
      expect((await request(full)).data.details.state).toBe(""),
    );
    expect((await request(full)).data.details.hrAt).toBeUndefined();
  } finally {
    await stopServer(server);
  }
}, 40000);

it("handles end of month and leap years", async () => {
  const { plusMonths, remaining } = await import("@shared/reapply");
  expect(plusMonths("2023-08-31", 6)).toBe("2024-02-29");
  expect(plusMonths("2024-08-31", 6)).toBe("2025-02-28");
  expect(remaining("2024-08-31", "2025-02-28")).toBe("6 мес.");
  expect(remaining("2025-02-28", "2025-02-28")).toBe("Сегодня");
});
it("tracks a freeze per rejection, reschedules and records repeat applications", async () => {
  const server = await startServer();
  try {
    async function request(url: string, body?: object, method = "POST") {
      const response = await fetch(
        server.baseUrl + "/api/" + url,
        body
          ? {
              method,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {},
      );
      const result = await response.json();
      expect(result.ok, JSON.stringify(result.error)).toBe(true);
      return result.data;
    }
    const { id } = await request("interviews", {
      url: "https://hh.ru/vacancy/654",
      company: "ПАО Тестбанк",
      tg: "@myhr",
      mail: "hr@example.org",
    });
    const path = "jobs/" + id + "/stages";
    await request(path, { toStage: "applied" });
    const rejection = await request(path, {
      toStage: "closed",
      outcome: "rejected",
    });
    const schedule = "interviews/follow-ups";
    const ids = [rejection.id];
    expect((await request(schedule)).rows).toHaveLength(0);
    expect((await request("interviews/rejections/history"))[0].kind).toBe(
      "automatic",
    );
    await request("interviews/watch", { action: "personal", id });
    expect((await request(schedule)).rows[0].months).toBe(6);
    await request(
      "jobs/" + id + "/events/" + rejection.id,
      { occurredAt: Math.floor(new Date(2023, 7, 31, 12).getTime() / 1000) },
      "PATCH",
    );
    expect((await request(schedule)).rows[0].due).toBe("2024-02-29");
    expect((await request("interviews"))[id].stage).toBe("closed");
    await request(schedule, { action: "shown", ids });
    const shown = (await request(schedule)).rows[0].shownAt;
    expect(shown).toBeTruthy();
    await request(schedule, { action: "shown", ids });
    expect((await request(schedule)).rows[0].shownAt).toBe(shown);
    await request(schedule, { action: "months", ids, months: 3 });
    expect((await request(schedule)).rows[0].due).toBe("2023-11-30");
    await request(schedule, { action: "search", ids });
    await vi.waitFor(async () =>
      expect((await request(schedule)).rows[0].checkedAt).toBeTruthy(),
    );
    await request(schedule, { action: "write", ids });
    expect((await request(schedule)).rows[0].reaction).toBe("write");
    await request(schedule, { action: "apply", ids });
    expect((await request(schedule)).rows).toHaveLength(0);
    expect((await request("interviews"))[id].stage).toBe("applied");
    const second = await request(path, {
      toStage: "closed",
      metadata: {
        rejectionStage: "technical_interview",
        note: "После техэтапа",
      },
      outcome: "rejected",
    });
    expect((await request(schedule)).rows[0].id).toBe(second.id);
    expect(await request("interviews/rejections/history")).toHaveLength(2);
    const sibling = await request("interviews", {
      url: "https://hh.ru/vacancy/655",
      company: "Тестбанк",
    });
    const other = await request("interviews", {
      url: "https://hh.ru/vacancy/656",
      company: "Тестбанк Здоровье",
    });
    const tree = async () =>
      new Map<
        string,
        {
          companyId: string;
          stage: string;
          bucket: string;
          hold: { event: string; until: string | null } | null;
          attempts: { contact: string; events: { id: string }[] }[];
        }
      >(
        (await request("interviews/watch")).map((r: { id: string }) => [
          r.id,
          r,
        ]),
      );
    await request("interviews/watch", { action: "matching", id: sibling.id });
    await request("interviews/watch", {
      action: "contact",
      id: sibling.id,
      date: "2025-01-01",
    });
    const rows = await tree(),
      first = rows.get(id)!;
    expect(first.attempts).toHaveLength(2);
    expect(first.attempts[0].contact).toContain("@myhr");
    expect(first.attempts[0].events.some((e) => e.id === rejection.id)).toBe(
      true,
    );
    expect(first.attempts[1].events.some((e) => e.id === second.id)).toBe(true);
    expect(rows.get(sibling.id)?.companyId).toBe(first.companyId);
    expect(rows.get(sibling.id)?.stage).toBe("created");
    expect(rows.get(sibling.id)?.bucket).toBe("freeze");
    expect(rows.get(id)?.bucket).toBe("board");
    expect(rows.get(sibling.id)?.hold?.event).toBe(second.id);
    expect(rows.get(other.id)?.companyId).not.toBe(first.companyId);
    expect(rows.get(other.id)?.hold).toBeNull();
    expect(first.hold?.until).toBeTruthy();
    await request(
      "jobs/" + id + "/events/" + second.id,
      {
        metadata: {
          reasonCode: "undated_history",
          rejectionStage: "technical_interview",
          eventType: "status_update",
        },
      },
      "PATCH",
    );
    const unknown = await tree();
    expect(unknown.get(id)?.stage).toBe("closed");
    expect(unknown.get(sibling.id)?.hold).toMatchObject({
      event: second.id,
      until: null,
    });
    expect((await request(schedule)).rows).toHaveLength(0);
    await request(
      "jobs/" + id + "/events/" + second.id,
      {
        occurredAt: Math.floor(Date.now() / 1000) - 86400,
        metadata: {
          reasonCode: "manual_date",
          rejectionStage: "technical_interview",
          eventType: "status_update",
        },
      },
      "PATCH",
    );
    const corrected = (await tree()).get(id)?.hold?.until;
    expect(corrected).toBeTruthy();
    expect((await request(schedule)).rows[0].due).toBe(corrected);
    const next = await request("interviews", {
      url: "https://hh.ru/vacancy/657",
      company: "Тестбанк",
    });
    const nextPath = "jobs/" + next.id + "/stages";
    await request(nextPath, { toStage: "applied" });
    expect((await tree()).get(next.id)).toMatchObject({
      stage: "applied",
      bucket: "board",
      hold: { event: second.id },
    });
    await request(nextPath, {
      toStage: "closed",
      outcome: "rejected",
      metadata: { rejectionStage: "applied", note: "Отказ без собеседования" },
    });
    expect((await tree()).get(next.id)?.hold?.until).toBe(corrected);
    expect(
      (await request(schedule)).rows.map((r: { id: string }) => r.id),
    ).toEqual([second.id]);
    await request(nextPath, { toStage: "applied" });
    await request(nextPath, { toStage: "recruiter_screen" });
    const renewed = await request(nextPath, {
      toStage: "closed",
      outcome: "rejected",
      metadata: { rejectionStage: "recruiter_screen" },
    });
    const newHold = (await tree()).get(id)?.hold;
    expect(newHold?.event).toBe(renewed.id);
    expect(newHold?.until).not.toBe(corrected);
    expect(
      (await request(schedule)).rows.map((r: { id: string }) => r.id),
    ).toEqual([renewed.id]);
    await request(
      "jobs/" + next.id + "/events/" + renewed.id,
      {
        metadata: {
          reasonCode: "position_only",
          rejectionStage: "recruiter_screen",
          eventType: "status_update",
        },
      },
      "PATCH",
    );
    expect((await tree()).get(id)?.hold?.event).toBe(second.id);
    await request("interviews/watch", { action: "vacancy", id });
    expect((await tree()).get(sibling.id)?.hold).toBeNull();
    expect((await tree()).get(sibling.id)?.bucket).toBe("matching");
  } finally {
    await stopServer(server);
  }
}, 40000);
