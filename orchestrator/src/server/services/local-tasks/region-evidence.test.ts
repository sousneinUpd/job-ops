import type { Opportunity } from "@shared/discovery";
import { describe, expect, it } from "vitest";
import { regionEvidence } from "./region-evidence";

const hit: Opportunity = {
  title: "Developer",
  location: "Remote",
  source: "fixture",
  company: "Demo",
  url: "https://example.org/job",
  description: "",
  category: "review",
  reason: "",
  duplicate: false,
};

describe("regionEvidence", () => {
  it.each([
    ["Remote worldwide except Russia", "restricted"],
    ["Candidates must reside in the EU", "restricted"],
    ["Работа из любой страны, кроме РФ", "restricted"],
    ["Must be based in Europe", "review"],
    ["No visa sponsorship", "review"],
    ["Remote worldwide, US only", "review"],
    ["Work remotely from anywhere in Canada", "review"],
    ["Remote worldwide", "worldwide"],
    ["Our customers are worldwide", "review"],
    ["", "review"],
  ])("checks fresh evidence %s", (text, expected) => {
    expect(regionEvidence(hit, text).region).toBe(expected);
  });
  it("retains stored restrictions and checks changes to global listings", () => {
    expect(
      regionEvidence(
        { ...hit, description: "Не нанимаем из России" },
        "Remote worldwide",
      ).region,
    ).toBe("restricted");
    expect(
      regionEvidence({ ...hit, category: "worldwide" }, "Remote EU only")
        .region,
    ).toBe("review");
    expect(regionEvidence({ ...hit, location: "Worldwide" }, "").region).toBe(
      "worldwide",
    );
    expect(
      regionEvidence({ ...hit, location: "Canada" }, "Remote worldwide").region,
    ).toBe("review");
  });
  it("checks local listings and contract metadata", () => {
    expect(
      regionEvidence({ ...hit, region: "ru", location: "Москва" }, "").region,
    ).toBe("domestic");
    expect(
      regionEvidence({ ...hit, region: "ru" }, "Must live outside Russia")
        .region,
    ).toBe("restricted");
    expect(
      regionEvidence({ ...hit, category: "contract" }, "Remote worldwide")
        .region,
    ).toBe("review");
  });
});
