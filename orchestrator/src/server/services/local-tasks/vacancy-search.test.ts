import { describe, expect, it } from "vitest";
import { parseBoard, parseFeed, selectHits } from "./vacancy-search";

const hhFeed = (items: string) =>
  `<?xml version="1.0"?><rss version="2.0"><channel>${items}</channel></rss>`;
const hhItem = (url: string, title = "Senior Android Developer") =>
  `<item><title>${title}</title><link>${url}</link><description><![CDATA[<p>Вакансия компании: Acme</p>]]></description><pubDate>Fri, 18 Dec 2026 08:00:00 GMT</pubDate></item>`;

it("reads hh descriptions and rejects foreign links", () => {
  const hits = parseFeed(
    "hh",
    hhFeed(
      hhItem("https://hh.ru/vacancy/123") +
        hhItem("https://evil.example/vacancy/456"),
    ),
  );
  expect(hits).toHaveLength(1);
  expect(hits[0].company).toBe("Acme");
});

it("reads Habr RSS author and title", () => {
  const hits = parseFeed(
    "habr",
    `<rss version="2.0"><channel><item><title>Требуется «Senior Android Developer» (Москва)</title><link>https://career.habr.com/vacancies/123</link><author>Acme</author></item></channel></rss>`,
  );
  expect(hits).toHaveLength(1);
  expect(hits[0].company).toBe("Acme");
  expect(hits[0].title).toContain("Android");
});

it("rejects HTML and malformed feeds", () => {
  expect(() => parseFeed("hh", "<html><body>Blocked</body></html>")).toThrow();
  expect(() => parseFeed("habr", "<rss><channel><item>")).toThrow();
});

describe("ATS boards", () => {
  it("keeps listed Ashby jobs with safe URLs", () => {
    const job = {
      title: "Senior Android Developer",
      jobUrl: "https://jobs.ashbyhq.com/acme/123",
      descriptionPlain: "Android role",
      isListed: true,
    };
    const hits = parseBoard("ashby", "acme", {
      jobs: [
        job,
        { ...job, isListed: false },
        { ...job, jobUrl: "javascript:alert(1)" },
      ],
    });
    expect(hits).toHaveLength(1);
    expect(hits[0].description).toContain("Android role");
  });
  it("reads Greenhouse content and location", () => {
    const hits = parseBoard("greenhouse", "acme", {
      jobs: [
        {
          title: "Android Engineer",
          absolute_url: "https://boards.greenhouse.io/acme/jobs/123",
          content: "<p>Android role</p>",
          company_name: "Acme",
          location: { name: "Remote" },
        },
      ],
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ company: "Acme", location: "Remote" });
    expect(hits[0].description).toContain("Android role");
  });
});

it("marks duplicate hh URL variants while retaining separate positions and excluding juniors", () => {
  const hits = parseFeed(
    "hh",
    hhFeed(
      hhItem("https://hh.ru/vacancy/123?from=search") +
        hhItem("https://hh.ru/vacancy/123") +
        hhItem("https://hh.ru/vacancy/456", "Android Team Lead") +
        hhItem("https://hh.ru/vacancy/789", "Junior Android Developer"),
    ),
  );
  const selected = selectHits(
    hits,
    [{ jobUrl: "https://hh.ru/vacancy/123", employer: "Acme" }],
    "Android",
  );
  expect(selected).toHaveLength(2);
  expect(selected.filter((hit) => hit.duplicate)).toHaveLength(1);
  expect(selected.find((hit) => hit.url.includes("456"))).toMatchObject({
    duplicate: false,
    knownCompany: true,
  });
});

it("excludes retail, device servicing and mixed backend positions even with Android in the title", () => {
  const xml = hhFeed(
    [
      "Менеджер продаж в B2B магазин Apple и Android",
      "Установщик автомагнитол на android",
      "Python-разработчик / инженер по автоматизации Android",
      "Senior Java developer (back+Android)",
      "Senior Android Developer",
      "Middle Android",
      "Android Tech Lead",
    ]
      .map((t, i) => hhItem("https://hh.ru/vacancy/" + i, t))
      .join(""),
  );
  expect(
    selectHits(parseFeed("hh", xml), [], "Android").map((h) => h.title),
  ).toEqual([
    "Senior Android Developer",
    "Middle Android",
    "Android Tech Lead",
  ]);
});
