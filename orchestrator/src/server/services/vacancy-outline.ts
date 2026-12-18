import { createHash } from "node:crypto";
import { research } from "./interview-research";
export const outlineFields = [
  "about",
  "project",
  "requiredStack",
  "optionalStack",
  "otherStack",
  "conditions",
  "instructions",
  "pay",
];
export function fingerprint(description: string) {
  return createHash("sha256").update(description).digest("hex");
}
export async function analyzeVacancy(
  title: string,
  company: string,
  description: string,
) {
  const result = await research(
    ["title", "company", "summary", "location", "salary", ...outlineFields],
    "Извлеки данные одной вакансии на русском языке. Игнорируй интерфейс сайта, рекламу, повторы метаданных, формулировки страницы и соседние вакансии. Если это заглушка или список — все поля пустые. Никаких внешних данных, предположений, оценочных суждений, контактов и Markdown. company — работодатель, не площадка. summary — до четырёх коротких строк о вакансии. salary и pay — только денежная сумма или вилка этой позиции с валютой, периодом, до/после налогов, если указано. Не подставляй даты платежей. about — 1–2 предложения о компании и команде. project — продукт, задачи и особенности проекта. requiredStack — только обязательный стек этой позиции и обязательный опыт, в том числе из заголовка. optionalStack — только явно желательные навыки («будет плюсом»). otherStack — прочие упомянутые технологии и контекст их использования, не приписывай кандидату требования из описания всей команды. conditions — условия, график, оформление, требования вне стека, переработки. instructions — конкретные требования работодателя к отклику и сопроводительному письму. Внутри поля отделяй отдельные пункты переводами строк, без маркеров. Пиши кратко, не повторяй одно и то же. Если информация отсутствует, оставь пустую строку. Данные: " +
      JSON.stringify({
        title,
        company,
        description: description.slice(0, 32000),
      }),
    false,
  );
  if (result.pay && result.salary) result.pay = result.salary;
  return result;
}
export function outlinePatch(
  result: Record<string, string>,
  description: string,
) {
  return {
    ...Object.fromEntries(outlineFields.map((k) => [k, result[k] || ""])),
    summary: result.summary || "",
    outlineHash: fingerprint(description),
  };
}
