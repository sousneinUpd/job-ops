import { createHash, randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { badRequest, conflict, forbidden, notFound } from "@infra/errors";
import { asyncRoute, ok } from "@infra/http";
import { db } from "@server/db";
import * as jobs from "@server/repositories/jobs";
import { getStageEvents } from "@server/services/applicationTracking";
import { extractPdfText } from "@server/services/document-text-extraction";
import { chooseLocalApplicationResume } from "@server/services/ghostwriter-context";
import { dispatch } from "@server/services/local-tasks/application-delivery";
import {
  destinations,
  optionsSchema,
  parsePlan,
  previewRow,
} from "@server/services/local-tasks/application-plan";
import { createCvLibrary } from "@server/services/local-tasks/cv-library";
import {
  type Identity,
  ledger,
} from "@server/services/local-tasks/delivery-ledger";
import { installedModels } from "@server/services/local-tasks/model-engine";
import { modelChoices } from "@server/services/local-tasks/model-settings";
import { answerQuestions } from "@server/services/local-tasks/questions";
import {
  copyResumeFile,
  localClipboardAllowed,
} from "@server/services/local-tasks/telegram-clipboard";
import { jobKey } from "@shared/android-profile";
import {
  deliveredChannels,
  type PlanChannel,
  type PlanInput,
  type PlanRow,
} from "@shared/application-plan";
import { employerKey } from "@shared/availability";
import { Router } from "express";
import { z } from "zod";
import { interviewInfo } from "./interviews";

const schemaSql = `CREATE TABLE IF NOT EXISTS local_letter_profiles (
 tenant TEXT NOT NULL,user TEXT NOT NULL,profile TEXT NOT NULL,
 language TEXT NOT NULL,facts TEXT NOT NULL,
 PRIMARY KEY(tenant,user,profile,language))`;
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

async function options(ids: string[], identity: Identity) {
  const log = ledger(identity);
  const seen = new Set<string>();
  let company = "";
  const rows: PlanRow[] = [];
  for (const id of ids) {
    const job = await jobs.getJobById(id);
    if (!job) throw notFound("Вакансия не найдена.");
    const event = (await getStageEvents(id)).at(-1);
    const saved = log.read(id);
    if (
      !event ||
      !(
        (event.toStage === "created" &&
          job.status === "in_progress" &&
          !job.appliedAt) ||
        (saved && event.toStage === "applied")
      )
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
    if (saved) {
      for (const [key, value] of Object.entries(saved.channels))
        channels[key as PlanChannel] = value;
      for (const channel of deliveredChannels(saved)) delete channels[channel];
    }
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
      saved: saved ?? undefined,
      description: job.jobDescription?.slice(0, 4600),
      summary: details.summary?.slice(0, 600),
      project: details.project?.slice(0, 900),
      requiredStack: details.requiredStack?.slice(0, 900),
      optionalStack: details.optionalStack?.slice(0, 500),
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

async function evaluate(identity: Identity, input: PlanInput) {
  const { rows, company } = await options(
    input.items.map((item) => item.id),
    identity,
  );
  const library = createCvLibrary(db.$client);
  const { market, language } = input;
  const variants = library
    .list(identity)
    .filter((v) => v.market === market && v.language === language);
  const result = rows.map((row, i) => {
    const item = input.items[i];
    if (item.editKey)
      ledger(identity).checkEdit(row.id, item.channels, item.editKey);
    if (
      row.saved &&
      !item.editKey &&
      Object.values(row.saved.status).includes("sent")
    )
      throw conflict("Откройте сохранённый отклик для добавления канала.");
    if (item.addresses) {
      for (const channel of item.channels) {
        const address = item.addresses[channel];
        if (address === undefined) continue;
        const valid = destinations({
          jobUrl: channel === "hh" || channel === "site" ? address : "",
          applicationLink: null,
          tg: channel === "telegram" ? address : undefined,
          mail: channel === "email" ? address : undefined,
        })[channel];
        if (!valid || valid !== address)
          throw badRequest(
            "Проверьте адрес канала. Для Telegram укажите @username, для сайта — прямую HTTPS-ссылку.",
          );
        row.channels[channel] = valid;
      }
    }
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

  return result;
}
const fingerprint = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
const confirmSchema = z
  .object({
    id: z.string().min(1),
    channel: z.enum(["telegram", "hh", "site"]),
    revision: z.string().uuid().optional(),
    confirm: z.literal(true),
  })
  .strict();
const dispatchSchema = z
  .object({
    input: z.unknown(),
    review: z.string().uuid(),
    confirm: z.literal(true),
  })
  .strict();
export function planRouter(
  owner: () => Identity,
  ready: (identity: Identity) => boolean,
) {
  const router = Router();
  const reviews = new Map<string, { expires: number; hash: string }>();
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });
  router.post(
    "/questions",
    asyncRoute(async (req, res) => {
      const parsed = z
        .object({
          id: z.string().min(1).max(200),
          cvId: z.string().uuid(),
          questions: z.string().trim().min(1).max(2000),
        })
        .strict()
        .safeParse(req.body);
      if (!parsed.success)
        throw badRequest("Вставьте вопросы длиной до 2000 символов.");
      const identity = owner();
      const { id, cvId, questions } = parsed.data;
      const saved = ledger(identity).read(id);
      if (!saved || saved.cv.id !== cvId)
        throw conflict("Отклик изменился. Откройте его заново.");
      const job = await jobs.getJobById(id);
      if (!job) throw notFound("Вакансия не найдена.");
      const library = createCvLibrary(db.$client);
      const cv = library.list(identity).find((v) => v.id === cvId);
      const file = library.file(identity, cvId);
      if (!cv || !file) throw notFound("Резюме не найдено.");
      if (!ready(identity))
        throw conflict("Возобновите работу локальных агентов.");
      const installed = installedModels();
      const model = modelChoices(identity, installed).letter;
      if (!installed.includes(model))
        throw conflict(
          "Выберите установленную локальную модель для сопроводительных писем.",
        );
      db.$client.exec(schemaSql);
      const background = db.$client
        .prepare(
          "SELECT facts FROM local_letter_profiles WHERE tenant=@tenant AND user=@user AND profile=@profile AND language=@language",
        )
        .pluck()
        .get({ ...identity, language: cv.language });
      const facts = typeof background === "string" ? background : "";
      const resume = await extractPdfText(file).catch(() => "");
      if (!resume.trim() && !facts.trim())
        throw conflict(
          "Не удалось прочитать PDF. Добавьте информацию о себе в разделе резюме.",
        );
      ok(
        res,
        await answerQuestions(model, {
          questions,
          language: cv.language,
          resume,
          facts,
          vacancy: [job.title, job.employer, job.jobDescription].join("\n"),
        }),
      );
    }),
  );
  router.get(
    "/background",
    asyncRoute(async (_req, res) => {
      const identity = owner();
      db.$client.exec(schemaSql);
      const rows = db.$client
        .prepare(
          "SELECT language,facts FROM local_letter_profiles WHERE tenant=@tenant AND user=@user AND profile=@profile",
        )
        .all(identity) as { language: string; facts: string }[];
      ok(res, Object.fromEntries(rows.map((r) => [r.language, r.facts])));
    }),
  );
  router.post(
    "/background",
    asyncRoute(async (req, res) => {
      const identity = owner();
      const parsed = z
        .object({
          language: z.enum(["ru", "en"]),
          facts: z.string().trim().min(1).max(1200),
        })
        .strict()
        .safeParse(req.body);
      if (!parsed.success)
        throw badRequest("Укажите краткое представление и достижения.");
      db.$client.exec(schemaSql);
      db.$client
        .prepare(
          "INSERT INTO local_letter_profiles (tenant,user,profile,language,facts) VALUES (@tenant,@user,@profile,@language,@facts) ON CONFLICT(tenant,user,profile,language) DO UPDATE SET facts=excluded.facts",
        )
        .run({ ...identity, ...parsed.data });
      ok(res, parsed.data);
    }),
  );
  router.post(
    "/import-resume",
    asyncRoute(async (req, res) => {
      const identity = owner();
      const parsed = z
        .object({ id: z.string().min(1), language: z.enum(["ru", "en"]) })
        .strict()
        .safeParse(req.body);
      if (!parsed.success) throw badRequest("Укажите вакансию и язык.");
      const { id, language } = parsed.data;
      const job = await jobs.getJobById(id);
      // Reuse the local profile restriction. Never accept a path from the browser.
      if (!job || !chooseLocalApplicationResume(job))
        throw notFound(
          "Нет настроенного файла для этого профиля. Загрузите PDF вручную.",
        );
      const ru = language === "ru";
      const configured = ru
        ? process.env.JOBOPS_LOCAL_RU_CV
        : process.env.JOBOPS_LOCAL_EN_CV;
      if (!configured || !configured.toLowerCase().endsWith(".pdf"))
        throw notFound("Не настроен PDF.");
      const library = createCvLibrary(db.$client);
      const market = ru ? "ru" : "international";
      const exists = () =>
        library
          .list(identity)
          .some((item) => item.market === market && item.language === language);
      if (exists())
        throw conflict(
          "Для этого языка уже есть резюме. Выберите его в библиотеке.",
        );
      let path = configured;
      if (
        process.platform === "win32" &&
        process.env.USERPROFILE &&
        !(await stat(path).catch(() => null))
      )
        path = join(process.env.USERPROFILE, "Desktop", basename(configured));
      const file = await stat(path).catch(() => null);
      if (!file?.isFile() || file.size > 5242880)
        throw notFound(
          "Файл не найден или больше 5 МБ. Загрузите PDF вручную.",
        );
      const pdf = await readFile(path).catch(() => null);
      if (!pdf || exists())
        throw conflict("Проверьте доступность файла и обновите библиотеку.");
      ok(
        res,
        library.add(identity, {
          title: basename(path).slice(0, 80),
          market,
          language,
          pdf: pdf.toString("base64"),
        }),
      );
    }),
  );
  router.post(
    "/options",
    asyncRoute(async (req, res) => {
      const identity = owner();
      const parsed = optionsSchema.safeParse(req.body);
      if (!parsed.success)
        throw badRequest("Выберите от одной до 50 разных вакансий.");
      ok(res, (await options(parsed.data.ids, identity)).rows);
    }),
  );
  router.post(
    "/preview",
    asyncRoute(async (req, res) => {
      const identity = owner();
      const input = parsePlan(req.body);

      const rows = await evaluate(identity, input);
      const review = randomUUID();
      for (const [key, value] of reviews)
        if (value.expires < Date.now() || reviews.size >= 300)
          reviews.delete(key);
      reviews.set(review, {
        expires: Date.now() + 600000,
        hash: fingerprint({ identity, input, rows }),
      });
      ok(res, { rows, review });
    }),
  );
  router.get(
    "/history/:id",
    asyncRoute(async (req, res) => {
      const identity = owner();
      const id = String(req.params.id);
      if (!(await jobs.getJobById(id))) throw notFound();
      ok(res, ledger(identity).read(id));
    }),
  );
  router.post(
    "/telegram-pdf",
    asyncRoute(async (req, res) => {
      const identity = owner();
      if (
        !localClipboardAllowed(
          req.socket.remoteAddress,
          req.headers.origin,
          req.socket.localPort,
        ) ||
        req.get("X-JobOps-Action") !== "copy-pdf"
      )
        throw forbidden("Копирование доступно в локальном JobOps для Windows.");
      const parsed = z
        .object({ id: z.string().min(1).max(200), cvId: z.string().uuid() })
        .strict()
        .safeParse(req.body);
      if (!parsed.success) throw badRequest("Проверьте выбранное резюме.");
      const { id, cvId } = parsed.data;
      const saved = ledger(identity).read(id);
      if (!saved || saved.status.telegram !== "manual" || saved.cv.id !== cvId)
        throw conflict("Черновик Telegram изменился. Откройте отклик заново.");
      const library = createCvLibrary(db.$client);
      const file = library.file(identity, cvId);
      if (!file) throw notFound("Резюме не найдено");
      await copyResumeFile(file, library.attachmentName(identity, cvId));
      ok(res, { copied: true });
    }),
  );
  router.post(
    "/confirm",
    asyncRoute(async (req, res) => {
      const identity = owner();
      const parsed = confirmSchema.safeParse(req.body);
      if (!parsed.success) throw badRequest("Подтвердите ручную отправку.");
      const { id, channel } = parsed.data;
      if (!(await jobs.getJobById(id))) throw notFound();
      ok(
        res,
        ledger(identity).confirm(id, channel, undefined, parsed.data.revision),
      );
    }),
  );
  const submitPlan = (saveOnly: boolean) =>
    asyncRoute(async (req, res) => {
      const identity = owner();
      const parsed = dispatchSchema.safeParse(req.body);
      if (!parsed.success) throw badRequest("Подтвердите проверенный план.");
      const input = parsePlan(parsed.data.input);
      if (input.mode !== "manual")
        throw badRequest("Авторежим доступен только для проверки.");
      const check = reviews.get(parsed.data.review);
      if (!check || check.expires < Date.now())
        throw conflict("Проверка устарела. Сформируйте план заново.");

      if (!saveOnly && !ready(identity))
        throw conflict("Агенты приостановлены.");
      const rows = await evaluate(identity, input);
      if (
        check.hash !== fingerprint({ identity, input, rows }) ||
        !reviews.delete(parsed.data.review)
      )
        throw conflict("План изменился. Повторите проверку.");
      if (saveOnly) {
        const [row] = rows;
        if (
          rows.length !== 1 ||
          !row?.cv ||
          !row.draft.trim() ||
          Object.keys(row.channels).length !== input.items[0].channels.length
        )
          throw badRequest("Выберите резюме, каналы и заполните письмо.");
        const { id, title, company, cv, channels, draft } = row;
        const log = ledger(identity);
        log.reserve(
          {
            id,
            title,
            company,
            cv,
            channels,
            draft,
            status: Object.fromEntries(
              Object.keys(channels).map((key) => [key, "manual"]),
            ),
            note: "Черновик сохранён без отправки.",
          },
          input.items[0].editKey,
        );
        return ok(res, { rows: [log.read(id)] });
      }
      const result = await dispatch(
        identity,
        rows,
        async (row) => {
          const item = input.items.find((i) => i.id === row.id);
          if (!item) throw conflict("План изменился.");
          const [latest] = await evaluate(identity, {
            ...input,
            items: [item],
          });
          if (fingerprint(latest) !== fingerprint(row))
            throw conflict("План изменился. Повторите проверку.");
        },
        () => ready(identity),
        new Map(
          input.items.flatMap((item) =>
            item.editKey ? [[item.id, item.editKey] as const] : [],
          ),
        ),
      );
      ok(res, { rows: result });
    });
  router.post("/save", submitPlan(true));
  router.post("/dispatch", submitPlan(false));
  return router;
}
