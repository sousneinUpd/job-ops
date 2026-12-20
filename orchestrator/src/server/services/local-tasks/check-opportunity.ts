import type { Opportunity, VacancyCheck } from "@shared/discovery";
import { JSDOM } from "jsdom";
import { fetchManualJobPage } from "../manualJobPage";
import { inspectPosting, publicPosting } from "../position-check";
import { readableText } from "../vacancy-text";
import { regionEvidence } from "./region-evidence";

export async function checkOpportunity(
  hit: Opportunity,
): Promise<VacancyCheck> {
  const unknown = (note: string): VacancyCheck => ({
    state: "unknown",
    note,
    checked: new Date().toISOString(),
    ...regionEvidence(hit, ""),
  });
  const url = publicPosting(hit.url);
  if (!url)
    return unknown(
      "Проверьте оригинал вручную. Автоматическая проверка этой ссылки недоступна.",
    );
  try {
    const html = await fetchManualJobPage(url, AbortSignal.timeout(15000));
    const result = inspectPosting(html, url);
    const doc = JSDOM.fragment(html);
    doc
      .querySelectorAll("header nav,nav,footer,aside,[hidden],template")
      .forEach((n) => {
        n.remove();
      });
    const container = doc.ownerDocument.createElement("div");
    container.append(doc);
    const heading =
      (
        container.querySelector('[data-qa="vacancy-title"]') ||
        container.querySelector("h1") ||
        container.querySelector("h2")
      )?.textContent || "";
    const normalize = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^\p{L}\d]+/gu, " ")
        .trim();
    const expected = normalize(hit.title);
    if (
      result.state === "open" &&
      (!expected || !normalize(heading).includes(expected))
    ) {
      return unknown(
        "Заголовок на сайте не совпадает с вакансией. Сверьте оригинал.",
      );
    }
    const main =
      container.querySelector('[data-qa="vacancy-description"]') ||
      container.querySelector("main,article") ||
      container;
    const text = readableText(main).slice(0, 40000);
    return {
      state: result.state,
      note: result.note,
      checked: result.checked,
      ...regionEvidence(hit, text),
    };
  } catch {
    return unknown(
      "Не удалось прочитать оригинал. Повторите проверку или откройте ссылку вручную.",
    );
  }
}
