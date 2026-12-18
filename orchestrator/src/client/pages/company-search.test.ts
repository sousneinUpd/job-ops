import { expect, it } from "vitest";
import { companyMatches, employerTerms } from "./company-search";

it.each([
  ["Сбер. IT", "sberbank"],
  ["Сбер", "сбербанк"],
  ["ПАО Сбербанк", "sber"],
  ["Sberbank", "СБЕР"],
  ["Т-Банк. ИТ. Разработка", "тбанк"],
  ["Т-Банк. ИТ. Разработка", "Т - Банк"],
  ["T Bank", "т—банк"],
  ["Т - банк", "tbank"],
  ["EPAM", "епам"],
  ["ЕПАМ", "epam"],
  ["Эпам", "ePaM"],
  ["Яндекс", "yandex"],
  ["Yandex", "яндекс"],
  ["Озон Банк", "ozon bank"],
  ["Газпромбанк", "gazprom"],
  ["МТС Банк. IT", "mts-bank"],
  ["АО «Ромашка»", "romashka"],
])("matches %s by %s", (name, q) =>
  expect(companyMatches(q)(employerTerms(name))).toBe(true));
it("does not map bank aliases to subsidiaries", () => {
  expect(companyMatches("сбербанк")(employerTerms("СберЗдоровье"))).toBe(false);
  expect(companyMatches("---")(employerTerms("EPAM"))).toBe(false);
});
it.each([
  ["ООО «Шелковый Маяк»", "shelkovyy mayak"],
  ["Финикс Венчурс", "finiks venchurs"],
  ["Южный Берег", "iuzhnyy-bereg"],
  ["Хрустальная Дуга", "hrustalnaya duga"],
  ["NevaX", "нева-кс"],
  ["Новая Линия. IT", "novayaliniyabank"],
  ["ПАО «Туман»", "туман банк"],
  ["Zhar-Ptitsa", "жар птица"],
  ["Цифра 58", "TSIFRA-58"],
])("uses general normalization for %s / %s", (name, q) =>
  expect(companyMatches(q)(employerTerms(name))).toBe(true));
it("requires a complete stem and never infers unrelated brand names", () => {
  expect(companyMatches("туманбанк")(employerTerms("Туман Здоровье"))).toBe(
    false,
  );
  expect(companyMatches("Tinkoff")(employerTerms("Т-Банк"))).toBe(false);
  for (let i = 1; i <= 50; i++) {
    const brand = "Щука " + i;
    expect(
      companyMatches("shchuka-" + i + "bank")(employerTerms(brand + ". IT")),
    ).toBe(true);
    expect(
      companyMatches("shchuka-" + i + "bank")(employerTerms(brand + " Сервис")),
    ).toBe(false);
  }
});
