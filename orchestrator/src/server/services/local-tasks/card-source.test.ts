import { expect, it } from "vitest";
import { exactPay, splitDescription } from "./card-source";

it("preserves explicit salary and tax terms when the model reformats or drops pay", () => {
  expect(
    exactPay("300000 RUB", "Android. Зарплата 300 000 ₽ на руки. Удалённо."),
  ).toBe("300 000 ₽ на руки");
  expect(exactPay("", "Salary: €6000 gross per month")).toBe(
    "€6000 gross per month",
  );
  expect(exactPay("", "Оклад от 250 000 до 350 000 руб до налогов")).toBe(
    "от 250 000 до 350 000 руб до налогов",
  );
});
it("rejects invented pay and dates", () => {
  expect(exactPay("6000 EUR", "Kotlin. Команда из 6 человек")).toBe("");
  expect(exactPay("15 числа", "Зарплата 15 числа")).toBe("");
});
it("retains the end of long descriptions", () => {
  const s = "a".repeat(39980) + "\nRoom будет плюсом";
  const chunks = splitDescription(s);
  expect(chunks.every((x) => x.length <= 3800)).toBe(true);
  expect(chunks.join("").replace(/\s/g, "")).toBe(s.replace(/\s/g, ""));
});
