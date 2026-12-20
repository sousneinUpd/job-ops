import { JSDOM } from "jsdom";
import { parseRssItems } from "../../../../../extractors/headhunter/src/manifest";
import { explicitContacts } from "../local-research";
import { fetchManualJobPage } from "../manualJobPage";
import { readableText } from "../vacancy-text";

export type Topic = "hr" | "salary";
export class WebIssue extends Error {}
const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();
function mentions(text: string, company: string) {
  const key = clean(company);
  return !!key && (" " + clean(text) + " ").includes(" " + key + " ");
}
type Candidate = { field: string; value: string; url: string; context: string };
export function evidence(
  company: string,
  topic: Topic,
  url: string,
  raw: string,
) {
  const doc = JSDOM.fragment(raw);
  for (const a of doc.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href") || "";
    if (/^(?:mailto:|https:\/\/t\.me\/)/i.test(href))
      a.append(" " + href.replace(/^mailto:/i, "").split("?")[0] + " ");
  }
  for (const node of doc.querySelectorAll(
    "nav,aside,footer,script,style,form,[data-qa*='recommend']",
  ))
    node.remove();
  const root = doc.ownerDocument.createElement("div");
  root.append(doc);
  const title =
    root.querySelector("h1")?.textContent ||
    root.querySelector("title")?.textContent ||
    "";
  const text = readableText(root.querySelector("main,article") || root).slice(
    0,
    40000,
  );
  const lines = text
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const result: Candidate[] = [];
  for (const [i, line] of lines.entries()) {
    if (result.length >= 4) break;
    const nearby = lines.slice(Math.max(0, i - 3), i + 2).join("\n");
    const context = (title.slice(0, 120) + "\n" + nearby.slice(-550)).trim();
    if (!mentions(context, company)) continue;
    if (topic === "hr") {
      if (!/@|t\.me\//i.test(line)) continue;
      const found = explicitContacts(
        (lines[i - 1] || "").slice(-60) + "\n" + line,
        url,
      );
      for (const field of ["telegram", "email"] as const) {
        const value = found[field];
        if (
          value &&
          line.toLowerCase().includes(value.replace(/^@/, "").toLowerCase())
        )
          result.push({ field, value, url, context });
      }
    } else {
      if (
        !/android|андроид/i.test(context) ||
        /бонус|преми|bonus|оценка рынка/i.test(line)
      )
        continue;
      const pay = line
        .match(
          /(?:(?:от|до|from|up to)\s*)?(?:[€$£₽]\s*\d[\d ,.]*(?:\s*[-–—]\s*[€$£₽]?\d[\d ,.]*)?|\d[\d ,.]*(?:\s*(?:[-–—]|до|to)\s*\d[\d ,.]*)?\s*(?:тыс\.?|k)?\s*(?:₽|руб\.?|RUB\b|USD\b|EUR\b|€|\$|₸|KZT\b))(?:\s*(?:gross|net|на руки|до вычета налогов))?/i,
        )?.[0]
        ?.trim();
      if (!pay || pay.length > 110 || !/\d{2}/.test(pay)) continue;
      const mid = /\b(?:middle|mid)\b|мидд?л/i.test(context),
        sen = /\b(?:senior|sr)\b|с[еи]ньор/i.test(context);
      if (mid !== sen)
        result.push({
          field: mid ? "middle" : "senior",
          value: pay,
          url,
          context,
        });
    }
  }
  return result;
}

function allowedLink(link: string) {
  if (!link || link.length > 1500 || !URL.canParse(link)) return false;
  const u = new URL(link);
  return (
    u.protocol === "https:" &&
    !u.port &&
    !u.username &&
    !u.password &&
    !/(^|\.)(linkedin\.com|indeed\..+|t\.me|bing\.com)$/i.test(u.hostname)
  );
}

export async function searchEvidence(
  company: string,
  topic: Topic,
  signal: AbortSignal,
  read = fetchManualJobPage,
  original = "",
) {
  if (
    !clean(company) ||
    company.length > 120 ||
    /@|https?:|[\r\n]/i.test(company)
  )
    throw new WebIssue("Проверьте название компании.");
  const query = encodeURIComponent(
    '"' +
      company +
      '" ' +
      (topic === "hr"
        ? "карьера вакансии HR email резюме"
        : "Android developer Senior Middle зарплата"),
  );
  const role = encodeURIComponent(company + " Android");
  const feeds = [
    "https://www.bing.com/search?format=rss&q=" + query,
    "https://career.habr.com/vacancies/rss?q=" + role,
    "https://hh.ru/search/vacancy/rss?text=" + role + "&limit=20",
  ];
  const batches = await Promise.allSettled(
    feeds.map(async (url) => {
      const items = parseRssItems(await read(url, signal, "contacts"));
      return items
        .filter((row) =>
          mentions([row.title, row.author, row.description].join(" "), company),
        )
        .map((row) => row.link)
        .filter(allowedLink)
        .slice(0, 3);
    }),
  );
  if (!original && batches.every((b) => b.status === "rejected"))
    throw new WebIssue(
      "Источники поиска недоступны. Проверьте сеть и повторите.",
    );
  const sets = batches.map((b) => (b.status === "fulfilled" ? b.value : []));
  const links = [
    ...new Set([
      original,
      ...[0, 1, 2].flatMap((i) => sets.map((s) => s[i]).filter(Boolean)),
    ]),
  ]
    .filter(allowedLink)
    .slice(0, 6);
  const pages = await Promise.allSettled(
    links.map(async (url) =>
      evidence(company, topic, url, await read(url, signal, "contacts")),
    ),
  );
  if (pages.length && pages.every((p) => p.status === "rejected"))
    throw new WebIssue(
      "Не удалось прочитать найденные страницы. Повторите поиск позже.",
    );
  if (
    batches.every((b) => b.status === "rejected") &&
    !pages.some((p) => p.status === "fulfilled" && p.value.length)
  )
    throw new WebIssue("Поисковые источники недоступны. Повторите позже.");
  return pages
    .flatMap((p) => (p.status === "fulfilled" ? p.value : []))
    .slice(0, 8);
}

export function selectedFacts(rows: Candidate[], indices: unknown) {
  const result: Record<string, string> = {};
  if (!Array.isArray(indices)) return result;
  for (const i of indices) {
    if (!Number.isInteger(i) || !rows[i]) continue;
    const { field, value, url } = rows[i];
    if (!result[field]) {
      result[field] = value;
      result[field + "Url"] = url;
    }
  }
  return result;
}
