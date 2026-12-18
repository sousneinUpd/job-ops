import { bucket, classify, employerKey } from "@shared/availability";
import { describe, expect, it } from "vitest";

describe("company review", () => {
  it("keeps business units separate", () => {
    expect(employerKey("МТС Банк. IT", "")).toBe(employerKey("МТС Банк", ""));
    expect(employerKey("Ozon Банк", "")).not.toBe(employerKey("Ozon Tech", ""));
  });
  it("requires complete coverage", () => {
    const r = {
      career: "https://example.com/jobs",
      hh: "https://hh.ru/employer/1",
      habr: "https://career.habr.com/companies/test",
      result: "empty",
      complete: "yes",
      note: "checked",
    };
    expect(classify({ ...r, hh: "" }, "").state).toBe("unknown");
    expect(classify({ ...r, complete: "no" }, "").state).toBe("unknown");
    expect(
      classify({ ...r, hh: "https://hh.ru.test.com/jobs" }, "").state,
    ).toBe("unknown");
    const report = classify(r, "");
    expect(report.state).toBe("empty");
    expect(bucket("applied", "2026-01-31", "2026-02-27", "", report)).toBe(
      "board",
    );
    expect(bucket("applied", "2026-01-31", "2026-02-28", "", report)).toBe(
      "empty",
    );
    expect(bucket("applied", "2026-01-31", "2026-02-28", "")).toBe("silent");
    for (const s of ["technical_interview", "closed", "onsite"])
      expect(bucket(s, "2026-01-31", "2026-05-01", "", report)).toBe("board");
    expect(bucket("technical_interview", "", "", "freeze")).toBe("freeze");
    expect(bucket("closed", "", "", "withdrawn")).toBe("withdrawn");
  });
});
it("does not treat a closed or inaccessible vacancy as open", async () => {
  const { verifyHit } = await import("@server/services/verify-opening");
  const report = classify(
    { result: "open", title: "Android", hit: "https://example.org/vacancy/1" },
    "today",
  );
  expect(
    (
      await verifyHit(report, "acme", async () => {
        throw Error("expired");
      })
    ).links,
  ).toEqual([]);
  expect(
    (
      await verifyHit(report, "acme", async () => {
        throw Error("captcha");
      })
    ).state,
  ).toBe("unknown");
  const read = async () => ({
    active: true,
    title: "Android",
    company: "Acme",
    description: "example",
  });
  expect((await verifyHit(report, "other", read)).state).toBe("unknown");
  expect((await verifyHit(report, "acme", read)).state).toBe("open");
}, 30000);
