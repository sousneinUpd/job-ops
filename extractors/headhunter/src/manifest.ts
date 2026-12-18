import type { ExtractorManifest } from "@shared/types/extractors";
import type { CreateJobInput } from "@shared/types/jobs";
import { htmlToText } from "html-to-text";
import { SaxesParser } from "saxes";

const defaultTerms = ["Android Kotlin", "Kotlin Multiplatform", "KMP"];
const origin = "https://hh.ru";

export function parseHeadHunterFeed(xml: string): CreateJobInput[] {
  return parseRssItems(xml).flatMap((fields) => normalize(fields) ?? []);
}
export function parseRssItems(xml: string) {
  const jobs: Record<string, string>[] = [];
  const parser = new SaxesParser();
  let item: Record<string, string> | undefined;
  const path: string[] = [];
  parser.on("doctype", () => {
    throw new Error("Unexpected DTD in RSS");
  });
  const append = (text: string) => {
    const field = path[3];
    if (item && path.length === 4 && field)
      item[field] = (item[field] ?? "") + text;
  };
  parser.on("text", append);
  parser.on("cdata", append);
  let sawRss = false;
  parser.on("opentag", ({ name }) => {
    if (path.length === 0) sawRss = name === "rss";
    path.push(name);
    if (path.join("/") === "rss/channel/item") item = {};
  });
  parser.on("closetag", () => {
    if (item && path.length === 3) {
      jobs.push(item);
      item = undefined;
    }
    path.pop();
  });
  parser.write(xml).close();
  if (!sawRss) throw new Error("Expected RSS");
  return jobs;
}

function normalize(fields: Record<string, string>): CreateJobInput | undefined {
  const id = fields.link?.match(
    /^https:\/\/(?:[a-z0-9-]+\.)?hh\.ru\/vacancy\/(\d+)(?:[/?#]|$)/i,
  )?.[1];
  const title = fields.title?.trim();
  if (!id || !title) return undefined;
  const description = htmlToText(fields.description ?? "", { wordwrap: false });
  const field = (label: string) =>
    description.match(new RegExp(label + "\\s*:\\s*([^\\r\\n]+)"))?.[1]?.trim();
  const posted = Date.parse(fields.pubDate ?? "");
  return {
    source: "headhunter",
    sourceJobId: id,
    title,
    employer: field("Вакансия компании") ?? "Компания не указана",
    jobUrl: origin + "/vacancy/" + id,
    location: field("Регион"),
    salary: field("Предполагаемый уровень месячного дохода"),
    datePosted: Number.isFinite(posted)
      ? new Date(posted).toISOString().slice(0, 10)
      : undefined,
    jobDescription: description || undefined,
  };
}

export const manifest: ExtractorManifest = {
  id: "headhunter",
  displayName: "hh.ru",
  providesSources: ["headhunter"],
  locationCapabilities: { headhunter: { supportedCountryKeys: ["russia"] } },
  async run(context) {
    const jobs = new Map<string, CreateJobInput>();
    const terms = [
      ...new Set(
        context.searchTerms.map((term) => term.trim()).filter(Boolean),
      ),
    ];
    const queries = terms.length ? terms : defaultTerms;
    let successfulFeeds = 0;
    let error: string | undefined;
    for (const [index, term] of queries.entries()) {
      if (context.shouldCancel?.()) break;
      const params = new URLSearchParams({
        text: term,
        area: "113",
        limit: "80",
      });
      context.onProgress?.({
        phase: "list",
        termsProcessed: index,
        termsTotal: queries.length,
        detail: "hh.ru: " + term,
      });
      try {
        const response = await fetch(origin + "/search/vacancy/rss?" + params, {
          headers: { Accept: "application/rss+xml, application/xml" },
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) {
          error = "hh.ru RSS: HTTP " + response.status;
          if ([401, 403, 429].includes(response.status)) break;
          continue;
        }
        const parsed = parseHeadHunterFeed(await response.text());
        successfulFeeds++;
        for (const job of parsed) jobs.set(job.sourceJobId ?? job.jobUrl, job);
      } catch (failure) {
        error =
          failure instanceof Error && failure.name === "TimeoutError"
            ? "hh.ru RSS: request timed out"
            : "hh.ru RSS: feed request or parsing failed";
      }
    }
    return {
      success: successfulFeeds > 0 || Boolean(context.shouldCancel?.()),
      jobs: [...jobs.values()],
      error,
    };
  },
};
export default manifest;
