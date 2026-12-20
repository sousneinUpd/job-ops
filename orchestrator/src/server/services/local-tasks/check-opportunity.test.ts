import type { Opportunity } from "@shared/discovery";
import { expect, it, vi } from "vitest";
import { fetchManualJobPage } from "../manualJobPage";
import { checkOpportunity } from "./check-opportunity";

vi.mock("../manualJobPage", () => ({ fetchManualJobPage: vi.fn() }));
const hit: Opportunity = {
  title: "Senior Android",
  url: "https://hh.ru/vacancy/123",
  company: "Example",
  source: "hh.ru",
  region: "ru",
  description: "",
  location: "Москва",
  reason: "",
  duplicate: false,
  category: "review",
};
it.each([
  ["<h1>Senior Android</h1><button>Откликнуться</button>", "open"],
  ["<h1>Senior Android</h1>Вакансия в архиве", "closed"],
  ["<h1>New positions</h1><button>Apply</button>", "unknown"],
  [
    "<h1>Senior Android</h1>Вакансия закрыта<button>Откликнуться</button>",
    "unknown",
  ],
  ["<h1>Senior Android</h1>", "unknown"],
])("checks public evidence: %s", async (html, state) => {
  vi.mocked(fetchManualJobPage).mockResolvedValueOnce(html);
  expect(await checkOpportunity(hit)).toMatchObject({
    state,
    checked: expect.any(String),
    reason: expect.any(String),
  });
});
it("does not mistake network failures for closure", async () => {
  vi.mocked(fetchManualJobPage).mockRejectedValueOnce(new Error("timeout"));
  expect((await checkOpportunity(hit)).state).toBe("unknown");
});
it("skips restricted links", async () => {
  vi.mocked(fetchManualJobPage).mockClear();
  expect(
    (
      await checkOpportunity({
        ...hit,
        url: "https://www.linkedin.com/jobs/view/42",
      })
    ).state,
  ).toBe("unknown");
  expect(fetchManualJobPage).not.toHaveBeenCalled();
});

it("ignores region restrictions from other jobs below the description", async () => {
  vi.mocked(fetchManualJobPage).mockResolvedValueOnce(
    '<main><h1>Senior Android</h1><div data-qa="vacancy-description">Москва</div><button>Откликнуться</button><section>Other roles: US only</section></main>',
  );
  expect(await checkOpportunity(hit)).toMatchObject({
    state: "open",
    region: "domestic",
  });
});
