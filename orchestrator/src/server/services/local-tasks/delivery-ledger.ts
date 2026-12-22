import { randomUUID } from "node:crypto";
import { conflict } from "@infra/errors";
import { db, schema } from "@server/db";
import {
  initialCreationRank,
  rejectionOrder,
  transitionStage,
} from "@server/services/applicationTracking";
import { privateDataScopeFilter } from "@server/tenancy/private-scope";
import type { DeliveryRow, PlanChannel } from "@shared/application-plan";
import {
  canRevise,
  deliveredChannels,
  deliveryKey,
} from "@shared/application-plan";
import { employerKey } from "@shared/availability";
import { and, desc, eq, sql } from "drizzle-orm";
export type Identity = { tenant: string; user: string; profile: string };
export function ledger(identity: Identity) {
  const client = db.$client;
  client.exec(`CREATE TABLE IF NOT EXISTS local_application_delivery (
 tenant TEXT NOT NULL,user TEXT NOT NULL,profile TEXT NOT NULL,
 job TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
 data TEXT NOT NULL,receipt TEXT,created TEXT NOT NULL,updated TEXT NOT NULL,
 PRIMARY KEY(tenant,user,profile,job))`);
  const scope =
    "tenant=@tenant AND user=@user AND profile=@profile AND job=@job";
  function read(job: string): DeliveryRow | null {
    const data = client
      .prepare("SELECT data FROM local_application_delivery WHERE " + scope)
      .pluck()
      .get({ ...identity, job });
    return typeof data === "string" ? JSON.parse(data) : null;
  }
  function stage(id: string) {
    const t = schema.stageEvents;
    return db
      .select({ stage: t.toStage })
      .from(t)
      .where(and(privateDataScopeFilter(t), eq(t.applicationId, id)))
      .orderBy(
        desc(initialCreationRank),
        desc(rejectionOrder),
        desc(t.occurredAt),
        sql`rowid DESC`,
      )
      .limit(1)
      .get()?.stage;
  }
  function checkEdit(job: string, channels: PlanChannel[], key?: string) {
    const previous = read(job);
    if (!previous && !key) return;
    if (!previous || !canRevise(previous) || deliveryKey(previous) !== key)
      throw conflict(
        "План изменился или отправка ещё не подтверждена. Откройте отклик заново.",
      );
    const sent = deliveredChannels(previous);
    if (channels.some((c) => sent.has(c)))
      throw conflict("По этому каналу уже отправлено.");
    return previous;
  }
  const reserve = client.transaction((row: DeliveryRow, key?: string) => {
    const previous = checkEdit(
      row.id,
      Object.keys(row.channels) as PlanChannel[],
      key,
    );
    const current = stage(row.id);
    if (current !== "created" && !(previous && current === "applied"))
      throw conflict(
        "План уже зарегистрирован или этап изменился. Откройте детали вакансии.",
      );
    if (previous) {
      const { history, ...snapshot } = previous;
      row.history = [...(history ?? []), snapshot];
      row.revision = randomUUID();
    }
    // The reviewed version, including a manual override, must outlive library changes.
    const pin = client
      .prepare(`INSERT INTO local_cv_pins(tenant,user,profile,attempt,company,market,language,cv)
    SELECT tenant,user,profile,@attempt,@company,market,language,id FROM local_cv_versions
    WHERE tenant=@tenant AND user=@user AND profile=@profile AND id=@cv ON CONFLICT(tenant,user,profile,attempt) DO UPDATE SET cv=excluded.cv,market=excluded.market,language=excluded.language`)
      .run({
        ...identity,
        attempt: "plan:" + row.id,
        company: employerKey(row.company, row.id),
        cv: row.cv.id,
      });
    if (pin.changes !== 1) throw conflict("Версия PDF недоступна.");
    row.createdAt = new Date().toISOString();
    client
      .prepare(`INSERT INTO local_application_delivery(tenant,user,profile,job,data,created,updated)
 VALUES(@tenant,@user,@profile,@job,@data,@now,@now) ON CONFLICT(tenant,user,profile,job) DO UPDATE SET data=excluded.data,updated=excluded.updated`)
      .run({
        ...identity,
        job: row.id,
        data: JSON.stringify(row),
        now: new Date().toISOString(),
      });
  });
  const confirm = client.transaction(
    (
      job: string,
      channel: PlanChannel,
      receipt?: string,
      revision?: string,
    ) => {
      const row = read(job);
      if (!row || !row.channels[channel])
        throw conflict("Канал отсутствует в сохранённом плане.");
      if (channel !== "email" && row.revision !== revision)
        throw conflict("Подтверждение относится к другой версии отклика.");
      if (row.status[channel] === "sent") return row;
      if (
        channel === "email"
          ? !receipt || row.status.email !== "unknown"
          : row.status[channel] !== "manual"
      )
        throw conflict("Недоступное подтверждение.");
      const first = deliveredChannels(row).size === 0;
      row.status[channel] = "sent";
      row.sentAt = { ...row.sentAt, [channel]: new Date().toISOString() };
      if (channel === "email") row.note = "Gmail подтвердил отправку.";
      if (first && stage(job) === "created") {
        transitionStage(job, "applied", Math.floor(Date.now() / 1000), {
          actor: channel === "email" ? "system" : "user",
          eventLabel: "Отклик · " + channel,
        });
      }
      client
        .prepare(
          "UPDATE local_application_delivery SET data=@data,receipt=coalesce(@receipt,receipt),updated=@now WHERE " +
            scope,
        )
        .run({
          ...identity,
          job,
          data: JSON.stringify(row),
          receipt: receipt ?? null,
          now: new Date().toISOString(),
        });
      return row;
    },
  );
  return {
    read,
    checkEdit,
    reserve: reserve.immediate,
    confirm: confirm.immediate,
  };
}
