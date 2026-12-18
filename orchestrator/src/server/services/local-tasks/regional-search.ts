import {
  countries,
  type Opportunity,
  regions,
  type SearchSettings,
} from "@shared/discovery";
import { z } from "zod";
import { publicText } from "./public-sources";
import { parseFeed } from "./vacancy-search";

export const searchSettingsSchema = z
  .object({
    regions: z.array(z.enum(regions)).min(1).max(regions.length),
    countries: z
      .array(z.string().refine((c) => Object.hasOwn(countries, c)))
      .max(Object.keys(countries).length),
    habr: z.boolean(),
    includeLeads: z.boolean(),
    keywords: z.string().max(120).trim(),
  })
  .strict()
  .refine(
    (s) =>
      new Set(s.regions).size === s.regions.length &&
      new Set(s.countries).size === s.countries.length &&
      (!s.regions.includes("cis") || s.countries.length > 0),
  );

export function matchesSettings(hit: Opportunity, s: SearchSettings) {
  if (
    !s.includeLeads &&
    /(?:\b(?:team\s*lead|lead|head of)\b|тим[ -]?лид|тех[ -]?лид|руководител|лидер команды)/i.test(
      hit.title,
    )
  )
    return false;
  const terms = s.keywords
    .split(",")
    .map((x) => x.toLowerCase().trim())
    .filter(Boolean);
  const text = [hit.title, hit.company, hit.description]
    .join(" ")
    .toLowerCase();
  return !terms.length || terms.some((t) => text.includes(t));
}
export function localFeeds(s: SearchSettings, signal: AbortSignal) {
  const feeds: { name: string; get: () => Promise<Opportunity[]> }[] = [];
  function add(region: "ru" | "cis", source: "hh" | "habr") {
    const habr = source === "habr";
    const q = new URLSearchParams({
      text: "Android OR KMP OR Андроид",
      search_field: "name",
      limit: "80",
    });
    for (const code of region === "ru" ? ["113"] : s.countries)
      q.append("area", code);
    const url = habr
      ? "https://career.habr.com/vacancies/rss?q=Android"
      : "https://hh.ru/search/vacancy/rss?" + q;
    const label = habr ? "Хабр Карьера" : "hh.ru";
    feeds.push({
      name: label + " · " + (region === "ru" ? "РФ" : "СНГ"),
      get: async () => {
        const raw = await publicText(
          url,
          AbortSignal.any([signal, AbortSignal.timeout(16000)]),
        );
        return parseFeed(source, raw)
          .filter((h) => !habr || /\(Россия\)/i.test(h.description))
          .map((h) => ({
            ...h,
            source: label,
            region,
            feedImport: true,
            category: "review" as const,
            reason: "Полное описание и статус проверяются при добавлении.",
          }));
      },
    });
  }
  if (s.regions.includes("ru")) {
    add("ru", "hh");
    if (s.habr) add("ru", "habr");
  }
  if (s.regions.includes("cis")) add("cis", "hh");
  return feeds;
}
