import { db } from "@server/db";
import { isoDay, plusMonths } from "@shared/reapply";
export type Kind = "personal" | "automatic" | "unconfirmed" | "vacancy";
export function guessKind(
  url: string,
  from: string | null,
  metadata: unknown,
): Kind {
  const m = (metadata || {}) as { rejectionStage?: string; note?: string };
  if (
    (metadata as { reasonCode?: string } | null)?.reasonCode ===
    "company_failure"
  )
    return "personal";
  const reason = m.note?.trim() || "";
  if (
    /рекрутер сообщила, что позицию закрыли|^вакансия закрыта|^позиция закрыта/i.test(
      reason,
    )
  )
    return "vacancy";
  if (
    [from, m.rejectionStage].some(
      (stage) => stage && stage !== "created" && stage !== "applied",
    )
  )
    return "personal";
  if (
    !reason ||
    /^(причину отказа не сообщили|на эту позицию выбрали другого кандидата|автоотказ|без причины|причина не указана)[.!]?$/i.test(
      reason,
    )
  ) {
    return /^https?:\/\/(?:[\w-]+\.)*hh\.ru\//i.test(url)
      ? "automatic"
      : "unconfirmed";
  }
  return "personal";
}
export function archived(
  at: number,
  meta: unknown,
  today = isoDay(Date.now()),
) {
  return (
    (meta as { reasonCode?: string } | null)?.reasonCode !==
      "undated_history" && plusMonths(isoDay(at * 1000), 6) <= today
  );
}
export function rejectionKinds() {
  const sql = db.$client;
  sql.exec(
    "create table if not exists rejection_labels(event_id text primary key references stage_events(id) on delete cascade, kind text not null)",
  );
  const read = sql
    .prepare("select kind from rejection_labels where event_id=?")
    .pluck();
  return (event: string, url: string, from: string | null, meta: unknown) =>
    (read.get(event) as Kind | undefined) || guessKind(url, from, meta);
}
