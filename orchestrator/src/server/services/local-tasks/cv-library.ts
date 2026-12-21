import { createHash, randomUUID } from "node:crypto";
import { badRequest, conflict, notFound } from "@infra/errors";
import type Database from "better-sqlite3";
import { z } from "zod";
import { validPdfName } from "./cv-filename";

type Owner = { tenant: string; user: string; profile: string };
const target = {
  market: z.enum(["ru", "international"]),
  language: z.enum(["ru", "en"]),
};
const selection = z
  .object({ ...target, company: z.string().trim().min(1).max(200) })
  .strict();
const maxBytes = 5 * 1024 * 1024;
const upload = z
  .object({
    ...target,
    title: z.string().trim().min(1).max(80),
    description: z.string().trim().max(500).default(""),
    family: z.string().uuid().optional(),
    pdf: z.string().max(Math.ceil(maxBytes / 3) * 4),
  })
  .strict();
type Criteria = z.infer<typeof selection>;
type CvVersion = Omit<z.infer<typeof upload>, "pdf" | "family"> & {
  id: string;
  family: string;
  version: number;
  createdAt: string;
};
const scope = "tenant=@tenant AND user=@user AND profile=@profile";
const columns = "id,family,version,title,description,market,language,createdAt";

function decode(value: string) {
  const bytes = Buffer.from(value, "base64");
  if (
    bytes.length > maxBytes ||
    bytes.toString("base64") !== value ||
    !/^%PDF-\d\.\d/.test(bytes.subarray(0, 8).toString("latin1")) ||
    !/%%EOF\s*$/.test(bytes.subarray(-1024).toString("latin1")) ||
    !bytes.includes("startxref") ||
    !bytes.includes("/Root")
  )
    throw badRequest("Нужен PDF до 5 МБ с корректной структурой.");
  return bytes;
}

