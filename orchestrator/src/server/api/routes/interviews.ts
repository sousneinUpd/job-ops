import { randomUUID } from "node:crypto";
import {
  badRequest,
  conflict,
  notFound,
  toAppError,
  unprocessableEntity,
} from "@infra/errors";
import { fail, ok } from "@infra/http";
import { db, schema } from "@server/db";
import * as jobs from "@server/repositories/jobs";
import {
  getStageEvents,
  initialCreationRank,
  rejectionOrder,
  transitionStage,
} from "@server/services/applicationTracking";
import {
  ResearchError,
  readVacancy,
  research,
} from "@server/services/interview-research";
import { localContacts, salaryEvidence } from "@server/services/local-research";
import { localCardOutline } from "@server/services/local-tasks/card-outline";
import { WebIssue } from "@server/services/local-tasks/web-evidence";
import { localWeb } from "@server/services/local-tasks/web-research";
import { archived, rejectionKinds } from "@server/services/rejection-kind";
import {
  analyzeVacancy,
  fingerprint,
  outlineFields,
  outlinePatch,
} from "@server/services/vacancy-outline";
import {
  getPrivateDataScope,
  privateDataScopeFilter,
} from "@server/tenancy/private-scope";
import { normalize } from "@shared/android-profile";
import { and, asc, desc, eq, sql as expression, inArray } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { followUpsRouter } from "./follow-ups";
import { watchRouter } from "./watch";

