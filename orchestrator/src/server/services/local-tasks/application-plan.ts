import { badRequest } from "@infra/errors";
import type { PlanInput, PlanResult, PlanRow } from "@shared/application-plan";
import { z } from "zod";
import { publicPosting } from "../position-check";

const id = z.string().trim().min(1).max(200);
const unique = (values: string[]) => new Set(values).size === values.length;
export const optionsSchema = z
  .object({ ids: z.array(id).min(1).max(50).refine(unique) })
  .strict();
const schema = z
  .object({
    mode: z.enum(["manual", "auto"]),
    market: z.enum(["ru", "international"]),
    language: z.enum(["ru", "en"]),
    cvId: z.string().uuid().optional(),
    items: z
      .array(
        z
          .object({
            id,
            editKey: z.string().min(1).max(200).optional(),
            addresses: z
              .object({
                email: z.string().max(254).optional(),
                telegram: z.string().max(80).optional(),
                hh: z.string().max(2000).optional(),
                site: z.string().max(2000).optional(),
              })
              .strict()
              .optional(),
            cvId: z.string().uuid().optional(),
            channels: z
              .array(z.enum(["telegram", "email", "hh", "site"]))
              .min(1)
              .max(4)
              .refine(unique),
            draft: z.string().trim().max(12000),
          })
          .strict(),
      )
      .min(1)
      .max(50)
      .refine((rows) => unique(rows.map((r) => r.id))),
  })
  .strict();
export function parsePlan(value: unknown): PlanInput {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw badRequest("Проверьте вакансии, текст и выбранные каналы.");
  return parsed.data;
}
export function destinations(input: {
  jobUrl: string;
  applicationLink: string | null;
  tg?: string;
  mail?: string;
}) {
  const result: PlanRow["channels"] = {};
  const handle = (input.tg || "")
    .trim()
    .replace(/^(?:https:\/\/t\.me\/|@)/i, "")
    .replace(/\/$/, "");
  if (/^[a-z][a-z0-9_]{4,31}$/i.test(handle) && !/bot$/i.test(handle))
    result.telegram = "@" + handle;
  const mail = (input.mail || "").trim();
  if (
    z.string().email().max(254).safeParse(mail).success &&
    !/^no-?reply@/i.test(mail)
  )
    result.email = mail;
  for (const link of [input.applicationLink, input.jobUrl]) {
    const url = link && publicPosting(link);
    if (!url) continue;
    if (/(^|\.)hh\.ru$/i.test(new URL(url).hostname)) result.hh ??= url;
    else result.site ??= url;
  }
  return result;
}
export function previewRow(
  row: PlanRow,
  item: PlanInput["items"][number],
  cv: PlanResult["rows"][number]["cv"],
  mode: PlanInput["mode"],
): PlanResult["rows"][number] {
  const issues: string[] = row.warning ? [row.warning] : [];
  const channels: PlanRow["channels"] = {};
  if (!cv)
    issues.push(
      "Нет подходящего PDF. Проверьте рынок и язык в библиотеке резюме.",
    );
  if (!item.draft.trim()) issues.push("Добавьте текст отклика.");
  for (const key of item.channels) {
    const address = row.channels[key];
    if (!address) {
      issues.push("Нет адресата для канала " + key + ". Обновите карточку.");
      continue;
    }
    channels[key] = address;
    if (key === "telegram" && mode === "auto")
      issues.push("Telegram требует ручной отправки.");
    if (key === "site" || key === "hh")
      issues.push(
        (key === "hh" ? "hh.ru" : "Сайт") +
          ": проверьте форму вручную. Неизвестные поля и CAPTCHA требуют вашего участия.",
      );
    if (mode === "auto" && key === "email")
      issues.push("Для автоматической отправки нужен подтверждённый адрес HR.");
  }
  return {
    id: row.id,
    title: row.title,
    company: row.company,
    draft: item.draft,
    channels,
    cv,
    issues,
  };
}
