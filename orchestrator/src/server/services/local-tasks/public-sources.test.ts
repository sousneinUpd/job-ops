import { jobKey } from "@shared/android-profile";
import { afterEach, expect, it, vi } from "vitest";
import { searchVacancies } from "./public-sources";

afterEach(() => {
  vi.unstubAllGlobals();
});
it("retains other boards when a provider rate limits and uses fixed hosts without cookies", async () => {
  const fetcher = vi.fn(async (url: string) =>
    url.startsWith("https://hh.ru/")
      ? new Response("private response", { status: 429 })
      : Response.json({
          jobs: [
            {
              title: "Android Engineer",
              jobUrl: "https://jobs.ashbyhq.com/demo/123",
              isListed: true,
              descriptionPlain: "Android",
            },
          ],
        }),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await searchVacancies(
    {
      sources: ["hh", "ashby"],
      ashby: ["demo"],
      greenhouse: [],
      query: "Android",
    },
    [],
    new AbortController().signal,
  );
  expect(result.hits).toHaveLength(1);
  expect(result.reports).toContainEqual({
    name: "hh.ru",
    count: 0,
    error: "HTTP 429",
  });
  expect(JSON.stringify(result)).not.toContain("private response");
  expect(fetcher).toHaveBeenCalledWith(
    "https://api.ashbyhq.com/posting-api/job-board/demo",
    expect.objectContaining({ credentials: "omit", redirect: "error" }),
  );
});
it("recognizes regional and tracked LinkedIn job links without loading them", () => {
  expect(
    jobKey("https://de.linkedin.com/jobs/view/android-at-demo-456?trk=x"),
  ).toBe("https://www.linkedin.com/jobs/view/456");
});
