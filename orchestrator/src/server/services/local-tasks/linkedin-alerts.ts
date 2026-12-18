import type { Opportunity } from "@shared/discovery";
import { ImapFlow } from "imapflow";
import { JSDOM, VirtualConsole } from "jsdom";
import PostalMime from "postal-mime";

const senders = [
  "jobalerts-noreply@linkedin.com",
  "jobs-noreply@linkedin.com",
  "jobs-listings@linkedin.com",
  "jobs@linkedin.com",
];
export function alertLinks(html: string): Opportunity[] {
  const doc = new JSDOM(html, { virtualConsole: new VirtualConsole() });
  try {
    const results = new Map<string, Opportunity>();
    for (const a of doc.window.document.querySelectorAll("a[href]")) {
      const href = a.getAttribute("href") || "";
      const id = href.match(
        /^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/?#]*-)?(\d+)(?:[/?#]|$)/i,
      )?.[1];
      const title = (a.textContent || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 250);
      if (!id || !/(?:android|kmp|mobile|kotlin)/i.test(title)) continue;
      const url = "https://www.linkedin.com/jobs/view/" + id;
      results.set(url, {
        source: "LinkedIn",
        duplicate: false,
        company: "",
        title,
        url,
        description: "",
        location: "",
        category: "review",
        reason: "Из уведомления LinkedIn. Условия нужно сверить с оригиналом.",
      });
    }
    return [...results.values()];
  } finally {
    doc.window.close();
  }
}

export async function readAlerts(signal: AbortSignal) {
  const user = process.env.JOBOPS_GMAIL_SMTP_EMAIL?.trim(),
    pass = process.env.JOBOPS_GMAIL_SMTP_PASSWORD?.trim();
  if (!user || !pass) throw Error("mail-unavailable");
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user, pass },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 8000,
    socketTimeout: 10000,
  });
  const close = () => client.close();
  client.on("error", close);
  signal.throwIfAborted();
  signal.addEventListener("abort", close, { once: true });
  try {
    await client.connect();
    await client.mailboxOpen("INBOX", { readOnly: true });
    const ids = await client.search(
      {
        since: new Date(Date.now() - 14 * 86400000),
        or: senders.map((from) => ({ from })),
      },
      { uid: true },
    );
    if (!ids) throw Error("search-failed");
    const hits: Opportunity[] = [];
    for (const uid of ids.slice(-20)) {
      signal.throwIfAborted();
      const message = await client.fetchOne(
        uid,
        { source: { maxLength: 512000 }, envelope: true },
        { uid: true },
      );
      if (
        !message ||
        !message.source ||
        !senders.includes(
          message.envelope?.from?.[0]?.address?.toLowerCase() || "",
        )
      )
        continue;
      const email = await PostalMime.parse(message.source);
      if (email.html) hits.push(...alertLinks(email.html));
    }
    return hits;
  } finally {
    signal.removeEventListener("abort", close);
    client.close();
  }
}
