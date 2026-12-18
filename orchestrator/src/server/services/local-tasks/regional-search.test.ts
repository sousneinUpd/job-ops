import { defaultSearch } from "@shared/discovery";
import Database from "better-sqlite3";
import { afterEach, expect, it, vi } from "vitest";
import { discover } from "./discovery";
import { createLocalAgents } from "./runtime";

afterEach(() => vi.unstubAllGlobals());
const item = (title: string, id: number) =>
  `<item><title>${title}</title><link>https://hh.ru/vacancy/${id}</link><description><![CDATA[<p>Вакансия компании: Demo</p><p>Регион: Алматы</p>]]></description></item>`;
const feed =
  "<rss><channel>" +
  item("Android Developer", 1) +
  item("Android Team Lead", 2) +
  item("Стажёр Android", 3) +
  item("Unity Developer Android", 4) +
  item("Senior KMP", 5) +
  item("Android Developer", 1) +
  "</channel></rss>";
it("uses selected CIS areas only and keeps RSS import metadata", async () => {
  const fetcher = vi.fn(async (url: string) => {
    expect(new URL(url).searchParams.getAll("area")).toEqual(["40", "16"]);
    return new Response(feed);
  });
  vi.stubGlobal("fetch", fetcher);
  const result = await discover(new AbortController().signal, {
    ...defaultSearch,
    regions: ["cis"],
    countries: ["40", "16"],
    includeLeads: false,
    keywords: "developer,ios",
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(result.hits).toHaveLength(1);
  expect(result.hits[0]).toMatchObject({
    feedImport: true,
    company: "Demo",
    location: "Алматы",
    region: "cis",
    title: "Android Developer",
  });
});
it("keeps the Russian feed on partial failure and avoids international sources", async () => {
  const fetcher = vi.fn(
    async (url: string) =>
      new Response(url.includes("habr") ? "blocked" : feed, {
        status: url.includes("habr") ? 403 : 200,
      }),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await discover(new AbortController().signal, {
    ...defaultSearch,
    regions: ["ru"],
    countries: [],
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(new URL(fetcher.mock.calls[0][0]).searchParams.getAll("area")).toEqual(
    ["113"],
  );
  expect(result.hits.map((h) => h.title)).toEqual([
    "Android Developer",
    "Android Team Lead",
    "Senior KMP",
  ]);
  expect(result.reports.filter((r) => r.error)).toHaveLength(1);
});
it("reuses the selected region for daily runs without leaking settings across accounts", async () => {
  const db = new Database(":memory:");
  const owner = { tenant: "local", user: "alice", profile: "default" };
  const lookup = vi.fn().mockResolvedValue({
    hits: [],
    reports: [{ name: "hh", count: 0 }],
    updatedAt: 123,
  });
  let now = new Date(2026, 1, 1, 9).getTime();
  const settings = { ...defaultSearch, regions: ["ru" as const], habr: false };
  try {
    const rt = createLocalAgents(db, () => now, lookup);
    rt.searchSettings(owner, settings);
    rt.control(owner, {
      action: "schedule",
      schedule: { enabled: true, hour: 10, tasks: ["discovery"] },
    });
    now += 3600000;
    const again = createLocalAgents(db, () => now, lookup);
    expect(again.searchSettings({ ...owner, user: "bob" })).toEqual(
      defaultSearch,
    );
    expect(again.searchSettings({ ...owner, tenant: "other" })).toEqual(
      defaultSearch,
    );
    again.tick();
    await vi.waitFor(() =>
      expect(lookup).toHaveBeenCalledWith(expect.anything(), settings),
    );
  } finally {
    db.close();
  }
});

it("only labels Russian Habr listings as RF", async () => {
  const xml =
    "<rss><channel>" +
    ["Россия", "Казахстан"]
      .map(
        (country, n) =>
          `<item><title>Android Developer</title><link>https://career.habr.com/vacancies/${n}</link><description>Город (${country}). Kotlin</description></item>`,
      )
      .join("") +
    "</channel></rss>";
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (url: string) =>
        new Response(url.includes("habr") ? xml : "<rss><channel/></rss>"),
    ),
  );
  const result = await discover(new AbortController().signal, {
    ...defaultSearch,
    regions: ["ru"],
    keywords: "Kotlin",
  });
  expect(result.hits).toHaveLength(1);
  expect(result.hits[0]).toMatchObject({
    region: "ru",
    feedImport: true,
    url: "https://career.habr.com/vacancies/0",
  });
});
