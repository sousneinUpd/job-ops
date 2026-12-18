import type { Bucket, Report } from "@shared/availability";
import type { PositionResult } from "./position-check";

export function groupChecks<T extends { companyId: string }>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.companyId);
    if (group) group.push(row);
    else groups.set(row.companyId, [row]);
  }
  return groups;
}
type Entry = {
  link: string;
  title: string;
  confirmed: string;
  category: string | null;
  position: PositionResult | null;
};
export function companyBucket(
  r: Entry & {
    bucket: Bucket;
    mode: string;
    stage: string;
    historic: boolean;
    review: boolean;
    report: Report | null;
    hold: unknown;
  },
): Bucket {
  if (r.historic) return "empty";
  const closed =
    !!r.confirmed || r.category === "vacancy" || r.position?.state === "closed";
  if (
    r.mode === "withdrawn" ||
    r.mode === "freeze" ||
    r.mode === "board" ||
    (!r.review && r.category !== "vacancy" && r.stage !== "applied")
  )
    return r.bucket;
  if (!r.hold && r.report?.state === "empty") return "empty";
  if (r.mode === "matching") return "matching";
  // A confirmed closure is not silence, even when the employer search is incomplete.
  if (closed) return r.report?.state === "open" ? "matching" : "empty";
  return r.review ? "silent" : r.bucket;
}

// Each company gets one catalogue search. A verified live link ends the scan.
// Check remaining distinct URLs only if the catalogue didn't find an opening.
export async function scanCompany<T extends Entry>(
  rows: T[],
  publicLink: (s: string) => string,
  inspect: (r: T) => Promise<PositionResult>,
  catalog: () => Promise<Report>,
  force: boolean,
): Promise<Report> {
  const links = new Map<string, T>();
  for (const row of [...rows].sort(
    (a, b) =>
      Number(b.position?.state === "open") -
      Number(a.position?.state === "open"),
  )) {
    if (
      row.confirmed ||
      row.category === "vacancy" ||
      row.position?.state === "closed"
    )
      continue;
    const url = publicLink(row.link);
    if (url && !links.has(url)) links.set(url, row);
  }
  let unresolved = false;
  async function check(row: T): Promise<Report | null> {
    const saved = row.position;
    const p =
      !force && saved && Date.now() - Date.parse(saved.checked) < 86400000
        ? saved
        : await inspect(row);
    if (p.state === "unknown") unresolved = true;
    if (p.state !== "open") return null;
    return {
      state: "open",
      links: [publicLink(row.link)],
      note: row.title,
      checked: p.checked,
    };
  }
  const [first, ...rest] = links.values();
  if (first) {
    const live = await check(first);
    if (live) return live;
  }
  const result = await catalog();
  if (result.state === "open") return result;
  for (const row of rest) {
    const live = await check(row);
    if (live) return live;
  }
  if (unresolved && result.state === "empty")
    return {
      ...result,
      state: "unknown",
      note: "Не удалось подтвердить закрытие всех известных публикаций.",
    };
  return result;
}
