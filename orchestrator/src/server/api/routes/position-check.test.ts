import { inspectPosting, publicPosting } from "@server/services/position-check";
import { expect, it } from "vitest";

it("blocks personal links and strips tracking", () => {
  for (const u of [
    "http://127.0.0.1:3005/job/1",
    "https://mail.google.com/mail/u/0",
    "https://hh.ru/resume/1",
    "https://t.me/person",
    "https://hh.ru/search/vacancy",
  ])
    expect(publicPosting(u)).toBe("");
  expect(publicPosting("https://hh.ru/vacancy/1?utm_id=x")).toBe(
    "https://hh.ru/vacancy/1",
  );
});
it("checks a posting, not other jobs or scripts", () => {
  const status = (html: string) =>
    inspectPosting(html, "https://hh.ru/vacancy/12").state;
  for (const t of [
    "В архиве с 2 декабря 2026",
    "Вакансия в архиве",
    "Вакансия закрыта",
    "This job has expired",
  ])
    expect(status(t)).toBe("closed");
  expect(
    status(
      "<h1>Android</h1><script>Вакансия закрыта</script><button>Откликнуться</button>",
    ),
  ).toBe("open");
  for (const t of [
    "Войдите",
    "CAPTCHA Вакансия закрыта",
    "Не найдено",
    "<h1>Другие вакансии</h1>",
  ])
    expect(status(t)).toBe("unknown");
});
it("separates likely templates, explicit HR feedback, and six-month history", async () => {
  const { guessKind, archived } = await import(
    "@server/services/rejection-kind"
  );
  const url = "https://spb.hh.ru/vacancy/111";
  expect(
    guessKind(url, "applied", { note: "Причину отказа не сообщили." }),
  ).toBe("automatic");
  expect(
    guessKind(url, "applied", { note: "Нужен более свободный английский" }),
  ).toBe("personal");
  expect(guessKind(url, "technical_interview", {})).toBe("personal");
  expect(guessKind(url, null, { note: "Вакансия закрыта" })).toBe("vacancy");
  const t = new Date(2026, 0, 31, 12).getTime() / 1000;
  expect(archived(t, {}, "2026-07-30")).toBe(false);
  expect(archived(t, {}, "2026-07-31")).toBe(true);
  expect(archived(t, { reasonCode: "undated_history" }, "2026-12-01")).toBe(
    false,
  );
}, 30000);
