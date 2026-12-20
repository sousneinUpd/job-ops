export type RecipientDetails = Record<string, string>;

export function recipientReview(details: RecipientDetails, notes: string) {
  const email = (details.mail || "").trim();
  const telegram = (details.tg || "").trim().replace(/^@/, "");
  const noteEmail = notes.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i)?.[0] || "";
  const noteTelegram =
    notes.match(
      /^\s*(?:Telegram|Телеграм|ТГ)\s*:\s*@([a-z0-9_]{5,32})\s*$/im,
    )?.[1] || "";
  return {
    email,
    telegram,
    name: details.name || "",
    emailUrl:
      email && sameRecipient(details.email || "", email)
        ? details.emailUrl || ""
        : "",
    telegramUrl:
      telegram &&
      sameRecipient((details.telegram || "").replace(/^@/, ""), telegram)
        ? details.telegramUrl || ""
        : "",
    differs: Boolean(
      (noteEmail && noteEmail.toLowerCase() !== email.toLowerCase()) ||
        (noteTelegram && noteTelegram.toLowerCase() !== telegram.toLowerCase()),
    ),
  };
}

export function sameRecipient(saved: string, submitted: string) {
  return saved.trim().toLowerCase() === submitted.trim().toLowerCase();
}
