import { plusMonths } from "./reapply";
export type Bucket =
  | "withdrawn"
  | "board"
  | "silent"
  | "empty"
  | "matching"
  | "freeze";
export type Report = {
  state: "open" | "empty" | "unknown";
  links: string[];
  note: string;
  checked: string;
};
export function employerKey(name: string, id: string) {
  const key = name
    .trim()
    .toLowerCase()
    .replace(/^(?:ооо|пао|ао|зао|оао)\s+/, "")
    .replace(/[^\p{L}\d]/gu, "");
  if (
    !key ||
    key.includes("неуказана") ||
    (/^(?:новая вакансия|неизвестно|unknown|(?:[\w-]+\.)+[a-z]{2,})$/i.test(
      name.trim(),
    ) &&
      !/^(?:сбер|мтс банк)\.\s*it$/i.test(name.trim()))
  )
    return "unknown:" + id;
  const aliases: Record<string, string> = {
    сберit: "сбер",
    сберит: "сбер",
    сбербанк: "сбер",
    sber: "сбер",
    sberbank: "сбер",
    sberhealth: "сберздоровье",
    тбанкитразработка: "тбанк",
    ozonbank: "озонбанк",
    alfabank: "альфабанк",
    мтсбанкит: "мтсбанк",
    мтсбанкit: "мтсбанк",
    альфабанкitнаправлениеицифровойбизнес: "альфабанк",
    ozonбанк: "озонбанк",
    rwbwildberriesruss: "rwb",
  };
  return Object.hasOwn(aliases, key) ? aliases[key] : key;
}
export function bucket(
  stage: string,
  date: string,
  today: string,
  manual: string,
  report?: Report,
): Bucket {
  if (manual === "withdrawn") return "withdrawn";
  if (stage === "closed") return "board";
  if (manual === "silent" && stage === "applied") return "silent";
  if (manual === "freeze" || manual === "matching") return manual;
  if (
    manual === "board" ||
    stage !== "applied" ||
    !date ||
    plusMonths(date, 1) > today
  )
    return "board";
  return report?.state === "empty" ? "empty" : "silent";
}
function https(s: string) {
  try {
    const u = new URL(s);
    return u.protocol === "https:" &&
      u.hostname.includes(".") &&
      !u.username &&
      !u.password &&
      !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[)/i.test(
        u.hostname,
      )
      ? u
      : undefined;
  } catch {
    return undefined;
  }
}
export function classify(
  data: Record<string, string>,
  checked: string,
): Report {
  const career = https(data.career),
    hh = https(data.hh),
    habr = https(data.habr),
    hit = https(data.hit);
  const sources = [
    career && !/(^|\.)(hh\.ru|habr\.com|linkedin\.com)$/.test(career.hostname)
      ? career
      : null,
    hh && /(^|\.)hh\.ru$/.test(hh.hostname) ? hh : null,
    habr?.hostname === "career.habr.com" ? habr : null,
  ].filter((v): v is URL => !!v && v.pathname.length > 1);
  const open =
    data.result === "open" &&
    hit &&
    hit.pathname.length > 1 &&
    /android|андроид|kmp|multiplatform/i.test(data.title);
  const state = open
    ? "open"
    : data.result === "empty" &&
        sources.length === 3 &&
        data.complete === "yes" &&
        !data.hit &&
        !!data.note
      ? "empty"
      : "unknown";
  return {
    checked,
    state,
    links: [
      ...new Set([
        ...(open && hit ? [hit.href] : []),
        ...sources.map((u) => u.href),
      ]),
    ],
    note: (open ? data.title : data.note || "Недостаточно данных").slice(
      0,
      350,
    ),
  };
}
type Attempt = {
  job: { id: string; employer: string };
  stage: string;
  latestEventAt: number | null;
};
export function companyCases<T extends Attempt>(
  cards: T[],
  section: (c: T) => Bucket,
  open: (c: T) => boolean,
  companyId?: (c: T) => string | undefined,
) {
  const groups = new Map<string, T[]>();
  for (const c of cards) {
    const key = companyId?.(c) ?? employerKey(c.job.employer, c.job.id);
    const list = groups.get(key);
    if (list) list.push(c);
    else groups.set(key, [c]);
  }
  const rank = (c: T) => {
    const b = section(c);
    if (b === "board")
      return (
        (
          {
            offer: 0,
            onsite: 1,
            technical_interview: 2,
            assessment: 2,
            hiring_manager_screen: 3,
            recruiter_screen: 3,
            applied: 4,
            created: 5,
            closed: 9,
          } as Record<string, number>
        )[c.stage] ?? 5
      );
    return { matching: 6, freeze: 7, silent: 8, withdrawn: 10, empty: 11 }[b];
  };
  const cases = new Map<string, T[]>(),
    primary: T[] = [];
  for (const items of groups.values()) {
    items.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        Number(open(b)) - Number(open(a)) ||
        (b.latestEventAt ?? 0) - (a.latestEventAt ?? 0) ||
        a.job.id.localeCompare(b.job.id),
    );
    primary.push(items[0]);
    for (const c of items) cases.set(c.job.id, items);
  }
  return { primary, cases };
}
export function freezesCompany(
  stage: string,
  reason: string,
  code?: string | null,
  renewing = false,
) {
  if (code === "position_only") return false;
  if (code === "company_failure") return true;
  if (
    /закры[тл]|нет (?:открытых )?(?:ваканс|позиц)|друг(?:ого|ому|им) кандидат|выбор в пользу|замороз|фриз найма|бюджет|вилк|position closed|another candidate/i.test(
      reason,
    )
  )
    return false;
  if (
    renewing &&
    ["recruiter_screen", "hiring_manager_screen", "onsite"].includes(stage)
  )
    return true;
  if (
    ["recruiter_screen", "hiring_manager_screen"].includes(stage) &&
    /опыт|experience/i.test(reason)
  )
    return false;
  const technical = ["technical_interview", "assessment"].includes(stage);
  const failed =
    ["recruiter_screen", "hiring_manager_screen", "onsite"].includes(stage) &&
    /не прош[её]л|не хват|недостаточ|не справ|провал|слаб|не подош[её]л|не соответств|завал|failed/i.test(
      reason,
    );
  return technical || failed;
}
