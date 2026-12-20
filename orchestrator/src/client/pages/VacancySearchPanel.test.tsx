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
