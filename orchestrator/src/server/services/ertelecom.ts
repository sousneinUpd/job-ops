import { unprocessableEntity } from "@infra/errors";
import { JSDOM } from "jsdom";
import { z } from "zod";
import { fetchManualJobPage } from "./manualJobPage";
import { readableText } from "./vacancy-text";

const named = z.object({ name: z.string().trim().min(1) });
const options = z.array(named).nullish();
const vacancy = named.extend({
  id: z.number().int(),
  company: named,
  city: options,
  employment: options,
  experience: options,
  content: z.string(),
});

// The public HTML is a placeholder until the careers app loads this record.
export async function readErtelecom(url: URL, signal: AbortSignal) {
  if (url.origin !== "https://job.ertelecom.ru" || url.username || url.password)
    return null;
  const id = /^\/vacancies\/vacancy(\d{1,15})\/?$/.exec(url.pathname)?.[1];
  if (!id) return null;
  const raw = await fetchManualJobPage(
    `https://job.ertelecom.ru/api/vacancy/${id}/`,
    signal,
    "json",
  );
  const invalid = () =>
    unprocessableEntity(
      "ЭР-Телеком не вернул описание вакансии. Проверьте ссылку или вставьте текст вручную.",
    );
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw invalid();
  }
  const parsed = vacancy.safeParse(data);
  if (!parsed.success || String(parsed.data.id) !== id) throw invalid();
  const item = parsed.data;
  const fragment = JSDOM.fragment(item.content);
  const root = fragment.ownerDocument.createElement("div");
  root.append(fragment);
  const body = readableText(root);
  if (body.length < 60 || body.startsWith("Данные не были загружены"))
    throw invalid();
  const lines = [
    ["Регион", item.city],
    ["Занятость", item.employment],
    ["Опыт", item.experience],
  ] as const;
  const details = lines.flatMap(([label, values]) =>
    values?.length ? [`${label}: ${values.map((v) => v.name).join(", ")}`] : [],
  );
  return {
    title: item.name,
    company: item.company.name,
    description: [...details, body].join("\n"),
    active: false,
  };
}
