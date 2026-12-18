import {
  type Bucket,
  companyCases,
  employerKey,
  freezesCompany,
} from "@shared/availability";
import { expect, it } from "vitest";

function attempt(
  id: string,
  employer: string,
  section: Bucket,
  stage = "applied",
  latestEventAt = 0,
) {
  return { job: { id, employer }, section, stage, latestEventAt };
}
it("combines roles across stages without losing IDs or mixing subsidiaries", () => {
  const rows = [
    attempt("one", "Сбер", "empty", "closed"),
    attempt("two", "Сбер. IT", "board", "technical_interview"),
    attempt("three", "ПАО Сбербанк", "board", "applied", 12),
    attempt("four", "СберЗдоровье", "silent"),
    attempt("five", "СберЗдоровье", "empty"),
  ];
  const { primary, cases } = companyCases(
    rows,
    (c) => c.section,
    () => false,
  );
  expect(primary.map((c) => c.job.id)).toEqual(["two", "four"]);
  expect(cases.get("one")?.map((c) => c.job.id)).toEqual([
    "two",
    "three",
    "one",
  ]);
  expect(cases.get("three")).toBe(cases.get("two"));
  expect(cases.size).toBe(5);
  expect(employerKey("МТС Банк. IT", "a")).toBe(employerKey("МТС Банк", "b"));
  expect(employerKey("МТС Банк", "a")).not.toBe(
    employerKey("МТС Веб Сервисы", "b"),
  );
});
it("keeps unknown employers separate and prioritizes open positions", () => {
  const rows = [
    attempt("1", "hh.ru", "board"),
    attempt("2", "hh.ru", "board"),
    attempt("3", "VK", "silent", "closed", 20),
    attempt("4", "VK", "silent", "applied", 1),
  ];
  const { primary } = companyCases(
    rows,
    (c) => c.section,
    (c) => c.job.id === "4",
  );
  expect(primary.map((c) => c.job.id)).toEqual(["1", "2", "4"]);
});
it("separates interview failures from position decisions", () => {
  expect(freezesCompany("technical_interview", "")).toBe(true);
  expect(
    freezesCompany(
      "technical_interview",
      "На эту роль выбрали другого кандидата",
    ),
  ).toBe(false);
  expect(freezesCompany("technical_interview", "Позицию закрыли")).toBe(false);
  expect(freezesCompany("recruiter_screen", "")).toBe(false);
  expect(freezesCompany("recruiter_screen", "Не хватило опыта KMP")).toBe(
    false,
  );
  expect(
    freezesCompany(
      "recruiter_screen",
      "Не хватило коммерческого опыта KMP",
      "company_failure",
    ),
  ).toBe(true);
  expect(freezesCompany("technical_interview", "", "position_only")).toBe(
    false,
  );
  expect(freezesCompany("recruiter_screen", "", "company_failure")).toBe(true);
});
