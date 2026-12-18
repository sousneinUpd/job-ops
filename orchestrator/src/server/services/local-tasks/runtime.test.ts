import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLocalAgents } from "./runtime";

const owner = { tenant: "local", user: "alice", profile: "default" };
const morning = new Date(2026, 0, 10, 9).getTime();
const hour = 3600000;
let db: Database.Database;
let now: number;
let agents: ReturnType<typeof createLocalAgents>;
const enable = () =>
  agents.control(owner, {
    action: "schedule",
    schedule: { enabled: true, hour: 10, tasks: ["dry-run", "freezes"] },
  });

describe("agent runtime", () => {
  beforeEach(() => {
    now = morning;
    db = new Database(":memory:");
    db.exec(`
     CREATE TABLE jobs(id,tenant_id,user_id,job_description,salary,salary_min_amount,salary_max_amount);
     INSERT INTO jobs VALUES ('a','local','alice','',NULL,42,NULL), ('b','local','bob','private',NULL,NULL,NULL),('c','other','alice','private','123',NULL,NULL);
     CREATE TABLE stage_events(id,application_id,tenant_id,user_id,outcome,to_stage);
     CREATE TABLE rejection_freezes(event_id,due,reapplied_at);
     INSERT INTO stage_events VALUES ('1','a','local','alice','rejected','closed'),('2','b','local','bob','rejected','closed');
     INSERT INTO rejection_freezes VALUES ('1','2026-01-10',NULL),('2','2027-01-10',NULL);
   `);
    agents = createLocalAgents(db, () => now);
  });
  afterEach(() => db.close());
  it("recovers one slot after a restart without replaying missed days", () => {
    enable();
    agents.tick();
    expect(agents.state(owner).runs).toHaveLength(0);
    now += 73 * hour;
    agents = createLocalAgents(db, () => now);
    agents.tick();
    agents.tick();
    const state = agents.state(owner);
    expect(state.runs).toHaveLength(2);
    expect(state.runs.map((r) => r.summary)).toEqual([
      "Фризов: 1 · истекло: 1 · в ожидании: 0",
      "Вакансий: 1 · без описания: 1 · без зарплаты: 0",
    ]);
    expect(agents.state({ ...owner, user: "bob" }).runs).toEqual([]);
    expect(agents.state({ ...owner, profile: "other" }).schedule.enabled).toBe(
      false,
    );
    now += 23 * hour;
    agents.tick();
    expect(agents.state(owner).runs).toHaveLength(2);
    now += hour;
    agents.tick();
    expect(agents.state(owner).runs).toHaveLength(4);
  });
  it("does not backfill before activation, or schedule while paused", () => {
    now += 2 * hour;
    enable();
    agents.tick();
    expect(agents.state(owner).runs).toHaveLength(0);
    agents.control(owner, { action: "mode", mode: "paused" });
    now += 24 * hour;
    agents.tick();
    expect(agents.state(owner).runs).toHaveLength(0);
    agents.control(owner, { action: "mode", mode: "ready" });
    agents.tick();
    expect(agents.state(owner).runs).toHaveLength(2);
  });
  it("skips a new attempt after a freeze, with no board writes", () => {
    db.exec(
      "INSERT INTO stage_events VALUES('3','a','local','alice',NULL,'applied')",
    );
    agents.control(owner, { action: "run", task: "freezes" });
    agents.tick();
    expect(agents.state(owner).runs[0].summary).toContain("Фризов: 0");
    expect(db.prepare("SELECT * FROM rejection_freezes").all()).toHaveLength(2);
  });
});
