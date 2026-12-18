import { androidProfile, jobKey } from "@shared/android-profile";
import type { DiscoveryState, Opportunity } from "@shared/discovery";
import { defaultSearch, type SearchSettings } from "@shared/discovery";
import { convert } from "html-to-text";
import { autoBoards } from "./employer-index";
import { publicText, searchVacancies } from "./public-sources";
import { localFeeds, matchesSettings } from "./regional-search";
import { engineeringRole } from "./vacancy-search";
import { classifyWork } from "./work-conditions";

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const array = (v: unknown) =>
  Array.isArray(v) ? v.map(str).filter(Boolean) : [];
const feeds = [
  [
    "Himalayas",
    "https://himalayas.app/jobs/api/search?q=android&worldwide=true",
  ],
  [
    "Himalayas",
    "https://himalayas.app/jobs/api/search?q=kotlin&worldwide=true",
  ],
  [
    "Himalayas",
    "https://himalayas.app/jobs/api/search?q=android&employment_type=Contractor",
  ],
  ["Jobicy", "https://jobicy.com/api/jobs?count=100&tag=android"],
  ["Remote OK", "https://remoteok.com/api?tag=android"],
] as const;
const host = {
  Himalayas: "himalayas.app",
  Jobicy: "jobicy.com",
  "Remote OK": "remoteok.com",
};
export function parseRemote(
  name: keyof typeof host,
  payload: unknown,
): Opportunity[] {
  const rows = Array.isArray(payload)
    ? payload
    : (payload as { jobs?: unknown })?.jobs;
  if (!Array.isArray(rows)) throw Error("format");
  return rows.slice(0, 100).flatMap((job: Row) => {
    if (!job) return [];
    const url = str(job.applicationLink || job.url),
      title = str(job.title || job.jobTitle || job.position);
    if (!title || !url || url.length > 2000 || !engineeringRole(title))
      return [];
    try {
      const u = new URL(url);
      if (u.origin !== "https://" + host[name] || u.username || u.password)
        return [];
    } catch {
      return [];
    }
    const expiry =
      typeof job.expiryDate === "number"
        ? job.expiryDate * 1000
        : Date.parse(str(job.expiryDate));
    if (expiry <= Date.now()) return [];
    const countries = array(job.locationRestrictions);
    const location = (
      countries.join(", ") || str(job.jobGeo || job.location)
    ).slice(0, 240);
    const description = convert(str(job.description || job.jobDescription), {
      wordwrap: false,
      selectors: [{ selector: "img", format: "skip" }],
    }).slice(0, 40000);
    const employment = str(job.employmentType) || array(job.jobType).join(" ");
    const worldwide =
      (name === "Himalayas" &&
        Array.isArray(job.locationRestrictions) &&
        !countries.length &&
        !array(job.timezoneRestrictions).length) ||
      /^(worldwide|anywhere|global)$/i.test(location);
    const work = classifyWork({
      title,
      description,
      location,
      employment,
      worldwide,
    });
    if (
      work.category === "worldwide" &&
      !worldwide &&
      location &&
      !/^remote$/i.test(location)
    ) {
      work.category = "review";
      work.reason = "Указан регион. Уточните доступность из РФ.";
    }
    if (work.category === "contract" && location && !worldwide) {
      work.reason =
        "Контракт · " +
        location.slice(0, 55) +
        ". Возможность работы из РФ не подтверждена.";
    }
    return [
      {
        source: name,
        url,
        title: title.slice(0, 500),
        company: str(job.companyName || job.company).slice(0, 250),
        location,
        description,
        ...work,
        duplicate: false,
      },
    ];
  });
}

export function relevant(h: Opportunity) {
  return (
    !/no immediate project|talent pool|future opportunities only/i.test(
      h.description,
    ) &&
    engineeringRole(h.title) &&
    !/\b(?:bsp|firmware|embedded|kernel|automotive|unity|graduate|internship)\b/i.test(
      h.title,
    ) &&
    androidProfile({ title: h.title, jobDescription: h.description })
  );
}
export async function discover(
  signal: AbortSignal,
  settings: SearchSettings = defaultSearch,
): Promise<DiscoveryState> {
  const reports: DiscoveryState["reports"] = [],
    found = new Map<string, Opportunity>();
  async function collect(name: string, get: () => Promise<Opportunity[]>) {
    try {
      const rows = await get();
      let count = 0;
      for (const hit of rows) {
        const key = jobKey(hit.url);
        if (
          !found.has(key) &&
          relevant(hit) &&
          matchesSettings(hit, settings)
        ) {
          found.set(key, { ...hit, region: hit.region ?? "world" });
          count++;
        }
      }
      reports.push({ name, count });
    } catch {
      reports.push({
        name,
        count: 0,
        error: "Нет доступа или источник не ответил",
      });
    }
  }
  async function boards() {
    const { ashby, greenhouse, issues } = await autoBoards(signal);
    if (issues)
      reports.push({ name: "Каталоги компаний", count: 0, error: issues });
    const res = await searchVacancies(
      { sources: ["ashby", "greenhouse"], ashby, greenhouse, query: "" },
      [],
      signal,
    );
    for (const provider of ["ashby", "greenhouse"] as const) {
      const name = provider === "ashby" ? "Ashby" : "Greenhouse";
      const group = res.reports.filter((r) => r.name.startsWith(name));
      const ok = group.filter((r) => !r.error).length;
      const label = name + " · доски " + ok + "/" + group.length;
      if (!ok) {
        reports.push({ name: label, count: 0, error: "Доски недоступны" });
        continue;
      }
      await collect(label, async () =>
        res.hits
          .filter((h) => h.source === provider)
          .map((h) => ({ ...h, source: name, ...classifyWork(h) })),
      );
    }
  }
  const tasks = localFeeds(settings, signal).map((feed) =>
    collect(feed.name, feed.get),
  );
  if (settings.regions.includes("world"))
    tasks.push(
      ...[...new Set(feeds.map(([n]) => n))].map((name) =>
        collect(name, async () => {
          const jobs: Opportunity[] = [];
          let successful = 0;
          for (const [, url] of feeds.filter(([n]) => n === name)) {
            try {
              const text = await publicText(
                url,
                AbortSignal.any([signal, AbortSignal.timeout(14000)]),
              );
              jobs.push(...parseRemote(name, JSON.parse(text)));
              successful++;
            } catch {
              if (signal.aborted) break;
            }
          }
          if (!successful) throw Error("no feeds");
          return jobs;
        }),
      ),
      boards(),
    );
  await Promise.all(tasks);
  const rank = { ru: 0, cis: 1, world: 2 };
  const hits = [...found.values()]
    .sort(
      (a, b) =>
        rank[a.region ?? "world"] - rank[b.region ?? "world"] ||
        Number(a.category === "review") - Number(b.category === "review") ||
        a.company.localeCompare(b.company),
    )
    .slice(0, 200);
  return {
    updatedAt: Date.now(),
    hits,
    reports: reports.sort((a, b) => a.name.localeCompare(b.name)),
  };
}
