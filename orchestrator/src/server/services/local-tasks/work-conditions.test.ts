import { describe, expect, it } from "vitest";
import { classifyWork } from "./work-conditions";

describe("classifyWork", () => {
  const classify = (description: string, extra = {}) =>
    classifyWork({
      title: "Android Engineer",
      location: "",
      description,
      ...extra,
    }).category;

  it("accepts explicit worldwide and respects restrictions", () => {
    expect(classify("", { worldwide: true })).toBe("worldwide");
    expect(classify("Remote US", { worldwide: true })).toBe("review");
    expect(classify("Remote Europe", { worldwide: true })).toBe("review");
    expect(classify("Must have right to work in UK", { worldwide: true })).toBe(
      "review",
    );
  });
  it("recognizes contract formats without benefits false positives", () => {
    for (const text of [
      "B2B",
      "Freelance",
      "Independent contractor",
      "Contract role",
    ])
      expect(classify(text)).toBe("contract");
    expect(classify("Competitive benefits and permanent employment")).toBe(
      "review",
    );
  });
  it("requires affirmative visa support", () => {
    expect(classify("Visa sponsorship available")).toBe("visa");
    expect(classify("We offer visa sponsorship")).toBe("visa");
    expect(classify("We do not offer visa sponsorship")).toBe("review");
    expect(classify("Visa sponsorship is unavailable")).toBe("review");
    expect(classify("Must have US work authorization")).toBe("review");
  });
});
