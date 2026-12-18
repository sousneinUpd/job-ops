import type { Report } from "@shared/availability";
import { expect, it, vi } from "vitest";
import { companyBucket, groupChecks, scanCompany } from "./company-scan";

const make = (link: string, companyId = "first") => ({
  link,
  companyId,
  category: null,
  confirmed: "",
  title: "Senior Android",
  position: null,
});
const now = new Date().toISOString();
const response = (state: Report["state"]) => ({
  state,
  note: "Android",
  checked: now,
  links: state === "open" ? ["https://example.org/new"] : [],
});
const position = (state: Report["state"]) => ({
  ...response(state === "empty" ? "unknown" : state),
  url: "https://example.org/job",
  state: state === "empty" ? ("closed" as const) : state,
});
const link = (s: string) => s;
const rows = [make("a"), make("a"), make("b"), make("c")];
const card = {
  ...make("a"),
  bucket: "board" as const,
  stage: "applied",
  mode: "",
  historic: false,
  review: false,
  hold: null,
};
it("checks each employer once, ends on first open application", async () => {
  const groups = groupChecks([...rows, make("d", "other")]);
  expect(groups.size).toBe(2);
  const inspect = vi.fn(async () => position("open")),
    catalog = vi.fn(async () => response("unknown"));
  expect(
    (await scanCompany(groups.get("first")!, link, inspect, catalog, true))
      .state,
  ).toBe("open");
  expect(inspect).toHaveBeenCalledTimes(1);
  expect(catalog).not.toHaveBeenCalled();
});
it("stops when another opening is found, keeps closed attempts separate", async () => {
  const inspect = vi.fn(async () => position("empty")),
    catalog = vi.fn(async () => response("open"));
  const report = await scanCompany(rows, link, inspect, catalog, true);
  expect(inspect).toHaveBeenCalledTimes(1);
  expect(catalog).toHaveBeenCalledTimes(1);
  expect(companyBucket({ ...card, confirmed: "closed", report })).toBe(
    "matching",
  );
});
it("requires closed distinct postings and a complete negative company result", async () => {
  const inspect = vi.fn(async () => position("empty")),
    catalog = vi.fn(async () => response("empty"));
  const report = await scanCompany(rows, link, inspect, catalog, true);
  expect(inspect).toHaveBeenCalledTimes(3);
  expect(catalog).toHaveBeenCalledTimes(1);
  expect(companyBucket({ ...card, report })).toBe("empty");
  expect(companyBucket({ ...card, stage: "technical_interview", report })).toBe(
    "board",
  );
  expect(
    companyBucket({ ...card, stage: "closed", category: "personal", report }),
  ).toBe("board");
  expect(
    (
      await scanCompany(
        rows,
        link,
        async () => position("unknown"),
        catalog,
        true,
      )
    ).state,
  ).toBe("unknown");
  expect(
    (
      await scanCompany(
        rows,
        link,
        inspect,
        async () => response("unknown"),
        true,
      )
    ).state,
  ).toBe("unknown");
});
it("does not recheck confirmed closed links and does not overlook an open second link", async () => {
  const inspect = vi.fn(async () => position("open"));
  const report = await scanCompany(
    [{ ...make("x"), confirmed: "закрыто" }, make("b")],
    link,
    inspect,
    async () => response("empty"),
    true,
  );
  expect(report.links).toEqual(["b"]);
  expect(inspect).toHaveBeenCalledTimes(1);
});
it("separates confirmed closures from silence before and after an incomplete company search", () => {
  for (const report of [null, response("unknown")]) {
    const silent = { ...card, report, bucket: "silent" as const };
    expect(companyBucket(silent)).toBe("silent");
    expect(companyBucket({ ...silent, position: position("unknown") })).toBe(
      "silent",
    );
    expect(companyBucket({ ...silent, confirmed: "Письмо работодателя" })).toBe(
      "empty",
    );
    expect(
      companyBucket({ ...silent, stage: "closed", category: "vacancy" }),
    ).toBe("empty");
    expect(
      companyBucket({
        ...silent,
        position: position("empty"),
        review: true,
        category: "automatic",
      }),
    ).toBe("empty");
    expect(
      companyBucket({
        ...silent,
        stage: "closed",
        category: "personal",
        position: position("empty"),
        bucket: "board",
      }),
    ).toBe("board");
  }
});
