import Database from "better-sqlite3";
import { expect, it, vi } from "vitest";
import { parseRemote } from "./discovery";
import { shortlist } from "./employer-index";
import { createLocalAgents } from "./runtime";

it("keeps attribution and ignores expired, malformed and off-domain postings", () => {
  const job = {
    title: "Senior Android Developer",
    companyName: "Demo",
    description: "<p>Jetpack Compose</p>",
    locationRestrictions: [],
    applicationLink:
      "https://himalayas.app/companies/demo/jobs/android?utm_source=api",
  };
  const rows = parseRemote("Himalayas", {
    jobs: [
      job,
      { ...job, expiryDate: 1 },
      { ...job, applicationLink: "https://example.com" },
      { ...job, title: "Android Sales Manager" },
    ],
  });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    url: job.applicationLink,
    description: "Jetpack Compose",
    category: "worldwide",
  });
  expect(
    parseRemote("Himalayas", {
      jobs: [
        {
          ...job,
          locationRestrictions: ["Spain"],
          employmentType: "Contractor",
        },
      ],
    })[0].reason,
  ).toContain("Spain");
});
it("discovers companies by role and platform", () => {
  const one = { name: "Company", platform: "ashby", slug: "company" };
  expect(
    shortlist(
      [one, { ...one, platform: "greenhouse" }],
      [{ title: "Android Engineer", company: one.name, platform: "ashby" }],
    ),
  ).toEqual([one]);
});
it("runs once per slot, isolates the owner and keeps a snapshot after a failed search", async () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE jobs (tenant_id,user_id,job_url,status)");
  const owner = { tenant: "local", user: "alice", profile: "default" };
  let now = new Date(2026, 1, 1, 9).getTime();
  const lookup = vi
    .fn()
    .mockResolvedValueOnce({
      hits: [],
      reports: [{ name: "Feed", count: 0 }],
      updatedAt: 123,
    })
    .mockRejectedValue(Error());
  const agents = createLocalAgents(db, () => now, lookup);
  try {
    agents.control(owner, {
      action: "schedule",
      schedule: { enabled: true, hour: 10, tasks: ["discovery"] },
    });
    now += 3600000;
    agents.tick();
    agents.tick();
    await vi.waitFor(() => expect(agents.discovery(owner).updatedAt).toBe(123));
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(agents.discovery({ ...owner, user: "bob" }).updatedAt).toBeNull();
    expect(
      agents.discovery({ ...owner, tenant: "other" }).updatedAt,
    ).toBeNull();
    agents.control(owner, { action: "run", task: "discovery" });
    await vi.waitFor(() =>
      expect(agents.state(owner).runs[0].status).toBe("failed"),
    );
    expect(agents.discovery(owner).updatedAt).toBe(123);
  } finally {
    db.close();
  }
});
it("discards the result of a stopped search", async () => {
  const db = new Database(":memory:");
  const owner = { tenant: "local", user: "alice", profile: "default" };
  let resolve!: (value: import("@shared/discovery").DiscoveryState) => void;
  const done = {
    promise: new Promise<import("@shared/discovery").DiscoveryState>((r) => {
      resolve = r;
    }),
  };
  const lookup = vi.fn(() => done.promise);
  const agents = createLocalAgents(db, Date.now, lookup);
  try {
    agents.control(owner, { action: "run", task: "discovery" });
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled());
    agents.control(owner, { action: "mode", mode: "stopped" });
    resolve({ hits: [], updatedAt: 7, reports: [{ name: "Feed", count: 0 }] });
    await new Promise((r) => setTimeout(r, 15));
    expect(agents.state(owner).runs[0].status).toBe("cancelled");
    expect(agents.discovery(owner).updatedAt).toBeNull();
  } finally {
    db.close();
  }
});

it("persists normalized views across snapshots only for the current owner", () => {
  const db = new Database(":memory:");
  try {
    db.exec("CREATE TABLE jobs (tenant_id,user_id,job_url,status)");
    const agents = createLocalAgents(db, () => 123);
    const owner = { tenant: "local", user: "alice", profile: "default" };
    const url = "https://hh.ru/vacancy/123";
    const save = db.prepare(
      "INSERT OR REPLACE INTO local_discovery(tenant,user,profile,snapshot) VALUES(?,?,?,?)",
    );
    function snapshot(scope: typeof owner, link: string) {
      save.run(
        scope.tenant,
        scope.user,
        scope.profile,
        JSON.stringify({ updatedAt: 10, hits: [{ url: link }], reports: [] }),
      );
    }
    expect(() => agents.setViewed(owner, url, true)).toThrow();
    snapshot(owner, url);
    expect(agents.setViewed(owner, url, true)).toEqual({ viewedAt: 123 });
    for (const other of [
      { ...owner, user: "bob" },
      { ...owner, tenant: "other" },
      { ...owner, profile: "second" },
    ]) {
      snapshot(other, url);
      expect(agents.discovery(other).hits[0].viewedAt).toBeNull();
      agents.setViewed(other, url, false);
    }
    snapshot(owner, "https://hh.ru/vacancy/456");
    expect(() => agents.setViewed(owner, url, false)).toThrow();
    expect(agents.discovery(owner).hits[0].viewedAt).toBeNull();
    const next = `${url}?utm_source=feed`;
    snapshot(owner, next);
    const restarted = createLocalAgents(db, () => 456);
    expect(restarted.discovery(owner).hits[0].viewedAt).toBe(123);
    expect(restarted.setViewed(owner, next, true)).toEqual({ viewedAt: 123 });
    expect(restarted.setViewed(owner, next, false)).toEqual({ viewedAt: null });
    expect(agents.discovery(owner).hits[0].viewedAt).toBeNull();
  } finally {
    db.close();
  }
});
