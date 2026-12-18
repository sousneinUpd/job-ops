import { describe, expect, it } from "vitest";
import { scheduleValid } from "./AgentsPanel";

describe("schedule validation", () => {
  it("requires a task when enabled", () => {
    expect(scheduleValid({ enabled: true, hour: 10, tasks: [] })).toBe(false);
    expect(scheduleValid({ enabled: true, hour: 10, tasks: ["freezes"] })).toBe(
      true,
    );
    expect(scheduleValid({ enabled: false, hour: 10, tasks: [] })).toBe(true);
  });
  it("rejects invalid hours", () => {
    for (const hour of [-1, 24, 1.5]) {
      expect(scheduleValid({ enabled: false, hour, tasks: [] })).toBe(false);
    }
  });
});
