import { employerKey, type Report } from "@shared/availability";
import { readVacancy } from "./interview-research";
export async function verifyHit(
  report: Report,
  key: string,
  read = readVacancy,
): Promise<Report> {
  if (report.state !== "open") return report;
  const [url, ...sources] = report.links;
  try {
    const page = await read(url, true);
    const host = new URL(url).hostname;
    const employer = page.company
      ? employerKey(page.company, "") === key
      : !/(^|\.)(hh\.ru|habr\.com|linkedin\.com)$/.test(host) &&
        sources.some((s) => new URL(s).hostname === host);
    if (
      page.active &&
      employer &&
      /android|андроид|kmp|multiplatform/i.test(page.title) &&
      !/junior|intern|стаж[её]р|тестировщик|\bqa\b/i.test(page.title)
    )
      return { ...report, note: page.title.slice(0, 200) };
  } catch (e) {
    if (e instanceof Error && e.message === "expired")
      return {
        ...report,
        links: sources,
        state: "unknown",
        note: "Найденная вакансия закрыта. Наличие других позиций не подтверждено.",
      };
  }
  return {
    ...report,
    state: "unknown",
    note:
      "Открытость позиции не подтверждена. Проверьте ссылку вручную. " +
      report.note,
  };
}
