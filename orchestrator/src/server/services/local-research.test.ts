import { expect, it, vi } from "vitest";
import {
  explicitContacts,
  localContacts,
  salaryEvidence,
} from "./local-research";
import { fetchManualJobPage } from "./manualJobPage";

vi.mock("./manualJobPage", () => ({ fetchManualJobPage: vi.fn() }));
const url = "https://careers.example.org/jobs/android";
it("keeps explicitly published HR handles and ignores unrelated addresses", async () => {
  const found = await localContacts(
    url,
    "Support: support@example.org\nHR: @example_hiring\nРезюме: careers@example.org",
  );
  expect(found).toEqual({
    telegram: "@example_hiring",
    email: "careers@example.org",
    telegramUrl: url,
    emailUrl: url,
  });
  expect(fetchManualJobPage).not.toHaveBeenCalled();
  expect(
    explicitContacts("Подпишись на наш канал @company_news", url).telegram,
  ).toBe("");
});
it("checks links and limits footer addresses to the employer domain", async () => {
  vi.mocked(fetchManualJobPage).mockResolvedValue(
    '<main><p>HR: <a href="https://t.me/real_hr">Написать</a></p></main><footer>jobs@other.org recruitment@example.org</footer>',
  );
  expect(await localContacts(url, "")).toMatchObject({
    email: "recruitment@example.org",
    telegram: "@real_hr",
  });
});
it("does not fetch restricted sources or replace missing evidence with guesses", async () => {
  vi.mocked(fetchManualJobPage).mockClear();
  expect(
    (await localContacts("https://www.linkedin.com/jobs/view/123", "Android"))
      .email,
  ).toBe("");
  expect(fetchManualJobPage).not.toHaveBeenCalled();
});
it("requires a grade and Android in the same posting, uses a verbatim amount", () => {
  const row = {
    title: "Senior Android",
    jobDescription: "Зарплата: 300 000 ₽ net",
    salary: null,
    location: "Москва",
    jobUrl: url,
  };
  expect(salaryEvidence([row])).toEqual({
    senior: "300 000 ₽ net · Москва",
    seniorUrl: url,
  });
  for (const title of [
    "Android",
    "Senior iOS",
    "Middle/Senior Android",
    "QA Senior Android",
  ])
    expect(salaryEvidence([{ ...row, title }])).toEqual({});
  expect(
    salaryEvidence([{ ...row, jobDescription: "", salary: "500000 ₽" }]),
  ).toEqual({});
});
