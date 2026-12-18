import { beforeEach, describe, expect, it, vi } from "vitest";
import { readVacancy } from "./interview-research";
import { fetchManualJobPage } from "./manualJobPage";

vi.mock("./manualJobPage", () => ({ fetchManualJobPage: vi.fn() }));

const page = "https://job.ertelecom.ru/vacancies/vacancy87341?foo=x";
const vacancy = {
  id: 87341,
  name: "Android",
  company: { name: "ООО" },
  city: [{ name: "Москва" }],
  employment: [{ name: "Полный день" }],
  experience: [{ name: "3-6 лет" }],
  content:
    "<p>Разработка мобильного приложения для абонентов, поддержка существующих функций и участие в проектировании новых экранов.</p><ul><li>Kotlin</li></ul><script>hiddenMarker()</script>",
};
const fetchPage = vi.mocked(fetchManualJobPage);

describe("ER-Telecom vacancy import", () => {
  beforeEach(() => {
    fetchPage.mockReset();
  });
  it("loads the public API and converts HTML into readable text", async () => {
    fetchPage.mockResolvedValue(JSON.stringify(vacancy));
    const result = await readVacancy(page);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage).toHaveBeenCalledWith(
      "https://job.ertelecom.ru/api/vacancy/87341/",
      expect.any(AbortSignal),
      "json",
    );
    expect(result).toMatchObject({ title: "Android", company: "ООО" });
    for (const text of ["Москва", "Полный день", "3-6 лет"])
      expect(result.description).toContain(text);
    expect(result.description).toMatch(/[•-]\s*Kotlin/);
    expect(result.description).not.toContain("hiddenMarker");
  });
  it.each([
    { id: 87342 },
    { content: "" },
  ])("rejects invalid data %j", async (override) => {
    fetchPage.mockResolvedValue(JSON.stringify({ ...vacancy, ...override }));
    await expect(readVacancy(page)).rejects.toThrow();
  });
  it("keeps lookalike domains on the generic page reader", async () => {
    const url = page.replace("ertelecom.ru", "ertelecom.ru.example.org");
    fetchPage.mockRejectedValue(new Error("fixture"));
    await expect(readVacancy(url)).rejects.toThrow("fixture");
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage).toHaveBeenCalledWith(url, expect.any(AbortSignal));
  });
});
