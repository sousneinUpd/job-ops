import { androidProfile, jobKey } from "@shared/android-profile";
import { expect, it } from "vitest";

it("screens automated imports for experienced Android and KMP", () => {
  for (const title of [
    "Android Junior",
    "Стажёр Android",
    "Data Scientist",
    "Senior Kotlin Backend",
    "Тестировщик Android",
    "Android QA",
    "Senior Mobile Developer (Flutter)",
    "Junior KMP",
  ])
    expect(androidProfile({ title })).toBe(false);
  for (const title of [
    "Senior Android developer",
    "Middle+ Android",
    "Middle Android",
    "KMP Lead",
    "Kotlin Multiplatform",
  ])
    expect(androidProfile({ title })).toBe(true);
  expect(
    androidProfile({
      title: "Mobile Developer",
      jobDescription: "Android Kotlin",
    }),
  ).toBe(true);
});
it("groups regional links but keeps separate postings", () => {
  expect(jobKey("https://spb.hh.ru/vacancy/345/?utm_medium=email")).toBe(
    jobKey("https://hh.ru/vacancy/345"),
  );
  expect(jobKey("https://career.habr.com/vacancies/456?foo=1")).toBe(
    jobKey("https://career.habr.com/vacancies/456"),
  );
  expect(jobKey("https://hh.ru/vacancy/345")).not.toBe(
    jobKey("https://hh.ru/vacancy/346"),
  );
});
