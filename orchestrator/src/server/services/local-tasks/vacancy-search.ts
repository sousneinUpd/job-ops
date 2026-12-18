import { androidProfile, jobKey } from "@shared/android-profile";
import { employerKey } from "@shared/availability";
import type { SourceId, VacancyHit } from "@shared/vacancy-search";
import { convert } from "html-to-text";
import {
  parseHeadHunterFeed,
  parseRssItems,
} from "../../../../../extractors/headhunter/src/manifest";

const string = (v: unknown) => (typeof v === "string" ? v.trim() : "");
function hit(
  source: SourceId,
  title: string,
  company: string,
  url: string,
): VacancyHit {
  return {
    source,
    title: title.slice(0, 500),
    company: company.slice(0, 250),
    url: jobKey(url),
    posted: "",
    salary: "",
    location: "",
    description: "",
    duplicate: false,
    knownCompany: false,
  };
}
export function parseFeed(source: "hh" | "habr", xml: string): VacancyHit[] {
  if (source === "hh")
    return parseHeadHunterFeed(xml).map((j) => ({
      ...hit(
        source,
        j.title,
        j.employer === "Компания не указана" ? "" : j.employer,
        j.jobUrl,
      ),
      salary: /не указан/i.test(j.salary || "") ? "" : j.salary || "",
      posted: j.datePosted || "",
      location: j.location || "",
    }));
  return parseRssItems(xml).flatMap((item) => {
    const link = string(item.link),
      title = string(item.title);
    if (
      !/^https:\/\/career\.habr\.com\/vacancies\/\d+\/?(?:[?#].*)?$/.test(
        link,
      ) ||
      !title
    )
      return [];
    const match = title.match(/^Требуется\s+«(.+)»(?:\s*\((.*)\))?$/i);
    const posted = Date.parse(item.pubDate);
    return [
      {
        ...hit(source, match?.[1] || title, string(item.author), link),
        description: string(item.description).slice(0, 2000),
        posted: Number.isFinite(posted)
          ? new Date(posted).toISOString().slice(0, 10)
          : "",
        location: match?.[2] || "",
      },
    ];
  });
}
function boardUrl(raw: string, source: SourceId) {
  try {
    const u = new URL(raw);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.port ||
      raw.length > 2000
    )
      return "";
    if (source === "ashby" && u.hostname !== "jobs.ashbyhq.com") return "";
    if (
      source === "greenhouse" &&
      !/^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/.test(u.hostname)
    )
      return "";
    return u.href;
  } catch {
    return "";
  }
}
export function parseBoard(
  source: "ashby" | "greenhouse",
  slug: string,
  payload: unknown,
): VacancyHit[] {
  if (
    !payload ||
    typeof payload !== "object" ||
    !("jobs" in payload) ||
    !Array.isArray(payload.jobs)
  )
    throw Error("Invalid board");
  const ashby = source === "ashby";
  return payload.jobs.flatMap((row) => {
    if (
      !row ||
      typeof row !== "object" ||
      !string(row.title) ||
      row.isListed === false ||
      Date.parse(row.application_deadline) <= Date.now()
    )
      return [];
    let url = boardUrl(string(ashby ? row.jobUrl : row.absolute_url), source);
    if (
      !url &&
      !ashby &&
      /^https:\/\//.test(string(row.absolute_url)) &&
      Number.isSafeInteger(row.id) &&
      /^[a-z0-9_-]+$/i.test(slug)
    )
      url = "https://job-boards.greenhouse.io/" + slug + "/jobs/" + row.id;
    if (!url) return [];
    const company =
      string(row.company_name) ||
      (ashby ? new URL(url).pathname.split("/")[1] : "") ||
      slug;
    const html = string(row.content);
    const description = ashby
      ? string(row.descriptionPlain)
      : convert(
          html.includes("&lt;") ? convert(html, { wordwrap: false }) : html,
          { wordwrap: false, selectors: [{ selector: "img", format: "skip" }] },
        );
    return [
      {
        ...hit(source, string(row.title), company, url),
        location: string(ashby ? row.location : row.location?.name),
        posted: string(ashby ? row.publishedAt : row.first_published).slice(
          0,
          10,
        ),
        description: description.slice(0, 40000),
      },
    ];
  });
}
export function engineeringRole(title: string) {
  const role = title.toLowerCase();
  if (
    /back\s*\+|продаж|менеджер|установщик|ремонт|консультант|техподдерж|поддержк[аи]|автоматизаци[ия]|автотест|магнитол|закупк|инструктор|\b(?:sales|support|recruiter|marketing|manager|automation|technician|python|testing|manual|tester|test|intern|junior|ios only)\b/.test(
      role,
    )
  )
    return false;
  return (
    /разработ|программист|инженер|тимлид|техлид|лидер|архитектор|developer|engineer|\b(?:dev|lead|architect|kmp|senior|middle|staff|principal|sr|mid)\b/.test(
      role,
    ) || /^(?:android|андроид)(?:[ /+-]+kotlin)?$/.test(role)
  );
}
export function selectHits(
  hits: VacancyHit[],
  existing: { jobUrl: string; employer: string }[],
  query: string,
) {
  const known = new Set(existing.map((j) => jobKey(j.jobUrl)));
  const companies = new Set(
    existing.map((j) => employerKey(j.employer, j.jobUrl)),
  );
  const seen = new Set<string>();
  const terms = query.trim().toLowerCase().split(/\s+/);
  return hits
    .flatMap((j) => {
      const url = jobKey(j.url);
      if (
        seen.has(url) ||
        !engineeringRole(j.title) ||
        !androidProfile({ title: j.title, jobDescription: j.description })
      )
        return [];
      const content = [j.title, j.company, j.description]
        .join(" ")
        .toLowerCase();
      if (
        !terms.every(
          (t) =>
            content.includes(t) ||
            (t === "android" &&
              /андроид|kmp|kotlin multiplatform/.test(content)),
        )
      )
        return [];
      seen.add(url);
      return [
        {
          ...j,
          url,
          duplicate: known.has(url),
          knownCompany: companies.has(employerKey(j.company, url)),
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(a.duplicate) - Number(b.duplicate) ||
        b.posted.localeCompare(a.posted),
    );
}