export function createCvLibrary(db: Database.Database) {
  db.exec(`
CREATE TABLE IF NOT EXISTS local_cv_names(
 tenant TEXT NOT NULL,user TEXT NOT NULL,profile TEXT NOT NULL,language TEXT NOT NULL,
 stem TEXT NOT NULL, PRIMARY KEY(tenant,user,profile,language));
 CREATE TABLE IF NOT EXISTS local_cv_versions(
 tenant TEXT NOT NULL,user TEXT NOT NULL,profile TEXT NOT NULL,
 id TEXT PRIMARY KEY,family TEXT NOT NULL,version INTEGER NOT NULL,
 title TEXT NOT NULL,description TEXT NOT NULL,market TEXT NOT NULL,language TEXT NOT NULL,
 createdAt TEXT NOT NULL,pdf BLOB NOT NULL,
 UNIQUE(tenant,user,profile,family,version));
 CREATE TABLE IF NOT EXISTS local_cv_pins(
 tenant TEXT NOT NULL,user TEXT NOT NULL,profile TEXT NOT NULL,
 attempt TEXT NOT NULL,company TEXT NOT NULL,market TEXT NOT NULL,language TEXT NOT NULL,
 cv TEXT NOT NULL REFERENCES local_cv_versions(id),
 PRIMARY KEY(tenant,user,profile,attempt));
 CREATE INDEX IF NOT EXISTS local_cv_company ON local_cv_pins(tenant,user,profile,company,market,language);
 `);
  const latest = db.prepare(
    `SELECT ${columns} FROM local_cv_versions WHERE ${scope} AND family=@family ORDER BY version DESC LIMIT 1`,
  );
  const byId = db.prepare(
    `SELECT ${columns} FROM local_cv_versions WHERE ${scope} AND id=@id`,
  );
  const add = db.transaction(
    (
      owner: Owner,
      fields: Omit<z.infer<typeof upload>, "pdf">,
      pdf: Buffer,
    ) => {
      const old = fields.family
        ? (latest.get({ ...owner, family: fields.family }) as
            | CvVersion
            | undefined)
        : undefined;
      if (fields.family && !old) throw notFound("Вариант резюме не найден");
      if (
        old &&
        (old.market !== fields.market || old.language !== fields.language)
      )
        throw conflict(
          "Для другого рынка или языка создайте отдельный вариант.",
        );
      const result: CvVersion = {
        ...fields,
        id: randomUUID(),
        family: old?.family ?? randomUUID(),
        version: (old?.version ?? 0) + 1,
        createdAt: new Date().toISOString(),
      };
      db.prepare(`INSERT INTO local_cv_versions (tenant,user,profile,${columns},pdf)
 VALUES (@tenant,@user,@profile,@id,@family,@version,@title,@description,@market,@language,@createdAt,@pdf)`).run(
        { ...owner, ...result, pdf },
      );
      return result;
    },
  );
  function choose(
    owner: Owner,
    input: Criteria,
    attempt?: string,
  ): CvVersion | null {
    const parsed = selection.safeParse(input);
    if (!parsed.success) throw badRequest("Укажите компанию, рынок и язык.");
    const company = parsed.data.company
      .normalize("NFKC")
      .toLowerCase()
      .replace(/\s+/gu, " ");
    const params = { ...owner, ...parsed.data, company };
    if (attempt) {
      const pin = db
        .prepare(
          `SELECT cv,company,market,language FROM local_cv_pins WHERE ${scope} AND attempt=@attempt`,
        )
        .get({ ...owner, attempt }) as (Criteria & { cv: string }) | undefined;
      if (pin) {
        if (
          pin.company !== company ||
          pin.market !== params.market ||
          pin.language !== params.language
        )
          throw conflict("Попытка уже привязана к другому выбору.");
        return (
          (byId.get({ ...owner, id: pin.cv }) as CvVersion | undefined) ?? null
        );
      }
    }
    // Keep the company's variant even when more variants join the experiment.
    const prior = db
      .prepare(`SELECT family FROM local_cv_versions WHERE ${scope} AND id=(
 SELECT cv FROM local_cv_pins WHERE ${scope} AND company=@company AND market=@market AND language=@language LIMIT 1)`)
      .get(params) as { family: string } | undefined;
    let family = prior?.family;
    if (!family) {
      const choices = db
        .prepare(
          `SELECT DISTINCT family FROM local_cv_versions WHERE ${scope} AND market=@market AND language=@language ORDER BY family`,
        )
        .all(params) as { family: string }[];
      if (!choices.length) return null;
      const bucket = createHash("sha256")
        .update(company)
        .digest()
        .readUInt32BE();
      family = choices[bucket % choices.length].family;
    }
    const cv = latest.get({ ...owner, family }) as CvVersion;
    if (attempt)
      db.prepare(`INSERT INTO local_cv_pins(tenant,user,profile,attempt,company,market,language,cv)
 VALUES(@tenant,@user,@profile,@attempt,@company,@market,@language,@cv)`).run({
        ...params,
        attempt,
        cv: cv.id,
      });
    return cv;
  }
  const pin = db.transaction(
    (owner: Owner, attempt: string, input: Criteria) => {
      if (!attempt.trim() || attempt.length > 200)
        throw badRequest("Нужен идентификатор попытки");
      return choose(owner, input, attempt);
    },
  );
  function configuredName(owner: Owner, language: string) {
    const stem = db
      .prepare(
        "SELECT stem FROM local_cv_names WHERE " +
          scope +
          " AND language=@language",
      )
      .pluck()
      .get({ ...owner, language });
    if (typeof stem !== "string") return undefined;
    const name = stem + ".pdf";
    if (!validPdfName(name)) throw badRequest("Проверьте имя файла резюме.");
    return name;
  }
  return {
    add(owner: Owner, input: unknown) {
      const parsed = upload.safeParse(input);
      if (!parsed.success)
        throw badRequest("Проверьте поля и размер PDF (до 5 МБ).");
      const { pdf, ...fields } = parsed.data;
      return add.immediate(owner, fields, decode(pdf));
    },
    list(owner: Owner) {
      return db
        .prepare(
          `SELECT ${columns} FROM local_cv_versions WHERE ${scope} ORDER BY rowid DESC`,
        )
        .all(owner) as CvVersion[];
    },
    attachmentName(owner: Owner, id: string) {
      const cv = db
        .prepare(
          "SELECT language,version FROM local_cv_versions WHERE " +
            scope +
            " AND id=@id",
        )
        .get({ ...owner, id }) as
        | { language: string; version: number }
        | undefined;
      if (!cv) throw notFound("Резюме не найдено");
      return (
        configuredName(owner, cv.language) ?? "Resume-v" + cv.version + ".pdf"
      );
    },
    configuredName,
    file(owner: Owner, id: string) {
      return (
        (
          db
            .prepare(
              `SELECT pdf FROM local_cv_versions WHERE ${scope} AND id=@id`,
            )
            .get({ ...owner, id }) as { pdf: Buffer } | undefined
        )?.pdf ?? null
      );
    },
    preview(owner: Owner, input: Criteria) {
      return choose(owner, input);
    },
    pin: pin.immediate,
  };
}
