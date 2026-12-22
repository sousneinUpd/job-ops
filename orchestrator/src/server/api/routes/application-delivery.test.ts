import { fixturePdf } from "@server/services/local-tasks/cv-fixture";
import { deliveryKey } from "@shared/application-plan";
import { expect, it, vi } from "vitest";
import { startServer, stopServer } from "./test-utils";

vi.mock("@server/services/local-tasks/card-outline", () => ({
  localCardOutline: vi.fn().mockResolvedValue({ summary: "Android" }),
}));
const clipboard = vi.hoisted(() => vi.fn());
vi.mock("@server/services/local-tasks/telegram-clipboard", () => ({
  localClipboardAllowed: () => true,
  copyResumeFile: clipboard,
}));
const gmail = vi.hoisted(() => ({
  prepare: vi.fn(),
  send: vi.fn(),
}));
vi.mock("@server/services/gmail-application", () => ({
  prepareGmailApplication: gmail.prepare,
  sendPreparedGmailApplication: gmail.send,
}));

async function setup() {
  gmail.prepare
    .mockReset()
    .mockResolvedValue({ raw: "fixture", transport: { kind: "fixture" } });
  gmail.send.mockReset().mockResolvedValue({ id: "receipt" });
  const server = await startServer();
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
  const pdf = fixturePdf();
  const target = { market: "ru", language: "ru" };
  const cv = await request("local-agents/cvs", {
    ...target,
    title: "Android",
    pdf: pdf.toString("base64"),
  });
  const { id } = await request("interviews", {
    title: "Android",
    description: "Android",
    company: "Example",
    url: "https://hh.ru/vacancy/911",
    mail: "hr@example.org",
    tg: "@example_hr",
  });
  const input = {
    ...target,
    mode: "manual",
    cvId: cv.id,
    items: [{ id, draft: "Hello", channels: ["email", "hh"] }],
  };
  const path = "local-agents/plans/";
  const preview = await request(path + "preview", input);
  return { server, request, pdf, cv, id, input, path, preview };
}

it("requires confirmation and rejects a changed review before sending", async () => {
  const t = await setup();
  try {
    await t.request(
      t.path + "dispatch",
      { input: t.input, review: t.preview.review, confirm: false },
      400,
    );
    const changed = {
      ...t.input,
      items: [{ ...t.input.items[0], draft: "Changed" }],
    };
    await t.request(
      t.path + "dispatch",
      { input: changed, review: t.preview.review, confirm: true },
      409,
    );
    expect(gmail.send).not.toHaveBeenCalled();
  } finally {
    await stopServer(t.server);
  }
});

it("sends the selected PDF and records manual hh only after confirmation", async () => {
  const t = await setup();
  try {
    const result = await t.request(t.path + "dispatch", {
      input: t.input,
      review: t.preview.review,
      confirm: true,
    });
    expect(gmail.prepare).toHaveBeenCalledWith(
      expect.objectContaining({ id: t.id }),
      expect.objectContaining({ to: "hr@example.org", body: "Hello" }),
      { pdf: t.pdf, attachmentName: "Resume-v" + t.cv.version + ".pdf" },
    );
    expect(gmail.send).toHaveBeenCalledTimes(1);
    expect(result.rows[0].status).toMatchObject({
      email: "sent",
      hh: "manual",
    });
    const confirmed = await t.request(t.path + "confirm", {
      id: t.id,
      channel: "hh",
      confirm: true,
    });
    expect(confirmed.status.hh).toBe("sent");
    expect(gmail.send).toHaveBeenCalledTimes(1);
  } finally {
    await stopServer(t.server);
  }
});

it("blocks replay after an uncertain transport failure without marking the job applied", async () => {
  const t = await setup();
  try {
    gmail.send.mockRejectedValueOnce(new Error("timeout"));
    const body = { input: t.input, review: t.preview.review, confirm: true };
    const result = await t.request(t.path + "dispatch", body);
    expect(result.rows[0].status.email).toBe("unknown");
    const history = await t.request(t.path + "history/" + t.id);
    expect(history.status.email).toBe("unknown");
    const fresh = await t.request(t.path + "preview", t.input);
    await t.request(
      t.path + "dispatch",
      { ...body, review: fresh.review },
      409,
    );
    await t.request(t.path + "dispatch", body, 409);
    expect(gmail.send).toHaveBeenCalledTimes(1);
    const interview = await t.request("interviews/" + t.id);
    expect(interview.job.appliedAt).toBeFalsy();
  } finally {
    await stopServer(t.server);
  }
});

