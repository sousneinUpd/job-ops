import { badRequest, conflict, notFound } from "@infra/errors";
import { db } from "@server/db";
import * as jobs from "@server/repositories/jobs";
import type {
  DeliveryRow,
  PlanChannel,
  PlanResult,
} from "@shared/application-plan";
import {
  prepareGmailApplication,
  sendPreparedGmailApplication,
} from "../gmail-application";
import { createCvLibrary } from "./cv-library";
import { type Identity, ledger } from "./delivery-ledger";

type Row = PlanResult["rows"][number];
function validate(row: Row) {
  if (
    !row.cv ||
    !row.draft.trim() ||
    !Object.keys(row.channels).length ||
    row.issues.some(
      (i) =>
        i.includes("Вакансия закрыта") ||
        i.includes("Нет адресата") ||
        i.includes("Уже есть попытка Gmail"),
    )
  )
    throw conflict(
      "Проверьте доступность вакансии, файл, письмо, адресатов и прошлые попытки.",
    );
  if (
    row.channels.email &&
    !/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(row.channels.email)
  )
    throw badRequest("Проверьте адрес HR.");
}
export async function dispatch(
  identity: Identity,
  rows: Row[],
  recheck: (row: Row) => Promise<void>,
  ready: () => boolean,
  edits = new Map<string, string>(),
) {
  const log = ledger(identity);
  for (const row of rows) {
    validate(row);
    log.checkEdit(
      row.id,
      Object.keys(row.channels) as PlanChannel[],
      edits.get(row.id),
    );
  }
  const library = createCvLibrary(db.$client);
  const results: DeliveryRow[] = [];
  for (const preview of rows) {
    const { id, title, company, draft, channels, cv } = preview;
    if (!cv) throw badRequest("Нет PDF");
    const row: DeliveryRow = {
      id,
      title,
      company,
      draft,
      channels,
      cv,
      status: Object.fromEntries(
        Object.keys(channels).map((k) => [k, "manual"]),
      ),
      note: "",
    };
    let reserved = false;
    try {
      if (!ready()) throw conflict("Агенты приостановлены.");
      const job = await jobs.getJobById(id);
      if (!job) throw notFound();
      const pdf = library.file(identity, cv.id);
      if (!pdf) throw conflict("Версия PDF недоступна.");
      const prepared = channels.email
        ? await prepareGmailApplication(
            job,
            { to: channels.email, subject: title.slice(0, 200), body: draft },
            { pdf, attachmentName: library.attachmentName(identity, cv.id) },
          ).catch((e: unknown) => {
            if (Object.keys(channels).length === 1) throw e;
            row.status.email = "failed";
            row.note =
              "Gmail не подготовлен. Используйте ручные каналы. Письмо не отправлено.";
            return null;
          })
        : null;
      await recheck(preview);
      if (!ready()) throw conflict("Агенты приостановлены.");
      if (prepared) {
        // Commit an uncertain state BEFORE touching the transport. A crash or timeout must never cause an automatic retry.
        row.status.email = "unknown";
        row.note =
          "Нет подтверждения Gmail. Проверьте отправленные письма. Повтор заблокирован.";
      }
      log.reserve(row, edits.get(row.id));
      reserved = true;
      if (prepared) {
        const receipt = await sendPreparedGmailApplication(
          prepared.raw,
          prepared.transport,
        );
        results.push(log.confirm(id, "email", receipt.id));
      } else results.push(row);
    } catch (error) {
      if (reserved) {
        results.push(log.read(id) ?? row);
        continue;
      }
      const previous = log.read(id);
      if (previous && !edits.has(id)) {
        results.push(previous);
        continue;
      }
      row.status = Object.fromEntries(
        Object.keys(channels).map((k) => [k, "failed"]),
      );
      row.note =
        error instanceof Error &&
        /^(Подключите Gmail|Агенты приостановлены|План изменился|Версия PDF)/.test(
          error.message,
        )
          ? error.message
          : "Не отправлено. Проверьте Gmail, контакты, статус вакансии и PDF.";
      results.push(row);
    }
  }
  return results;
}
