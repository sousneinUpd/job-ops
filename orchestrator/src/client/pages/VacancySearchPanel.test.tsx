import { defaultSearch } from "@shared/discovery";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { fetchApi } from "../api/core";
import { renderWithQueryClient } from "../test/renderWithQueryClient";
import { VacancySearchPanel } from "./VacancySearchPanel";

vi.mock("../api/core", () => ({ fetchApi: vi.fn() }));

it("marks opened vacancies, filters regional counts and allows manual changes without starting a search", async () => {
  const url = "https://example.org/android";
  const viewedAt = Date.now();
  const api = vi.mocked(fetchApi);
  api.mockImplementation(async (path, options) => {
    switch (path) {
      case "/local-agents":
        return { runs: [], mode: "ready", schedule: { enabled: false } };
      case "/local-agents/discovery/settings":
        return defaultSearch;
      case "/local-agents/discovery":
        return {
          reports: [],
          hits: [{ url, title: "Android", region: "ru", category: "contract" }],
        };
      case "/local-agents/discovery/viewed":
        return {
          viewedAt: JSON.parse(String(options?.body)).viewed ? viewedAt : null,
        };
      default:
        throw new Error("Unexpected request");
    }
  });
  renderWithQueryClient(<VacancySearchPanel />);
  const link = await screen.findByRole("link", { name: "Android" });
  link.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(link);
  const badge = `Просмотрено · ${new Date(viewedAt).toLocaleDateString("ru-RU")}`;
  await screen.findByText(badge);
  const filter = screen.getByLabelText("Скрыть просмотренные");
  fireEvent.click(filter);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText("РФ · 0")).toBeTruthy();
  fireEvent.click(filter);
  fireEvent.click(screen.getByText("Снять отметку"));
  await waitFor(() =>
    expect(
      screen.getByText("Отметить просмотренной").hasAttribute("disabled"),
    ).toBe(false),
  );
  fireEvent.click(screen.getByText("Отметить просмотренной"));
  await screen.findByText(badge);
  expect(
    api.mock.calls.filter(([, options]) => options?.method === "POST"),
  ).toEqual(
    [true, false, true].map((viewed) => [
      "/local-agents/discovery/viewed",
      { method: "POST", body: JSON.stringify({ url, viewed }) },
    ]),
  );
});

const url = "https://example.org/job";
const hit = {
  url,
  title: "Android",
  description: "Kotlin",
  company: "Example",
  category: "contract",
};
const open = {
  state: "open",
  region: "worldwide",
  note: "Доступна",
  reason: "Без ограничений",
  checked: new Date().toISOString(),
};
const addLabel = "Добавить в «Создано»";
function setupCheck(check: () => Promise<unknown>) {
  const api = vi.mocked(fetchApi).mockClear();
  api.mockImplementation(async (path) => {
    switch (path) {
      case "/local-agents":
        return { runs: [], mode: "ready", schedule: { enabled: false } };
      case "/local-agents/discovery/settings":
        return defaultSearch;
      case "/local-agents/discovery":
        return { updatedAt: 1, reports: [], hits: [hit] };
      case "/local-agents/discovery/check":
        return check();
      case "/interviews":
        return { id: "1", duplicate: false };
      default:
        throw new Error("Unexpected request");
    }
  });
  const { queryClient } = renderWithQueryClient(<VacancySearchPanel />);
  return {
    queryClient,
    posts: () => api.mock.calls.filter(([, opts]) => opts?.method === "POST"),
  };
}
it("blocks closed vacancies and reuses a fresh manual recheck", async () => {
  const check = vi
    .fn()
    .mockResolvedValueOnce({ ...open, state: "closed" })
    .mockResolvedValue(open);
  const { posts } = setupCheck(check);
  fireEvent.click(await screen.findByText(addLabel));
  await screen.findByText(/Закрыта/);
  expect(screen.getByText(addLabel).hasAttribute("disabled")).toBe(true);
  expect(posts()).toEqual([
    [
      "/local-agents/discovery/check",
      { method: "POST", body: JSON.stringify({ url }) },
    ],
  ]);
  fireEvent.click(screen.getByText("Проверить ещё раз"));
  await screen.findByText(/Открыта/);
  fireEvent.click(screen.getByText(addLabel));
  await waitFor(() => expect(posts()).toHaveLength(3));
  expect(posts()[2]).toEqual([
    "/interviews",
    {
      method: "POST",
      body: JSON.stringify({
        url,
        title: hit.title,
        company: hit.company,
        description: hit.description,
        feedImport: false,
        outlineProvider: "local",
      }),
    },
  ]);
});
it.each([
  ["unknown", "worldwide"],
  ["open", "restricted"],
  ["open", "review"],
])("requires confirmation for %s / %s", async (state, region) => {
  const { posts } = setupCheck(async () => ({
    ...open,
    state,
    region,
    reason: "Уточнить у компании",
  }));
  fireEvent.click(await screen.findByText(addLabel));
  await screen.findByText(/Уточнить у компании/);
  expect(posts()).toHaveLength(1);
  fireEvent.click(screen.getByText("Сохранить без отклика"));
  await waitFor(() => expect(posts()[1]?.[0]).toBe("/interviews"));
});
it("checks again after five minutes", async () => {
  const check = vi
    .fn()
    .mockResolvedValueOnce({
      ...open,
      checked: new Date(Date.now() - 301000).toISOString(),
    })
    .mockResolvedValue({ ...open, state: "closed" });
  const { posts } = setupCheck(check);
  fireEvent.click(await screen.findByText("Проверить"));
  await screen.findByText(/Открыта/);
  fireEvent.click(screen.getByText(addLabel));
  await screen.findByText(/Закрыта/);
  expect(posts().map(([path]) => path)).toEqual(
    Array(2).fill("/local-agents/discovery/check"),
  );
});
it("discards a pending save when search results change", async () => {
  let finish = () => {};
  const pending = new Promise((resolve) => {
    finish = () => resolve(open);
  });
  const { queryClient, posts } = setupCheck(() => pending);
  fireEvent.click(await screen.findByText(addLabel));
  await screen.findByText("Проверяем…");
  queryClient.setQueryData(["local-agents", "discovery"], {
    updatedAt: 2,
    reports: [],
    hits: [{ ...hit, title: "New" }],
  });
  await screen.findByText("New");
  finish();
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(posts()).toHaveLength(1);
  expect(screen.getByText("Проверить")).toBeTruthy();
});