it("records one stage transition only after manual confirmation", async () => {
  const t = await setup();
  try {
    const input = {
      ...t.input,
      items: [{ ...t.input.items[0], channels: ["hh"] }],
    };
    const { review } = await t.request(t.path + "preview", input);
    const { rows } = await t.request(t.path + "dispatch", {
      input,
      review,
      confirm: true,
    });
    expect(rows[0].status.hh).toBe("manual");
    const [opened] = await t.request(t.path + "options", { ids: [t.id] });
    expect(opened.saved).toEqual(rows[0]);
    expect(opened.saved.status).toEqual({ hh: "manual" });
    expect(opened.saved.cv.id).toBe(t.cv.id);
    expect((await t.request("interviews/" + t.id)).job.appliedAt).toBeFalsy();
    for (let i = 0; i < 2; i++)
      await t.request(t.path + "confirm", {
        id: t.id,
        channel: "hh",
        confirm: true,
      });
    const after = await t.request("interviews/" + t.id);
    expect(after.job.appliedAt).toBeTruthy();
    expect(
      after.events.filter((e: { toStage: string }) => e.toStage === "applied"),
    ).toHaveLength(1);
    expect(gmail.prepare).not.toHaveBeenCalled();
    expect(gmail.send).not.toHaveBeenCalled();
  } finally {
    await stopServer(t.server);
  }
});

it("only one reviewed request crosses the transport boundary and the selected PDF stays fixed", async () => {
  const t = await setup();
  try {
    const next = await t.request(t.path + "preview", t.input);
    const take = async (review: string) =>
      fetch(t.server.baseUrl + "/api/" + t.path + "dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: t.input, review, confirm: true }),
      });
    const replies = await Promise.all([
      take(t.preview.review),
      take(next.review),
    ]);
    expect(replies.some((r) => r.ok)).toBe(true);
    expect(gmail.send).toHaveBeenCalledTimes(1);
    const history = await t.request(t.path + "history/" + t.id);
    expect(history.cv.id).toBe(t.cv.id);
    expect(history.sentAt.email).toBeTruthy();
    expect((await t.request("interviews/" + t.id)).job.appliedAt).toBeTruthy();
  } finally {
    await stopServer(t.server);
  }
});

it("copies only the reviewed Telegram PDF and does not mark the application sent", async () => {
  const t = await setup();
  try {
    const input = {
      ...t.input,
      items: [{ ...t.input.items[0], channels: ["telegram"] }],
    };
    const { review } = await t.request(t.path + "preview", input);
    await t.request(t.path + "dispatch", { input, review, confirm: true });
    const copy = (cvId: string) =>
      fetch(t.server.baseUrl + "/api/" + t.path + "telegram-pdf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-JobOps-Action": "copy-pdf",
        },
        body: JSON.stringify({ id: t.id, cvId }),
      });
    await t.request(t.path + "telegram-pdf", { id: t.id, cvId: t.cv.id }, 403);
    expect((await copy("00000000-0000-4000-8000-000000000001")).status).toBe(
      409,
    );
    expect(clipboard).not.toHaveBeenCalled();
    expect((await copy(t.cv.id)).status).toBe(200);
    expect(clipboard).toHaveBeenCalledWith(t.pdf, "Resume-v1.pdf");
    expect((await t.request(t.path + "history/" + t.id)).status.telegram).toBe(
      "manual",
    );
    expect(gmail.send).not.toHaveBeenCalled();
  } finally {
    await stopServer(t.server);
  }
});

it("revises a saved manual hh draft and confirms Telegram", async () => {
  const t = await setup();
  try {
    const input = {
      ...t.input,
      items: [{ ...t.input.items[0], channels: ["hh"] }],
    };
    const first = await t.request(t.path + "preview", input);
    const { rows } = await t.request(t.path + "dispatch", {
      input,
      review: first.review,
      confirm: true,
    });
    const saved = rows[0];
    const edited = {
      ...input,
      items: [
        {
          ...input.items[0],
          editKey: deliveryKey(saved),
          draft: "Revised",
          channels: ["telegram"],
        },
      ],
    };
    const preview = await t.request(t.path + "preview", edited);
    const result = await t.request(t.path + "dispatch", {
      input: edited,
      review: preview.review,
      confirm: true,
    });
    const saved2 = result.rows[0];
    expect(saved2.draft).toBe("Revised");
    expect(saved2.status.telegram).toBe("manual");
    await t.request(t.path + "preview", edited, 409);
    const confirmed = await t.request(t.path + "confirm", {
      id: t.id,
      channel: "telegram",
      revision: saved2.revision,
      confirm: true,
    });
    expect(confirmed.status.telegram).toBe("sent");
    expect(gmail.prepare).not.toHaveBeenCalled();
    expect(gmail.send).not.toHaveBeenCalled();
  } finally {
    await stopServer(t.server);
  }
});

