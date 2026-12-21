import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { badRequest, serviceUnavailable, upstreamError } from "@infra/errors";
import { db } from "@server/db";
import { getPostApplicationIntegration } from "@server/repositories/post-application-integrations";
import { chooseLocalApplicationResume } from "@server/services/ghostwriter-context";
import { resolveGmailAccessToken } from "@server/services/post-application/ingestion/gmail-api";
import { getPrivateDataScope } from "@server/tenancy/private-scope";
import type { Job } from "@shared/types";
import nodemailer from "nodemailer";
import { pdfDisposition, validPdfName } from "./local-tasks/cv-filename";
import { createCvLibrary } from "./local-tasks/cv-library";

const sendScope = "https://www.googleapis.com/auth/gmail.send";

function base64Lines(value: Buffer): string {
  return (
    value
      .toString("base64")
      .match(/.{1,76}/g)
      ?.join("\r\n") ?? ""
  );
}

export function encodeApplicationEmail(input: {
  to: string;
  subject: string;
  body: string;
  attachmentName: string;
  pdf: Buffer;
}): string {
  if (
    !/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(input.to) ||
    !validPdfName(input.attachmentName)
  ) {
    throw badRequest("Invalid application recipient or attachment name.");
  }

  const boundary = randomUUID();
  const subject = Array.from(input.subject)
    .reduce<string[]>((parts, char) => {
      const previous = parts.at(-1);
      if (!previous || Buffer.byteLength(previous + char) > 42)
        parts.push(char);
      else parts[parts.length - 1] = previous + char;
      return parts;
    }, [])
    .map((text) => "=?UTF-8?B?" + Buffer.from(text).toString("base64") + "?=")
    .join("\r\n ");
  const mime = [
    "To: " + input.to,
    "Subject: " + subject,
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="' + boundary + '"',
    "",
    "--" + boundary,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(Buffer.from(input.body)),
    "--" + boundary,
    "Content-Type: application/pdf",
    "Content-Disposition: " +
      pdfDisposition(input.attachmentName, "attachment"),
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(input.pdf),
    "--" + boundary + "--",
    "",
  ].join("\r\n");
  return Buffer.from(mime).toString("base64url");
}

type ApplicationTransport =
  | { kind: "smtp"; email: string; password: string; recipient: string }
  | { kind: "oauth"; accessToken: string };

export async function prepareGmailApplication(
  job: Job,
  input: {
    to: string;
    subject: string;
    body: string;
  },
  selected?: { pdf: Buffer; attachmentName: string },
) {
  const email = process.env.JOBOPS_GMAIL_SMTP_EMAIL?.trim();
  const password = process.env.JOBOPS_GMAIL_SMTP_PASSWORD?.trim();
  let transport: ApplicationTransport;
  if (email && password) {
    transport = { kind: "smtp", email, password, recipient: input.to };
  } else {
    const integration = await getPostApplicationIntegration("gmail", "default");
    const credentials = integration?.credentials;
    const scope =
      typeof credentials?.scope === "string" ? credentials.scope : "";
    if (
      typeof credentials?.refreshToken !== "string" ||
      !scope.split(/\s+/).includes(sendScope)
    ) {
      throw serviceUnavailable(
        "Подключите Gmail локально через Connect JobOps Gmail.cmd или через Tracking Inbox.",
      );
    }
    const auth = await resolveGmailAccessToken({
      refreshToken: credentials.refreshToken,
    });
    if (!auth.accessToken) throw serviceUnavailable("Gmail не выдал токен.");
    transport = { kind: "oauth", accessToken: auth.accessToken };
  }

  if (selected) {
    const raw = encodeApplicationEmail({ ...input, ...selected });
    return { raw, transport, attachmentName: selected.attachmentName };
  }
  const resume = chooseLocalApplicationResume(job);
  if (!resume) throw badRequest("Не настроено резюме для этой вакансии.");
  const { tenantId, userId } = getPrivateDataScope();
  const configured = userId
    ? createCvLibrary(db.$client).configuredName(
        { tenant: tenantId, user: userId, profile: "default" },
        resume.language === "Russian" ? "ru" : "en",
      )
    : undefined;
  const attachmentName = configured ?? basename(resume.path);
  const pdf = await readFile(resume.path).catch(() => {
    throw badRequest("Не удалось прочитать выбранный PDF.");
  });
  const raw = encodeApplicationEmail({ ...input, attachmentName, pdf });
  return { raw, transport, attachmentName };
}

export async function sendPreparedGmailApplication(
  raw: string,
  transport: ApplicationTransport,
) {
  if (transport.kind === "smtp") {
    const client = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: transport.email, pass: transport.password },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    const messageId = "<" + randomUUID() + "@jobops.local>";
    try {
      const reply = await client.sendMail({
        envelope: { from: transport.email, to: transport.recipient },
        raw: Buffer.concat([
          Buffer.from(
            "From: " +
              transport.email +
              "\r\nMessage-ID: " +
              messageId +
              "\r\nDate: " +
              new Date().toUTCString() +
              "\r\n",
          ),
          Buffer.from(raw, "base64url"),
        ]),
      });
      if (!reply.accepted.length)
        throw upstreamError("Gmail SMTP не принял письмо.");
      return { id: messageId };
    } catch {
      throw upstreamError(
        "Нет подтверждения отправки Gmail SMTP. Проверьте папку «Отправленные».",
      );
    }
  }

  const response = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + transport.accessToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(25_000),
    },
  );
  if (!response.ok)
    throw upstreamError(
      "Gmail не подтвердил отправку. HTTP " + response.status,
    );
  const result: { id?: string; threadId?: string } = await response.json();
  if (!result.id) throw upstreamError("Gmail не вернул ID письма.");
  return { id: result.id, threadId: result.threadId };
}
