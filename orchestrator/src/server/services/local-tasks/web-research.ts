import { getJobOpsAppConfig } from "@server/config/app-mode";
import { isDemoMode } from "@server/config/demo";
import { db } from "@server/db";
import { getPrivateDataScope } from "@server/tenancy/private-scope";
import { installedModels } from "./model-engine";
import { modelChoices } from "./model-settings";
import { localQueue } from "./queue";
import { installAgentTables } from "./tables";
import { searchEvidence, type Topic, WebIssue } from "./web-evidence";
import { rankFacts } from "./web-rank";

export async function localWeb(
  company: string,
  topic: Topic,
  original: string,
) {
  const { tenantId, userId } = getPrivateDataScope();
  if (!userId || isDemoMode() || getJobOpsAppConfig().appMode !== "local")
    throw new WebIssue("Веб-поиск доступен только локально.");
  installAgentTables(db.$client);
  const queue = localQueue(db.$client, {
    scope: { tenantId, userId },
    profileId: "default",
  });
  const task = topic === "hr" ? "contacts" : "extract";
  const installed = installedModels();
  const model = modelChoices(
    { tenant: tenantId, user: userId, profile: "default" },
    installed,
  )[task];
  if (!installed.includes(model))
    throw new WebIssue("Выберите установленную модель в разделе «Агенты».");
  const ready = () => {
    if (queue.mode() !== "ready")
      throw new WebIssue("Возобновите работу агентов для поиска.");
  };
  ready();
  const rows = await searchEvidence(
    company,
    topic,
    AbortSignal.timeout(32000),
    undefined,
    original,
  );
  ready();
  if (!rows.length) return {};
  return rankFacts(company, topic, model, rows, ready);
}
