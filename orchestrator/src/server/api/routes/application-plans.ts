import { badRequest, conflict, notFound } from "@infra/errors";
import { asyncRoute, ok } from "@infra/http";
import { db } from "@server/db";
import * as jobs from "@server/repositories/jobs";
import { getStageEvents } from "@server/services/applicationTracking";
import {
  destinations,
  optionsSchema,
  parsePlan,
  previewRow,
} from "@server/services/local-tasks/application-plan";
import { createCvLibrary } from "@server/services/local-tasks/cv-library";
import { jobKey } from "@shared/android-profile";
import type { PlanRow } from "@shared/application-plan";
import { employerKey } from "@shared/availability";
import { Router } from "express";
import { interviewInfo } from "./interviews";

function availability(id: string, event: string, url: string) {
  const sql = db.$client;
  if (
    sql
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='position_checks'",
      )
      .get()
  ) {
    const raw = sql
      .prepare(
        "SELECT report FROM position_checks WHERE job_id=? AND event=? AND link=?",
      )
      .pluck()
      .get(id, event, url);
    if (typeof raw === "string") {
      const status = JSON.parse(raw);
      if (status?.state === "closed") return "Вакансия закрыта.";
      const age = Date.now() - Date.parse(status?.checked);
      if (status?.state === "open" && age >= 0 && age < 86400000) return "";
    }
  }
  return "Нет свежего подтверждения, что вакансия открыта.";
}

async function options(ids: string[]) {
  const seen = new Set<string>();
  let company = "";
  const rows: PlanRow[] = [];
  for (const id of ids) {
    const job = await jobs.getJobById(id);
    if (!job) throw notFound("Вакансия не найдена.");
    const event = (await getStageEvents(id)).at(-1);
    if (
      !event ||
      event.toStage !== "created" ||
      job.status !== "in_progress" ||
      job.appliedAt
    )
      throw conflict("Статус изменился или отклик уже был. Обновите доску.");
    const key = employerKey(job.employer, id);
    if (company && key !== company)
      throw badRequest("Выберите вакансии одной компании.");
    company = key;
    const link = jobKey(job.jobUrl);
    if (seen.has(link)) throw conflict("В списке есть повтор вакансии.");
    seen.add(link);
    const notes = await jobs.listJobNotes(id);
    const details = interviewInfo(id);
    const channels = destinations({
      ...job,
      tg: details.tg,
      mail: details.mail,
    });
    const warning = [availability(id, event.id, job.jobUrl)];
    if (
      notes.some((n) =>
        /^Gmail: (отправка начата|отклик отправлен)/.test(n.title),
      )
    )
      warning.push("Уже есть попытка Gmail. Сверьте результат перед повтором.");
    if (details.legacy) warning.push("Контакт из заметок. Сверьте его с HR.");
    if (!Object.keys(channels).length)
      warning.push("Добавьте контакты HR или ссылку на вакансию.");
    const ru =
      /\.ru$/i.test(
        URL.canParse(job.jobUrl) ? new URL(job.jobUrl).hostname : "",
      ) || /росси|москва|петербург|russia/i.test(job.location || "");
    rows.push({
      id,
      description: job.jobDescription?.slice(0, 4600),
      title: job.title,
      company: job.employer,
      channels,
      warning: warning.filter(Boolean).join(" "),
      market: ru ? "ru" : "international",
      draft:
        notes.find((n) => n.title === "Автоотклик: черновик")?.content || "",
    });
  }
  return { rows, company };
}

export function planRouter(
  owner: () => { tenant: string; user: string; profile: string },
) {
  const router = Router();
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });
  router.post(
    "/options",
    asyncRoute(async (req, res) => {
      owner();
      const parsed = optionsSchema.safeParse(req.body);
      if (!parsed.success)
        throw badRequest("Выберите от одной до 50 разных вакансий.");
      ok(res, (await options(parsed.data.ids)).rows);
    }),
  );
  router.post(
    "/preview",
    asyncRoute(async (req, res) => {
      const identity = owner();
      const input = parsePlan(req.body);
      const { rows, company } = await options(
        input.items.map((item) => item.id),
      );
      const library = createCvLibrary(db.$client);
      const { market, language } = input;
      const variants = library
        .list(identity)
        .filter((v) => v.market === market && v.language === language);
      const result = rows.map((row, i) => {
        const cvId = input.items[i].cvId ?? input.cvId;
        const choice = cvId
          ? variants.find((v) => v.id === cvId)
          : library.preview(identity, { market, language, company });
        if (cvId && !choice)
          throw conflict(
            "Версия резюме недоступна для выбранного рынка или языка.",
          );
        const cv = choice
          ? { id: choice.id, title: choice.title, version: choice.version }
          : null;
        const preview = previewRow(row, input.items[i], cv, input.mode);
        if (row.market !== market)
          preview.issues.push("Проверьте рынок и язык для этой вакансии.");
        return preview;
      });
      ok(res, { rows: result });
    }),
  );
  return router;
}
