export function splitDescription(source: string) {
  const parts: string[] = [];
  let text = source.trim();
  while (text.length > 3800) {
    let end = Math.max(
      text.lastIndexOf("\n", 3800),
      text.lastIndexOf(". ", 3800) + 1,
    );
    if (end < 1800) end = 3800;
    parts.push(text.slice(0, end));
    text = text.slice(end).trimStart();
  }
  if (text) parts.push(text);
  return parts;
}
export function exactPay(value: string, source: string) {
  const compact = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const money = (s: string) =>
    /\d/.test(s) && /(?:[₽$€£]|руб|rub\b|usd\b|eur\b|kzt\b|тенге|₸)/i.test(s);
  const explicit = source
    .match(
      /(?:^|[\n.!?;])\s*(?:зарплата|заработная плата|оклад|salary|base salary)\s*[:—–-]?\s*((?:(?:от|до|from|up to)\s+)?[$€£₽]?\s*\d[^.!?;\n]{0,88})(?=[.!?;\n]|$)/iu,
    )?.[1]
    ?.trim();
  if (
    explicit &&
    money(explicit) &&
    !/@|https?:|бонус|преми|bonus/i.test(explicit)
  )
    return explicit;
  return money(value) && compact(source).includes(compact(value)) ? value : "";
}
