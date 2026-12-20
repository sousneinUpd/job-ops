import { fireEvent, screen } from "@testing-library/react";
import { vi } from "vitest";
import { fetchApi } from "../api/core";
import { renderWithQueryClient } from "../test/renderWithQueryClient";
import { CvLibraryPanel } from "./CvLibraryPanel";

vi.mock("../api/core", () => ({ fetchApi: vi.fn(), fetchBlobApi: vi.fn() }));

import { describe, expect, it } from "vitest";
import { validPdfFile } from "./CvLibraryPanel";

describe("CV PDF upload", () => {
  it("accepts PDF files within the size limit", () => {
    expect(validPdfFile({ name: "cv.PDF", size: 5 * 1024 * 1024 })).toBe(true);
    expect(validPdfFile({ name: "cv.pdf", size: 5 * 1024 * 1024 + 1 })).toBe(
      false,
    );
    expect(validPdfFile({ name: "cv.pdf", size: 0 })).toBe(false);
    expect(validPdfFile({ name: "cv.txt", size: 100 })).toBe(false);
  });
});
it("shows the latest variant and checks another market independently of the upload", async () => {
  const api = vi.mocked(fetchApi);
  const item = {
    id: "new",
    family: "f",
    title: "New",
    market: "ru",
    language: "ru",
    version: 2,
    createdAt: "2026-01-01",
  };
  api.mockImplementation(async (path, options) => {
    if (path === "/local-agents/cvs" && !options)
      return [item, { ...item, id: "old", version: 1, title: "Old" }];
    if (path === "/local-agents/cvs/preview") return null;
    throw Error("Unexpected request");
  });
  renderWithQueryClient(<CvLibraryPanel />);
  expect(await screen.findByText(/New · Россия/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Рынок компании/), {
    target: { value: "international" },
  });
  fireEvent.change(screen.getByLabelText(/^Компания/), {
    target: { value: "Acme" },
  });
  fireEvent.click(screen.getByText("Проверить выбор"));
  expect(await screen.findByText("Подходящего резюме нет.")).toBeTruthy();
  expect(JSON.parse(String(api.mock.calls.at(-1)?.[1]?.body))).toEqual({
    company: "Acme",
    market: "international",
    language: "en",
  });
  fireEvent.change(screen.getByLabelText(/Язык резюме/), {
    target: { value: "ru" },
  });
  expect(screen.queryByText("Подходящего резюме нет.")).toBeNull();
});
