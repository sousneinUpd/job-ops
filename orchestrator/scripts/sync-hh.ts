import { androidProfile } from "@shared/android-profile";
import "../src/server/config/env";
import { manifest } from "@extractors/headhunter/src/manifest";
import { closeDb } from "../src/server/db/index";
import { runWithRequestContext } from "../src/server/infra/request-context";
import { createJobs } from "../src/server/repositories/jobs";
import { listUsers } from "../src/server/repositories/users";

async function main() {
  const username = process.argv[2]?.trim();
  if (!username) throw new Error("Usage: npm run import:hh -- <username>");
  const user = (await listUsers()).find(
    (entry) => entry.username === username && !entry.isDisabled,
  );
  if (!user) throw new Error("JobOps local workspace is unavailable");

  const result = await manifest.run({
    source: "headhunter",
    selectedSources: ["headhunter"],
    selectedCountry: "russia",
    searchTerms: [
      "Android Kotlin",
      "Kotlin Multiplatform",
      "Android разработчик",
      "Senior Android",
    ],
    settings: {},
  });
  if (!result.success) throw new Error(result.error ?? "hh.ru RSS unavailable");
  const jobs = result.jobs.filter(androidProfile);
  const imported = await runWithRequestContext(
    { userId: user.id, tenantId: user.workspaceId, username: user.username },
    () => createJobs(jobs),
  );
  console.log(
    JSON.stringify({
      discovered: result.jobs.length,
      matched: jobs.length,
      ...imported,
      warning: result.error,
    }),
  );
}
main()
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "hh.ru import failed",
    );
    process.exitCode = 1;
  })
  .finally(closeDb);
