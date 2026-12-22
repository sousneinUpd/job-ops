import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { fetchApi } from "../api/core";
import { renderWithQueryClient } from "../test/renderWithQueryClient";
import { ApplicationPlanDialog } from "./ApplicationPlanDialog";

vi.mock("../api/core", () => ({ fetchApi: vi.fn() }));

const row = {
  id: "1",
  title: "Android Developer",
  company: "Example",
  market: "ru",
  description: "Compose",
  draft: "",
  channels: { email: "hr@example.org", telegram: "@example" },
  warning: "",
};
const cv = { id: "v", title: "CV", version: 1, market: "ru", language: "ru" };

function setup(draft = "", changed = false) {
  const api = vi.mocked(fetchApi);
  api.mockReset();
  api.mockImplementation(async (path, options) => {
    if (path.endsWith("/background"))
      return { ru: "Привет!\nРазработал UI на Compose." };
    if (path.endsWith("/options")) return [{ ...row, draft }];
    if (path.endsWith("/cvs")) return [cv, { ...cv, id: "b", title: "Other" }];
    if (path.endsWith("/experience"))
      return {
        experience: path.includes("/b/")
          ? "Other experience"
          : "Original experience",
      };
    if (path.endsWith("/preview")) {
      const body = JSON.parse(String(options?.body));
      const item = body.items[0];
      return {
        review: "token",
        rows: [
          {
            ...row,
            draft: item.draft,
            channels: Object.fromEntries(
              item.channels.map((c: keyof typeof row.channels) => [
                c,
                changed ? "changed@example.org" : row.channels[c],
              ]),
            ),
            cv: body.cvId === "b" ? { ...cv, id: "b", title: "Other" } : cv,
            issues: [],
          },
        ],
      };
    }
    if (path.endsWith("/dispatch"))
      return {
        rows: [
          {
            ...row,
            cv,
            status: { email: "sent", telegram: "manual" },
            note: "Accepted",
          },
        ],
      };
    throw Error("Unexpected request: " + path);
  });
  renderWithQueryClient(<ApplicationPlanDialog ids={["1"]} close={() => {}} />);
  return api;
}

it("composes on open, previews edits automatically and dispatches once", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  try {
    const api = setup();
    const field = (await screen.findByLabelText(
      "Текст: Android Developer",
    )) as HTMLTextAreaElement;
    await waitFor(() =>
      expect(field.value).toContain("Разработал UI на Compose."),
    );
    expect(field.value).toContain(
      "Android Developer.\n\nПривет!\n\nДля этой роли",
    );
    expect(screen.queryByText("Проверить без отправки")).toBeNull();
    const send = screen.getByRole("button", { name: "Отправить" });
    fireEvent.change(field, { target: { value: "Edited" } });
    expect(send).toBeDisabled();
    await waitFor(() => expect(send).toBeEnabled());
    expect(screen.getByText("CV · v1", { selector: "strong" })).toBeTruthy();
    fireEvent.click(send);
    await screen.findByText("Accepted");
    const calls = api.mock.calls.filter(([p]) => p.endsWith("/dispatch"));
    expect(calls).toHaveLength(1);
    const body = JSON.parse(String(calls[0][1]?.body));
    expect(body.review).toBe("token");
    expect(body.confirm).toBe(true);
    expect(body.input.items[0].draft).toBe("Edited");
    expect(screen.getByText("Я отправил")).toBeTruthy();
  } finally {
    open.mockRestore();
  }
});

it("preserves saved drafts and refreshes preview after channel changes", async () => {
  const api = setup("Saved draft");
  const field = (await screen.findByLabelText(
    "Текст: Android Developer",
  )) as HTMLTextAreaElement;
  expect(field.value).toBe("Saved draft");
  const send = screen.getByRole("button", { name: "Отправить" });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(screen.getByLabelText(/hr@example.org/));
  expect(send).toBeDisabled();
  await waitFor(() => expect(send).toBeEnabled());
  const previews = api.mock.calls.filter(([p]) => p.endsWith("/preview"));
  const body = JSON.parse(String(previews[previews.length - 1][1]?.body));
  expect(body.items[0].channels).toEqual(["telegram"]);
  expect(send.textContent).toBe("Открыть Telegram");
  expect(field.value).toBe("Saved draft");
});

