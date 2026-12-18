import { JSDOM } from "jsdom";
import { z } from "zod";
import { exactPay } from "./local-tasks/card-source";
import { fetchManualJobPage } from "./manualJobPage";
import { readableText } from "./vacancy-text";

const hiring =
  /(?:\bhr\b|рекрутер|recruiter|recruitment|отклик|резюме|для связи|пишите|send (?:your )?cv|apply (?:at|via|to)|hiring|контактное лицо)/iu;
const mailbox =
  /^(?:hr|recruit(?:ment|ing)?|jobs?|careers?|hiring|talent|resume|rabota|vacancy|cv)(?:[._+-]|@)/i;
export function explicitContacts(source: string, url: string, footer = false) {
  let telegram = "",
    email = "";
  const host = new URL(url).hostname;
  const lines = source.split(/\n+/);
  for (const [index, line] of lines.entries()) {
    const label = lines[index - 1]?.trim() || "";
    const context =
      hiring.test(line) || (label.length < 70 && hiring.test(label));
    if (
      /поддержк|техпомощ|support|подпиш|наш канал|не (?:пиш|присыл)|no applications/i.test(
        line,
      )
    )
      continue;
    for (const match of line.matchAll(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi)) {
      const value = match[0];
      if (
        !z.string().email().safeParse(value).success ||
        /^(?:support|privacy|info|no-?reply|press|abuse)@/i.test(value)
      )
        continue;
      if (
        footer &&
        (!mailbox.test(value) ||
          !("." + host).endsWith("." + value.split("@")[1].toLowerCase()))
      )
        continue;
      if (context || mailbox.test(value)) email ||= value;
    }
    if (!footer && context) {
      const handle =
        /(?:^|[\s(:])(?:@|(?:https?:\/\/)?t\.me\/)([a-z][a-z0-9_]{4,31})(?=$|[\s),.;!?])/i.exec(
          line,
        )?.[1];
      if (handle && !/bot$/i.test(handle)) telegram ||= "@" + handle;
    }
  }
  return {
    telegram,
    email,
    telegramUrl: telegram ? url : "",
    emailUrl: email ? url : "",
  };
}
export async function localContacts(url: string, text: string) {
  const found = explicitContacts(text, url);
  if (found.email && found.telegram) return found;
  const u = new URL(url);
  if (/(^|\.)(linkedin\.com|indeed\..+|t\.me)$/i.test(u.hostname)) return found;
  try {
    const raw = await fetchManualJobPage(
      url,
      AbortSignal.timeout(15000),
      "contacts",
    );
    const doc = JSDOM.fragment(raw);
    for (const link of doc.querySelectorAll("a[href]")) {
      const target = link.getAttribute("href") || "";
      if (/^(?:mailto:|https?:\/\/t\.me\/)/i.test(target))
        link.append(" " + target.replace(/^mailto:/i, "").split("?")[0] + " ");
    }
    const footer = Array.from(
      doc.querySelectorAll("footer"),
      readableText,
    ).join("\n");
    doc.querySelectorAll("nav,footer,aside,header").forEach((n) => {
      n.remove();
    });
    const root = doc.ownerDocument.createElement("div");
    root.append(doc);
    const details = explicitContacts(
      readableText(
        root.querySelector('[data-qa="vacancy-description"],main,article') ||
          root,
      ),
      url,
    );
    if (!found.telegram && details.telegram) {
      found.telegram = details.telegram;
      found.telegramUrl = url;
    }
    if (!found.email) {
      found.email = details.email || explicitContacts(footer, url, true).email;
      if (found.email) found.emailUrl = url;
    }
  } catch (e) {
    if (!text.trim() && !found.telegram && !found.email) throw e;
  }
  return found;
}

type Row = {
  title: string;
  jobUrl: string;
  salary: string | null;
  jobDescription: string | null;
  location: string | null;
};
export function salaryEvidence(rows: Row[]) {
  const result: Record<string, string> = {};
  for (const row of rows) {
    if (!/^https?:\/\//i.test(row.jobUrl) || !URL.canParse(row.jobUrl))
      continue;
    const t = row.title.toLowerCase();
    if (
      !/android|андроид/.test(t) ||
      /junior|lead|стаж[её]р|тестиров|\bqa\b|менеджер|manager/.test(t)
    )
      continue;
    const middle = /\b(?:middle|mid(?:-level)?)\b|мид[д]?л/.test(t);
    const senior = /\b(?:senior|sr)\b|сеньор|синьор/.test(t);
    if (middle === senior) continue;
    const key = middle ? "middle" : "senior";
    if (result[key]) continue;
    const pay = exactPay(row.salary || "", row.jobDescription || "");
    if (!pay || pay.length > 150 || /https?:|@|\n/.test(pay)) continue;
    result[key] = [pay, row.location].filter(Boolean).join(" · ");
    result[key + "Url"] = row.jobUrl;
  }
  return result;
}