export const interviewsRouter = Router();
interviewsRouter.use("/watch", watchRouter);
interviewsRouter.use("/follow-ups", followUpsRouter);
const sql = db.$client;
type Info = Record<string, string>;
const active = new Set<string>();
export { info as interviewInfo };
function info(id: string): Info {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS interview_info(job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE, data TEXT NOT NULL)",
  );
  const row = sql
    .prepare("SELECT data FROM interview_info WHERE job_id=?")
    .get(id) as { data: string } | undefined;

  const data: Info = row ? JSON.parse(row.data) : {};
  let legacySource = false;
  if (data.tg === undefined || data.mail === undefined) {
    const n = schema.jobNotes;
    const notes = db
      .select({ title: n.title, content: n.content })
      .from(n)
      .where(and(privateDataScopeFilter(n), eq(n.jobId, id)))
      .orderBy(desc(n.updatedAt))
      .all();
    const text = notes
      .filter((x) =>
        /^(?:Проверка контактов HR|Рабочий контакт HR)/u.test(x.title),
      )
      .map((x) => x.content)
      .join("\n");
    legacySource = !!text;
    data.mail ??=
      text.match(
        /(?:^|[\s:])([\w.+-]+@[\w.-]+\.[a-z]{2,})(?=$|[\s.,;])/im,
      )?.[1] || "";
    data.tg ??=
      text.match(
        /^\s*(?:Telegram|Телеграм|ТГ)\s*:\s*(@[a-z0-9_]{5,32})\s*$/im,
      )?.[1] || "";
  }
  if ((data.mail || data.tg) && legacySource) data.legacy = "notes";
  return data;
}
function save(id: string, patch: Info) {
  const merged = { ...info(id), ...patch };
  sql
    .prepare("INSERT OR REPLACE INTO interview_info VALUES(?,?)")
    .run(id, JSON.stringify(merged));
}
function valid(value: string) {
  try {
    const u = new URL(value);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password;
  } catch {
    return false;
  }
}
const searching = new Set<string>();
const previews = new Map<string, Promise<Info>>();
async function findContacts(
  provider: Provider,
  url: string,
  title: string,
  employer: string,
  description: string,
) {
  if (provider === "local") return localContacts(url, description);
  const u = new URL(url);
  const company = employer === u.hostname ? "" : employer;
  const hint =
    /^\/vacancy\/\d+$/.test(u.pathname) && /(^|\.)hh\.ru$/.test(u.hostname)
      ? u.origin + u.pathname
      : u.hostname;
  const context = JSON.stringify({
    company,
    title,
    site: hint,
    description: description.slice(0, 6000),
  });
  const data = await research(
    ["telegram", "telegramUrl", "email", "emailUrl"],
    "Найди публичные рабочие контакты HR для отклика на эту вакансию. Проверь текст вакансии и выполни веб-поиск. Сначала Telegram, затем email. Ищи именно у этого работодателя, приоритет Android. Если компания неизвестна, установи её по вакансии, не подставляй контакты площадки. Без уверенной связи с работодателем оставь поля пустыми. Не используй частные контакты и догадки. telegram — только @username, email — рабочая почта. Для каждого контакта обязательна ссылка на страницу, где он опубликован (telegramUrl, emailUrl). Для контакта из описания укажи source вместо ссылки. Данные: " +
      context,
    true,
  );
  const found: Info = {};
  for (const k of ["telegram", "email"]) {
    const value = data[k]?.trim() || "";
    let source = data[k + "Url"] || "";
    if (source === "source") source = description.includes(value) ? url : "";
    const correct =
      k === "telegram"
        ? /^@[a-z\d_]{5,32}$/i.test(value)
        : z.string().max(250).email().safeParse(value).success;
    found[k] = correct && valid(source) ? value : "";
    found[k + "Url"] = found[k] ? source : "";
  }
  return found;
}
function startHR(
  id: string,
  provider: Provider,
  preview?: Promise<Info>,
  web = false,
) {
  if (searching.has(id)) return;
  searching.add(id);
  save(id, { hrState: "Ищу контакты", hrError: "", hrQueued: "" });
  void (async () => {
    const job = await jobs.getJobById(id);
    if (!job) return;
    const result: Info = web
      ? {
          telegram: "",
          email: "",
          telegramUrl: "",
          emailUrl: "",
          ...(await localWeb(job.employer, "hr", job.jobUrl)),
        }
      : await (preview ??
          findContacts(
            provider,
            job.jobUrl,
            job.title,
            job.employer,
            job.jobDescription || "",
          ));
    const latest = await jobs.getJobById(id);
    if (!latest) return;
    if (
      latest.jobUrl !== job.jobUrl ||
      latest.jobDescription !== job.jobDescription ||
      latest.employer !== job.employer
    ) {
      save(id, {
        hrState: "",
        hrError: "Вакансия изменилась. Повторите поиск.",
      });
      return;
    }
    const current = info(id);
    const patch: Info = {
      ...result,
      hrAt: new Date().toISOString(),
      hrState: "",
    };
    if (!web && !current.tg && !current.mail) {
      patch.tg = result.telegram;
      patch.mail = result.email;
    }
    save(id, patch);
  })()
    .catch(async (err) => {
      if (await jobs.getJobById(id))
        save(id, {
          hrState: "",
          hrError:
            err instanceof WebIssue || err instanceof ResearchError
              ? err.message
              : provider === "local"
                ? "Не удалось прочитать страницу. Вставьте текст вакансии."
                : "Не удалось найти HR через Codex. Повторите поиск.",
        });
    })
    .finally(() => searching.delete(id))
    .catch(() => {});
}
function autoHR(id: string) {
  const d = info(id);
  if (d.hrQueued) startHR(id, "codex");
}
function previewKey(url: string, description: string, provider: Provider) {
  return JSON.stringify([
    getPrivateDataScope().scopeKey,
    getPrivateDataScope().userId,
    provider,
    normalize(url),
    description,
  ]);
}
interviewsRouter.post("/preview-hr", async (req, res) => {
  try {
    const { url, description, outlineProvider } = z
      .object({
        url: z.string().trim().max(2000).refine(valid),
        description: z.string().trim().max(40000).default(""),
        outlineProvider: providerSchema,
      })
      .parse(req.body);
    const key = previewKey(url, description, outlineProvider);
    let pending = previews.get(key);
    if (!pending) {
      pending = (async () => {
        let page = { title: "", company: "", description };
        if (!description && outlineProvider === "codex")
          try {
            page = await readVacancy(normalize(url));
          } catch {}
        return findContacts(
          outlineProvider,
          url,
          page.title,
          page.company,
          page.description,
        );
      })().finally(() => previews.delete(key));
      previews.set(key, pending);
    }
    return ok(res, await pending);
  } catch (e) {
    return fail(res, toAppError(e));
  }
});

