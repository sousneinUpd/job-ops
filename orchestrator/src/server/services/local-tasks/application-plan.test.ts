import { describe, expect, it } from "vitest";
import { destinations, parsePlan, previewRow } from "./application-plan";

const input = {
  mode: "manual",
  market: "ru",
  language: "ru",
  items: [{ id: "job1", channels: ["email"], draft: "" }],
};

describe("parsePlan", () => {
  it("accepts an empty draft", () => {
    expect(parsePlan(input)).toMatchObject(input);
  });
  it.each([
    { ...input, mode: "other" },
    { ...input, cvId: "invalid" },
    { ...input, items: [] },
    { ...input, items: [{ id: "job1", channels: [], draft: "" }] },
    {
      ...input,
      items: [{ id: "job1", channels: ["email", "email"], draft: "" }],
    },
    { ...input, items: [{ id: "job1", channels: ["fax"], draft: "" }] },
    { ...input, items: [...input.items, ...input.items] },
  ])("rejects invalid input %j", (value) => {
    expect(() => parsePlan(value)).toThrow();
  });
});

describe("destinations", () => {
  it("keeps valid contacts and deduplicates the same HH link", () => {
    const url = "https://hh.ru/vacancy/123";
    const result = destinations({
      jobUrl: url,
      applicationLink: url,
      tg: "@contact",
      mail: "jobs@example.com",
    });
    expect(result.hh).toBeTruthy();
    expect(result.site).toBeFalsy();
    expect(result.telegram).toBe("@contact");
    expect(result.email).toBe("jobs@example.com");
  });
  it("rejects unsafe URLs and invalid contacts", () => {
    const result = destinations({
      jobUrl: "https://user:pass@example.com",
      applicationLink: "javascript:alert(1)",
      tg: "not a handle!",
      mail: "invalid",
    });
    expect(Object.values(result).filter(Boolean)).toHaveLength(0);
  });
});

describe("previewRow", () => {
  it("reports missing destinations, CV, draft and warnings", () => {
    const row = {
      id: "job1",
      title: "Engineer",
      company: "Acme",
      draft: "",
      channels: { telegram: "@contact" },
      market: "ru" as const,
      warning: "Check vacancy",
    };
    const result = previewRow(
      row,
      { id: "job1", channels: ["telegram", "email"], draft: "" },
      null,
      "auto",
    );
    expect(result).toMatchObject({
      id: "job1",
      title: "Engineer",
      company: "Acme",
      cv: null,
      channels: { telegram: "@contact" },
    });
    expect(result.channels).not.toHaveProperty("email");
    expect(result.issues.length).toBeGreaterThanOrEqual(4);
  });
});
