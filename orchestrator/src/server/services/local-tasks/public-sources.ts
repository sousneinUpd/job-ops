import type {
  SearchInput,
  SourceId,
  VacancyHit,
  VacancySearch,
} from "@shared/vacancy-search";
import { parseBoard, parseFeed, selectHits } from "./vacancy-search";

type Target = { source: SourceId; name: string; url: string; slug: string };
function targets(input: SearchInput) {
  const list: Target[] = [];
  const q = encodeURIComponent(input.query);
  for (const source of input.sources) {
    if (source === "hh")
      list.push({
        source,
        name: "hh.ru",
        slug: "",
        url:
          "https://hh.ru/search/vacancy/rss?text=" +
          q +
          "&search_field=name&area=113&limit=80",
      });
    else if (source === "habr")
      list.push({
        source,
        name: "Хабр Карьера",
        slug: "",
        url: "https://career.habr.com/vacancies/rss?q=" + q,
      });
    else
      for (const slug of new Set(input[source])) {
        const ashby = source === "ashby";
        list.push({
          source,
          slug,
          name: (ashby ? "Ashby · " : "Greenhouse · ") + slug,
          url: ashby
            ? "https://api.ashbyhq.com/posting-api/job-board/" + slug
            : "https://boards-api.greenhouse.io/v1/boards/" +
              slug +
              "/jobs?content=true",
        });
      }
  }
  return list;
}
export async function publicText(url: string, signal: AbortSignal, maxMB = 8) {
  const response = await fetch(url, {
    redirect: "error",
    credentials: "omit",
    signal,
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Error("HTTP " + response.status);
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let bytes = 0,
    body = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > maxMB * 1024 * 1024) {
      await reader.cancel();
      throw Error("oversize");
    }
    body += decoder.decode(value, { stream: true });
  }
  body += decoder.decode();
  return body;
}
async function download(target: Target, signal: AbortSignal) {
  const body = await publicText(
    target.url,
    AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  );
  const { source, slug } = target;
  return source === "hh" || source === "habr"
    ? parseFeed(source, body)
    : parseBoard(source, slug, JSON.parse(body));
}

export async function searchVacancies(
  input: SearchInput,
  existing: { jobUrl: string; employer: string }[],
  signal: AbortSignal,
): Promise<VacancySearch> {
  const pending = targets(input);
  const hits: VacancyHit[] = [];
  const reports: VacancySearch["reports"] = [];
  async function worker() {
    while (pending.length) {
      const target = pending.shift();
      if (!target) return;
      try {
        signal.throwIfAborted();
        const selected = selectHits(
          await download(target, signal),
          existing,
          input.query,
        );
        hits.push(...selected);
        reports.push({ name: target.name, count: selected.length });
      } catch (e) {
        const m = e instanceof Error ? e.message : "";
        const error = /^HTTP [45]\d\d$/.test(m)
          ? m
          : m === "oversize"
            ? "Ответ больше 8 МБ"
            : signal.aborted
              ? "Истекло время ожидания"
              : "Источник недоступен или формат изменился";
        reports.push({ name: target.name, count: 0, error });
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return {
    hits: selectHits(hits, existing, input.query).slice(0, 150),
    reports: reports.sort((a, b) => a.name.localeCompare(b.name)),
  };
}