it("adds Telegram after confirmed hh without repeating the sent channel", async () => {
  const t = await setup();
  try {
    const input = {
      ...t.input,
      items: [{ ...t.input.items[0], channels: ["hh"] }],
    };
    const first = await t.request(t.path + "preview", input);
    await t.request(t.path + "dispatch", {
      input,
      review: first.review,
      confirm: true,
    });
    const saved = await t.request(t.path + "confirm", {
      id: t.id,
      channel: "hh",
      confirm: true,
    });
    const [opened] = await t.request(t.path + "options", { ids: [t.id] });
    const edited = {
      ...input,
      items: [
        {
          ...input.items[0],
          editKey: deliveryKey(opened.saved),
          channels: ["telegram"],
        },
      ],
    };
    await t.request(
      t.path + "preview",
      {
        ...edited,
        items: [{ ...edited.items[0], channels: ["hh"] }],
      },
      409,
    );
    const preview = await t.request(t.path + "preview", edited);
    const { rows } = await t.request(t.path + "dispatch", {
      input: edited,
      review: preview.review,
      confirm: true,
    });
    expect(rows[0].status).toEqual({ telegram: "manual" });
    expect(rows[0].channels.hh).toBeUndefined();
    expect(rows[0].history[0].status.hh).toBe("sent");
    expect(saved.status.hh).toBe("sent");
    expect((await t.request("interviews/" + t.id)).job.appliedAt).toBeTruthy();
    expect(gmail.prepare).not.toHaveBeenCalled();
    expect(gmail.send).not.toHaveBeenCalled();
  } finally {
    await stopServer(t.server);
  }
});

it("saves a revised draft with a new contact without sending or accepting an obsolete confirmation", async () => {
  const t = await setup();
  try {
    const input = {
      ...t.input,
      items: [{ ...t.input.items[0], channels: ["hh"] }],
    };
    const preview = await t.request(t.path + "preview", input);
    const { rows } = await t.request(t.path + "save", {
      input,
      review: preview.review,
      confirm: true,
    });
    const next = {
      ...input,
      items: [
        {
          ...input.items[0],
          draft: "Edited",
          editKey: deliveryKey(rows[0]),
          addresses: { email: "other@example.org" },
          channels: ["hh", "email"],
        },
      ],
    };
    const check = await t.request(t.path + "preview", next);
    const result = await t.request(t.path + "save/", {
      input: next,
      review: check.review,
      confirm: true,
    });
    expect(result.rows[0].channels.email).toBe("other@example.org");
    expect(result.rows[0].draft).toBe("Edited");
    const [reopened] = await t.request(t.path + "options", { ids: [t.id] });
    expect(reopened.channels.email).toBe("other@example.org");
    await t.request(
      t.path + "confirm",
      { id: t.id, channel: "hh", confirm: true },
      409,
    );
    expect((await t.request("interviews/" + t.id)).job.appliedAt).toBeFalsy();
    expect(gmail.prepare).not.toHaveBeenCalled();
    expect(gmail.send).not.toHaveBeenCalled();
  } finally {
    await stopServer(t.server);
  }
});

vi.mock("@server/services/document-text-extraction", () => ({
  extractPdfText: vi.fn().mockResolvedValue("Android SDK"),
}));
const model = vi.hoisted(() => vi.fn());
vi.mock(
  "@server/services/local-tasks/model-engine",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@server/services/local-tasks/model-engine")
    >()),
    installedModels: () => ["qwen3:4b-instruct"],
    previewModel: model,
  }),
);

it("answers questions from the saved plan without confirming hh or emailing", async () => {
  const t = await setup();
  try {
    const input = {
      ...t.input,
      items: [{ ...t.input.items[0], channels: ["hh"] }],
    };
    const { review } = await t.request(t.path + "preview", input);
    const { rows } = await t.request(t.path + "dispatch", {
      input,
      review,
      confirm: true,
    });
    await t.request(t.path + "background", {
      language: "ru",
      facts: "Три года Kotlin",
    });
    const body = {
      id: t.id,
      cvId: t.cv.id,
      questions: "1. Опыт Kotlin?\n2. Стаж KMP?",
    };
    const url = t.path + "questions";
    await t.request(url, { ...body, questions: " " }, 400);
    await t.request(
      url,
      { ...body, cvId: "11111111-1111-4111-8111-111111111111" },
      409,
    );
    expect(model).not.toHaveBeenCalled();
    model.mockResolvedValueOnce({
      text: JSON.stringify({ answer1: "Три года", answer2: "[уточнить]" }),
    });
    expect(await t.request(url, body)).toEqual({
      answer: "1. Три года\n\n2. [уточнить]",
    });
    expect(model.mock.calls[0][1].messages[1].content).toContain(
      "Три года Kotlin",
    );
    expect(model.mock.calls[0][1].messages[1].content).toContain("Android SDK");
    model.mockResolvedValueOnce({ text: '{"answer1":"Три года"}' });
    await t.request(url, body, 503);
    expect(
      (await t.request(t.path + "options", { ids: [t.id] }))[0].saved,
    ).toEqual(rows[0]);
    expect(gmail.send).not.toHaveBeenCalled();
  } finally {
    await stopServer(t.server);
  }
});
