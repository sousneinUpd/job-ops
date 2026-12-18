import { db } from "@server/db";
import { type ModelChoices, modelTasks } from "@shared/local-models";
export function modelChoices(
  { tenant, user, profile }: { tenant: string; user: string; profile: string },
  installed: string[],
) {
  const row = db.$client
    .prepare(
      "SELECT choices FROM local_agent_models WHERE tenant=? AND user=? AND profile=?",
    )
    .get(tenant, user, profile) as { choices: string } | undefined;
  const preferred = installed.includes("qwen3:4b-instruct")
    ? "qwen3:4b-instruct"
    : (installed[0] ?? "");
  const choices: ModelChoices = row
    ? JSON.parse(row.choices)
    : Object.fromEntries(modelTasks.map((task) => [task, preferred]));
  return choices;
}
