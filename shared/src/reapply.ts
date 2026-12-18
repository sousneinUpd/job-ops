export function isoDay(time: number) {
  const d = new Date(time);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function plusMonths(day: string, months: number) {
  const [year, month, date] = day.split("-").map(Number);
  const last = new Date(year, month + months, 0).getDate();
  return isoDay(
    new Date(year, month - 1 + months, Math.min(date, last)).getTime(),
  );
}
export function remaining(today: string, until: string) {
  if (until <= today) return until === today ? "Сегодня" : "Срок прошёл";
  const a = new Date(today),
    b = new Date(until);
  let m =
    (b.getUTCFullYear() - a.getUTCFullYear()) * 12 +
    b.getUTCMonth() -
    a.getUTCMonth();
  if (plusMonths(today, m) > until) m--;
  const days = Math.round(
    (Date.parse(until) - Date.parse(plusMonths(today, m))) / 86400000,
  );
  return [m ? m + " мес." : "", days ? days + " дн." : ""]
    .filter(Boolean)
    .join(" ");
}
export type VacancyHit = { url: string; title: string; verified: boolean };
export type FollowUp = {
  id: string;
  jobId: string;
  title: string;
  company: string;
  url: string;
  rejected: string;
  months: number;
  due: string;
  shownAt: string | null;
  reactedAt: string | null;
  reaction: string | null;
  checkedAt: string | null;
  results: VacancyHit[];
  error: string;
  pending: boolean;
};