const providerSchema = z.enum(["local", "codex"]).default("local");
type Provider = z.infer<typeof providerSchema>;
function preview(info: Info, description: string) {
  if (!info.outlineDraft) return null;
  const draft = JSON.parse(info.outlineDraft) as {
    id: string;
    provider: Provider;
    details: Info;
  };
  return draft.details.outlineHash === fingerprint(description) ? draft : null;
}
async function run(
  id: string,
  action: string,
  provider: Provider,
  source?: string,
) {
  const analyze = provider === "local" ? localCardOutline : analyzeVacancy;
  const job = await jobs.getJobById(id);
  if (!job) return;
  let title = job.title,
    company = job.employer,
    description = source ?? job.jobDescription ?? "";
  async function unchanged() {
    const latest = await jobs.getJobById(id);
    if (!latest) return false;
    if (
      latest.jobDescription !== job?.jobDescription ||
      latest.title !== job?.title ||
      latest.employer !== job?.employer
    ) {
      save(id, { state: "", error: "Вакансия изменилась. Повторите разбор." });
      return false;
    }
    return true;
  }
  if (action === "structure") {
    save(id, { state: "Разбираю описание", error: "" });
    const result = await analyze(title, company, description);
    if (!(await unchanged())) return;
    if (!result.summary) {
      save(id, { state: "", error: "Не удалось разобрать описание" });
      return;
    }
    save(id, {
      outlineDraft: JSON.stringify({
        id: randomUUID(),
        provider,
        details: {
          ...outlinePatch(result, description),
          outlineProvider: provider,
        },
      }),
      state: "",
    });
    return;
  }
  if (action === "read") {
    save(id, { state: "Читаю страницу", error: "" });
    try {
      const page = await readVacancy(job.jobUrl, true);
      description = page.description.slice(0, 40000);
      title = page.title.slice(0, 350) || title;
      company = info(id).manualCompany || page.company.slice(0, 250) || company;
    } catch (e) {
      save(id, {
        state: "",
        error:
          e instanceof Error &&
          /^(Описание не загрузилось|Сайт ограничил доступ)/.test(e.message)
            ? e.message
            : "Не удалось прочитать страницу. Вставьте описание ниже и нажмите «Разобрать текст».",
      });
      return;
    }
  }
  if (action === "read" || action === "parse") {
    if (
      provider === "codex" &&
      company &&
      company !== new URL(job.jobUrl).hostname
    )
      autoHR(id);
    save(id, { state: "Готовлю саммари", error: "" });
    const result = await analyze(
      title,
      company === new URL(job.jobUrl).hostname ? "" : company,
      description,
    );
    if (!(await unchanged())) return;
    if (!result.summary) {
      save(id, {
        state: "",
        error: "Не распознал вакансию. Проверьте текст ниже.",
      });
      return;
    }
    title = result.title || title;
    company = info(id).manualCompany || result.company || company;
    await jobs.updateJob(id, {
      title,
      employer: company,
      jobDescription: description,
      ...(result.location ? { location: result.location } : {}),
      ...(result.salary ? { salary: result.salary } : {}),
    });
    const current = info(id);
    save(id, {
      ...outlinePatch(result, description),
      outlineProvider: provider,
      outlineDraft: "",
      ...(provider === "local"
        ? {
            state: "",
            ...(!current.tg && result.tg ? { tg: result.tg } : {}),
            ...(!current.mail && result.mail ? { mail: result.mail } : {}),
          }
        : {}),
    });
    if (provider === "local") return;
  }
  if (provider === "codex") autoHR(id);
  if (!company || company === new URL(job.jobUrl).hostname) {
    save(id, { state: "", error: "Укажите компанию для поиска." });
    return;
  }
  if (action === "salary-web") {
    save(id, {
      state: "Проверяю открытые источники",
      salaryNote: "",
      error: "",
    });
    const data = await localWeb(company, "salary", job.jobUrl);
    if (await unchanged()) saveSalary(id, data, "Веб · локальная модель");
    return;
  }
  if (provider === "local") {
    const j = schema.jobs;
    const rows = db
      .select({
        title: j.title,
        jobUrl: j.jobUrl,
        jobDescription: j.jobDescription,
        salary: j.salary,
        location: j.location,
      })
      .from(j)
      .where(and(privateDataScopeFilter(j), eq(j.employer, company)))
      .orderBy(desc(j.updatedAt))
      .all();
    const evidence = salaryEvidence(rows);
    save(id, {
      ...evidence,
      salaryNote: "Поиск по сохранённым вакансиям",
      ...(evidence.middle ? { middleSource: "Из базы" } : {}),
      ...(evidence.senior ? { seniorSource: "Из базы" } : {}),
      salaryAt: new Date().toISOString(),
      state: "",
      error: Object.keys(evidence).length
        ? ""
        : "В сохранённых вакансиях нет подтверждённых вилок с грейдом. Предыдущие данные сохранены.",
    });
    return;
  }
  const context = JSON.stringify({
    company,
    title,
    location: (await jobs.getJobById(id))?.location,
  });
  save(id, { state: "Ищу зарплаты Android", error: "" });
  const keys = ["middle", "senior"];
  let data: Info;
  try {
    data = await research(
      keys.flatMap((k) => [k, k + "Url"]),
      "Выполни веб-поиск. Для каждого результата верни точную публичную ссылку на источник в соответствующем поле Url. Без подтверждающего источника поле оставь пустым. " +
        "Найди отдельно зарплаты Middle и Senior Android именно в этой компании. Только данные с явным грейдом и платформой Android. Укажи валюту, период, регион, год и gross/net если известны, отметь самоотчёт. Не используй AI-оценки или рынок в целом." +
        " Данные: " +
        context,
      true,
    );
  } catch (err) {
    if (!(err instanceof ResearchError)) throw err;
    if (!(await unchanged())) return;
    save(id, {
      state: "Codex недоступен. Проверяю открытые источники локально",
      salaryNote: err.message,
    });
    try {
      const fallback = await localWeb(company, "salary", job.jobUrl);
      if (await unchanged())
        saveSalary(id, fallback, "Веб · локальная модель", err.message);
    } catch (failure) {
      save(id, {
        state: "",
        salaryNote:
          err.message +
          " " +
          (failure instanceof WebIssue
            ? failure.message
            : "Локальный поиск недоступен.") +
          " Предыдущие данные сохранены.",
      });
    }
    return;
  }
  if (await unchanged()) saveSalary(id, data, "Codex");
}
function saveSalary(id: string, data: Info, source: string, notice = "") {
  const patch: Info = { state: "", salaryAt: new Date().toISOString() };
  const missing = [];
  for (const key of ["middle", "senior"]) {
    const url = data[key + "Url"];
    if (
      !valid(url) ||
      !/[0-9]/.test(data[key] || "") ||
      !/(?:[₽€$£₸]|руб|тенге|RUB|USD|EUR|KZT)/i.test(data[key] || "")
    ) {
      missing.push(key);
      continue;
    }
    patch[key] = data[key];
    patch[key + "Url"] = url;
    patch[key + "Source"] = source;
  }
  patch.salaryNote = [
    notice,
    source + ".",
    missing.length
      ? "Нет новых подтверждённых данных для " +
        missing.join(", ") +
        ". Предыдущие значения сохранены."
      : "Оба грейда найдены.",
  ]
    .filter(Boolean)
    .join(" ");
  save(id, patch);
}
function launch(
  id: string,
  action: string,
  provider: Provider,
  source?: string,
) {
  if (active.has(id)) throw conflict("Обработка ещё идёт");
  save(id, { state: "Подготовка", error: "" });
  active.add(id);
  void run(id, action, provider, source)
    .catch(async (err) => {
      if (await jobs.getJobById(id))
        save(id, {
          state: "",
          error:
            err instanceof WebIssue || err instanceof ResearchError
              ? err.message
              : provider === "local"
                ? "Не удалось разобрать вакансию локально. Проверьте текст, режим агентов и модели."
                : "Ошибка Codex. Проверьте вход и повторите поиск.",
        });
    })
    .finally(() => {
      active.delete(id);
      if (provider === "codex") autoHR(id);
    })
    .catch(() => {});
}
const contact = z
  .object({
    name: z.string().trim().max(250),
    tg: z.string().trim().max(250),
    mail: z.string().trim().max(320),
  })
  .partial();