it("refreshes the actual attachment and experience without sending", async () => {
  const api = setup("Saved");
  await screen.findByText("Original experience");
  const cvSelect = screen.getByRole("combobox", { name: /^Резюме/ });
  fireEvent.change(cvSelect, { target: { value: "b" } });
  const send = screen.getByRole("button", { name: "Отправить" });
  expect(send).toBeDisabled();
  expect(await screen.findByText("Other experience")).toBeTruthy();
  expect(send).toBeEnabled();
  expect(api.mock.calls.some(([p]) => p.endsWith("/dispatch"))).toBe(false);
});
it("blocks a changed recipient instead of dispatching a different plan", async () => {
  const api = setup("Saved", true);
  await screen.findByText(/Данные изменились/);
  expect(screen.getByRole("button", { name: "Отправить" })).toBeDisabled();
  expect(api.mock.calls.some(([p]) => p.endsWith("/dispatch"))).toBe(false);
});

it("reopens a manual Telegram draft directly without dispatching or suggesting Gmail", async () => {
  const api = vi.mocked(fetchApi);
  api.mockReset();
  const saved = {
    ...row,
    channels: { telegram: "@example" },
    draft: "Привет & тест",
    status: { telegram: "manual" },
    cv,
    note: "",
  };
  api.mockImplementation(async (path) => {
    if (path.endsWith("/options")) return [{ ...row, saved }];
    if (path.endsWith("/telegram-pdf")) return { copied: true };
    if (path.endsWith("/cvs")) return [cv];
    if (path.endsWith("/background")) return {};
    throw Error("unexpected request");
  });
  renderWithQueryClient(<ApplicationPlanDialog ids={["1"]} close={() => {}} />);
  const chat = await screen.findByRole("link", { name: "Открыть Telegram" });
  expect(chat.getAttribute("href")).toBe(
    "https://t.me/example?text=" + encodeURIComponent(saved.draft),
  );
  expect(screen.getByText("Я отправил")).toBeTruthy();
  expect(screen.getByText("Скачать PDF · v1")).toBeTruthy();
  expect(screen.queryByText(/Gmail|Отправленные/)).toBeNull();
  const replace = vi.fn();
  const open = vi.spyOn(window, "open").mockReturnValue({
    document: { body: {} },
    location: { replace },
    closed: false,
  } as unknown as Window);
  try {
    fireEvent.click(screen.getByText("Скопировать PDF и открыть Telegram"));
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(chat.getAttribute("href")),
    );
    const call = api.mock.calls.find(([p]) => p.endsWith("/telegram-pdf"));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      id: row.id,
      cvId: cv.id,
    });
  } finally {
    open.mockRestore();
  }

  expect(screen.queryByRole("button", { name: "Отправить" })).toBeNull();
  expect(
    api.mock.calls.some(([path]) => /preview|dispatch|confirm/.test(path)),
  ).toBe(false);
});

it("edits a site-only draft, switches to a new Telegram contact and saves without dispatch", async () => {
  const api = vi.mocked(fetchApi);
  api.mockReset();
  const saved = {
    ...row,
    channels: { site: "https://example.org/jobs/123" },
    draft: "Original",
    status: { site: "manual" },
    cv,
    note: "",
    createdAt: "2026-01-01",
  };
  api.mockImplementation(async (path, options) => {
    if (path.endsWith("/options"))
      return [
        {
          ...row,
          channels: { ...saved.channels, telegram: "@example" },
          saved,
        },
      ];
    if (path.endsWith("/cvs")) return [cv];
    if (path.endsWith("/background")) return {};
    if (path.endsWith("/experience")) return {};
    if (path.endsWith("/preview")) {
      const item = JSON.parse(String(options?.body)).items[0];
      return {
        review: "ok",
        rows: [
          {
            ...row,
            cv,
            channels: { telegram: "@example" },
            draft: item.draft,
            issues: [],
          },
        ],
      };
    }
    if (path.endsWith("/save"))
      return {
        rows: [
          {
            ...saved,
            draft: "Edited",
            channels: { telegram: "@example" },
            status: { telegram: "manual" },
            note: "Saved!",
          },
        ],
      };
    throw Error("Unexpected request " + path);
  });
  renderWithQueryClient(<ApplicationPlanDialog ids={["1"]} close={() => {}} />);
  fireEvent.click(await screen.findByText("Изменить отклик и каналы"));
  const field = await screen.findByLabelText("Текст: Android Developer");
  expect(field).toHaveValue("Original");
  fireEvent.change(field, { target: { value: "Edited" } });
  fireEvent.click(screen.getByLabelText(/example.org\/jobs/));
  fireEvent.click(screen.getByLabelText(/@example/));
  const save = screen.getByText("Сохранить черновик");
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  await screen.findByText("Saved!");
  const call = api.mock.calls.find(([p]) => p.endsWith("/save"));
  expect(JSON.parse(String(call?.[1]?.body)).input.items[0]).toMatchObject({
    draft: "Edited",
    channels: ["telegram"],
    editKey: expect.any(String),
  });
  expect(api.mock.calls.some(([p]) => p.endsWith("/dispatch"))).toBe(false);
});
