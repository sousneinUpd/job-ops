import { describe, expect, it } from "vitest";
import { briefContent } from "./VacancyBrief";

describe("briefContent", () => {
  it("uses a bounded description when saved details are absent", () => {
    const brief = briefContent({
      id: "1",
      title: "Developer",
      company: "Example",
      draft: "",
      channels: {},
      market: "ru",
      warning: "",
      description:
        "Разработка сервиса.\nТребования: TypeScript.\n" + "x".repeat(900),
    });
    expect(brief.about).toBe("Разработка сервиса.");
    expect(brief.required).toBe("Требования: TypeScript.");
    expect(brief.about.length).toBeLessThanOrEqual(350);
  });
});

it("extracts responsibilities and requirements from a Telegram post with standalone headings", () => {
  const brief = briefContent({
    id: "j",
    title: "Mobile",
    company: "Team",
    channels: {},
    draft: "",
    market: "ru",
    warning: "",
    description:
      "Page Title: Telegram\n#android\nЗадачи:\nРазвивать приложение\nТребования:\nKotlin и Compose\nУсловия:\nОфис",
  });
  expect(brief.about).toBe("Развивать приложение");
  expect(brief.required).toBe("Kotlin и Compose");
});