interviewsRouter.post("/", async (req, res) => {
  try {
    const input = contact
      .extend({
        outlineProvider: providerSchema,
        feedImport: z.boolean().optional(),
        feedSalary: z.string().max(250).optional(),
        title: z.string().trim().max(500).optional(),
        company: z.string().trim().max(250).optional(),
        url: z.string().trim().max(2000).refine(valid),
        description: z.string().trim().max(40000).optional(),
      })
      .parse(req.body);
    let { description } = input;
    const {
      url,
      title,
      company,
      outlineProvider,
      feedImport,
      feedSalary,
      name,
      tg,
      mail,
    } = input;
    const contacts = {
      ...(name !== undefined ? { name } : {}),
      ...(tg !== undefined ? { tg } : {}),
      ...(mail !== undefined ? { mail } : {}),
    };
    const jobUrl = normalize(url);
    const j = schema.jobs;
    const match = db
      .select({ id: j.id, url: j.jobUrl, status: j.status })
      .from(j)
      .where(privateDataScopeFilter(j))
      .all()
      .filter((row) => {
        try {
          return normalize(row.url) === jobUrl;
        } catch {
          return false;
        }
      });
    const existing = match.find((row) =>
      ["applied", "in_progress"].includes(row.status),
    );
    if (existing) return ok(res, { id: existing.id, duplicate: true });
    if (feedImport) {
      if (
        !/^https:\/\/(?:hh\.ru\/vacancy|career\.habr\.com\/vacancies)\/\d+$/.test(
          jobUrl,
        )
      )
        throw badRequest("Неизвестный адрес RSS");
      try {
        description = (await readVacancy(jobUrl, true)).description.slice(
          0,
          40000,
        );
      } catch (e) {
        throw unprocessableEntity(
          e instanceof Error && e.message === "expired"
            ? "Вакансия закрыта. Карточка не создана."
            : "Не удалось проверить страницу. Откройте оригинал и добавьте текст вручную через Add.",
        );
      }
    }
    const previous = match[0]
      ? await jobs.getJobById(match[0].id)
      : await jobs.getJobByUrl(jobUrl);
    if (
      previous &&
      (previous.appliedAt ||
        ["applied", "in_progress"].includes(previous.status) ||
        (await getStageEvents(previous.id)).length)
    )
      return ok(res, { id: previous.id, duplicate: true });
    if (previous?.status === "processing")
      throw conflict("Вакансия ещё обрабатывается");
    const job =
      previous ??
      (await jobs.createJob({
        source: "manual",
        jobUrl,
        title: title || "Новая вакансия",
        ...(feedImport && feedSalary ? { salary: feedSalary } : {}),
        employer: company || new URL(url).hostname,
        jobDescription: description,
      }));
    transitionStage(job.id, "created", Math.floor(Date.now() / 1000), {
      actor: "user",
      eventType: "status_update",
      eventLabel: "Создано",
    });
    if (previous && company)
      await jobs.updateJob(job.id, { employer: company });
    save(job.id, {
      ...contacts,
      ...(company ? { manualCompany: company } : {}),
    });
    const pending = previews.get(
      previewKey(url, description || "", outlineProvider),
    );
    if (pending) startHR(job.id, outlineProvider, pending);
    else if (outlineProvider === "codex" && (!contacts.tg || !contacts.mail))
      save(job.id, { hrQueued: "1" });
    if (previous && description && !previous.jobDescription)
      await jobs.updateJob(job.id, { jobDescription: description });
    launch(
      job.id,
      description || previous?.jobDescription ? "parse" : "read",
      outlineProvider,
    );
    return ok(res, { id: job.id, duplicate: false });
  } catch (e) {
    return fail(res, toAppError(e));
  }
});
interviewsRouter.get("/", (_req, res) => {
  try {
    const t = schema.stageEvents;
    const rows = db
      .select({
        id: t.applicationId,
        stage: t.toStage,
        latestEventAt: t.occurredAt,
      })
      .from(t)
      .where(privateDataScopeFilter(t))
      .orderBy(
        asc(initialCreationRank),
        asc(rejectionOrder),
        asc(t.occurredAt),
        expression`rowid ASC`,
      )
      .all();
    const visible = db
      .select({ id: schema.jobs.id, status: schema.jobs.status })
      .from(schema.jobs)
      .where(
        and(
          privateDataScopeFilter(schema.jobs),
          inArray(schema.jobs.status, ["applied", "in_progress"]),
        ),
      )
      .all();
    const cards = new Map(
      visible.map((j) => {
        const d = info(j.id);
        return [
          j.id,
          {
            contact:
              d.tg || d.mail
                ? { name: d.name, tg: d.tg, mail: d.mail, legacy: d.legacy }
                : undefined,
            pay: d.pay,
          },
        ];
      }),
    );
    const latest = new Map(rows.map((r) => [r.id, r]));
    return ok(
      res,
      Object.fromEntries(
        visible
          .map(
            (j) =>
              latest.get(j.id) ?? {
                id: j.id,
                stage: "applied",
                latestEventAt: null,
              },
          )
          .map((row) => [
            row.id,
            {
              ...cards.get(row.id),
              stage: row.stage,
              latestEventAt: row.latestEventAt,
              pending: active.has(row.id) || searching.has(row.id),
            },
          ]),
      ),
    );
  } catch (e) {
    return fail(res, toAppError(e));
  }
});
interviewsRouter.get("/rejections/history", (_req, res) => {
  try {
    const t = schema.stageEvents,
      j = schema.jobs;
    const rows = db
      .select({
        id: t.id,
        applicationId: t.applicationId,
        jobTitle: j.title,
        sourceUrl: j.jobUrl,
        employer: j.employer,
        occurredAt: t.occurredAt,
        metadata: t.metadata,
        fromStage: t.fromStage,
        toStage: t.toStage,
        title: t.title,
        groupId: t.groupId,
        outcome: t.outcome,
      })
      .from(t)
      .innerJoin(j, eq(t.applicationId, j.id))
      .where(
        and(
          privateDataScopeFilter(t),
          privateDataScopeFilter(j),
          eq(t.toStage, "closed"),
          eq(t.outcome, "rejected"),
        ),
      )
      .orderBy(desc(t.occurredAt))
      .all();
    const kind = rejectionKinds();
    return ok(
      res,
      rows.map(({ sourceUrl, ...r }) => ({
        ...r,
        kind: kind(r.id, sourceUrl, r.fromStage, r.metadata),
        archived: archived(r.occurredAt, r.metadata),
      })),
    );
  } catch (e) {
    return fail(res, toAppError(e));
  }
});
interviewsRouter.get("/:id", async (req, res) => {
  try {
    const job = await jobs.getJobById(req.params.id);
    if (!job) throw notFound("Вакансия не найдена");
    const details = info(job.id);
    const outlinePreview = preview(details, job.jobDescription || "");
    delete details.outlineDraft;
    if (
      details.outlineHash &&
      details.outlineHash !== fingerprint(job.jobDescription || "")
    ) {
      for (const key of [
        ...outlineFields,
        "summary",
        "outlineHash",
        "outlineProvider",
      ])
        delete details[key];
    }
    if (
      (details.hrState || details.hrQueued) &&
      !searching.has(job.id) &&
      !active.has(job.id)
    ) {
      details.hrState = "";
      details.hrQueued = "";
      details.hrError = "Поиск прерван. Повторите вручную.";
    }
    if (details.state && !active.has(job.id)) {
      details.state = "";
      details.error = "Обработка прервалась. Повторите вручную.";
    }
    return ok(res, {
      job,
      details,
      outlinePreview,
      events: await getStageEvents(job.id),
    });
  } catch (e) {
    return fail(res, toAppError(e));
  }
});
interviewsRouter.post("/:id", async (req, res) => {
  try {
    const job = await jobs.getJobById(req.params.id);
    if (!job) throw notFound("Вакансия не найдена");
    const {
      action,
      title,
      employer,
      jobDescription,
      confirmed,
      previewId,
      outlineProvider,
      previous,
      ...contacts
    } = contact
      .extend({
        confirmed: z.boolean().optional(),
        previewId: z.string().optional(),
        outlineProvider: providerSchema,
        previous: contact.optional(),
        action: z.enum([
          "save",
          "parse",
          "read",
          "salary",
          "salary-web",
          "hr-web",
          "hr",
          "structure",
          "apply-outline",
          "discard-outline",
        ]),
        title: z.string().trim().min(1).max(500).optional(),
        employer: z.string().trim().min(1).max(500).optional(),
        jobDescription: z.string().trim().max(40000).optional(),
      })
      .parse(req.body);
    if (action === "hr-web") {
      startHR(job.id, "local", undefined, true);
      return ok(res, { saved: true });
    }
    if (action === "hr") {
      startHR(job.id, outlineProvider);
      return ok(res, { saved: true });
    }
    const old = info(job.id);
    if (action === "apply-outline" || action === "discard-outline") {
      const draft = preview(old, job.jobDescription || "");
      if (active.has(job.id) || !draft || draft.id !== previewId)
        throw conflict("Предпросмотр устарел. Обновите карточку.");
      save(job.id, {
        ...(action === "apply-outline" ? draft.details : {}),
        outlineDraft: "",
      });
      return ok(res, { saved: true });
    }
    const fields = ["name", "tg", "mail"] as const;
    if (fields.some((k) => contacts[k] !== undefined)) {
      if (fields.some((k) => (old[k] || "") !== (previous?.[k] || "")))
        throw conflict("Контакты изменились. Откройте карточку заново.");
      if (
        fields.some(
          (k) =>
            (old.tg || old.mail || old[k]) &&
            contacts[k] !== undefined &&
            (old[k] || "") !== contacts[k],
        ) &&
        !confirmed
      )
        throw conflict("Подтвердите замену контактов");
    }
    if (
      active.has(job.id) &&
      (action !== "save" || title || employer || jobDescription !== undefined)
    )
      throw conflict("Обработка ещё идёт");
    if (employer) save(job.id, { manualCompany: employer });
    const edit = action === "save" ? jobDescription : undefined;
    if (title || employer || edit !== undefined) {
      await jobs.updateJob(job.id, { title, employer, jobDescription: edit });
      if (title || employer || edit !== job.jobDescription)
        save(job.id, { outlineDraft: "" });
    }
    save(job.id, {
      ...contacts,
      ...(fields.some((k) => contacts[k] !== undefined) ? { legacy: "" } : {}),
    });
    if (
      outlineProvider === "codex" &&
      (action === "parse" || action === "read") &&
      !old.tg &&
      !old.mail &&
      !searching.has(job.id)
    )
      save(job.id, { hrQueued: "1" });
    if (action !== "save")
      launch(
        job.id,
        action,
        outlineProvider,
        action === "parse" ? jobDescription : undefined,
      );
    return ok(res, { saved: true });
  } catch (e) {
    return fail(res, toAppError(e));
  }
});
