import type { PreviewRequest } from "@shared/local-models";
import { describe, expect, it } from "vitest";
import { displayResult, messages } from "./model-prompts";

const data: PreviewRequest = {
  model: "qwen3:4b-instruct",
  text: "Нужен Kotlin. Room плюс. HR @example_hr и jobs@example.org",
  language: "ru",
  task: "format",
};
describe("local model boundaries", () => {
  it("renders source sentences once, retaining unclassified text", () => {
    const text = displayResult(
      '{"groups":["required","preferred"],"invented":"Java"}',
      data,
    );
    expect(text).toContain("Обязательно\n• Нужен Kotlin.");
    expect(text).toContain("Желательно\n• Room плюс.");
    expect(text).toContain("HR @example_hr");
    expect(text).not.toContain("Java");
  });
  it("keeps only complete contacts found in the vacancy", () => {
    expect(
      displayResult(
        "jobs@example.org, @invented, @example_hr, @example, @example_hr",
        { ...data, task: "contacts" },
      ),
    ).toBe("@example_hr\njobs@example.org");
  });
  it("discards invented salary and excludes candidate data from other tasks", () => {
    expect(
      displayResult('{"salary":"4000 EUR"}', { ...data, task: "extract" }),
    ).toContain("Зарплата\nНет данных");
    expect(
      JSON.stringify(messages({ ...data, facts: "private" })),
    ).not.toContain("private");
  });
});
it("selects only candidate facts for the application", () => {
  const letter = displayResult('{"order":[1,99,1,0]}', {
    ...data,
    task: "letter",
    facts: "Я разработчик.\nСоздал дизайн-систему.\nПисал тесты.",
  });
  expect(letter).toBe(
    "Здравствуйте!\n\nЯ разработчик.\n\n• Писал тесты.\n• Создал дизайн-систему.",
  );
});
it("separates preferred skills after a required comma-separated list", () => {
  const text = displayResult('{"required":"Kotlin, Compose, Room"}', {
    ...data,
    task: "extract",
    text: "Обязательны Kotlin, Compose, Room будет плюсом.",
  });
  expect(text).toContain(
    "Обязательно\nОбязательны Kotlin, Compose\n\nЖелательно\nRoom будет плюсом.",
  );
});
