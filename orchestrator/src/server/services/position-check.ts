import { JSDOM, VirtualConsole } from "jsdom";
import { research } from "./interview-research";
import { fetchManualJobPage } from "./manualJobPage";
export type PositionResult = {
  state: "open" | "closed" | "unknown";
  url: string;
  note: string;
  checked: string;
};
export function publicPosting(raw: string) {
  try {
    const u = new URL(raw);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      !u.hostname.includes(".") ||
      /^(?:\d+\.|\[)|(?:^|\.)(?:google\.com|gmail\.com|t\.me|telegram\.org|outlook\.com|mail\.ru|mail\.yandex\.ru|linkedin\.com|indeed\.com|localhost|local)$/i.test(
        u.hostname,
      ) ||
      u.pathname === "/" ||
      /\/(?:resume|login|account|inbox|negotiations)(?:\/|$)/i.test(u.pathname)
    )
      return "";
    if (
      /(^|\.)hh\.ru$/.test(u.hostname) &&
      !/^\/vacancy\/\d+\/?$/.test(u.pathname)
    )
      return "";
    u.hash = "";
    for (const k of [...u.searchParams.keys()])
      if (/^(utm_|hhtm|token|key|auth|session)/i.test(k))
        u.searchParams.delete(k);
    return u.href;
  } catch {
    return "";
  }
}
export function inspectPosting(html: string, url: string): PositionResult {
  const checked = new Date().toISOString();
  const result = (state: PositionResult["state"], note: string) => ({
    state,
    note,
    url,
    checked,
  });
  const dom = new JSDOM(html, { virtualConsole: new VirtualConsole() });
  try {
    const d = dom.window.document;
    const dates: string[] = [];
    for (const node of d.querySelectorAll(
      'script[type="application/ld+json"]',
    )) {
      try {
        const o = JSON.parse(node.textContent || "");
        for (const item of [o].flat().flatMap((v) => v?.["@graph"] || v))
          if (item?.["@type"] === "JobPosting" && item.validThrough)
            dates.push(item.validThrough);
      } catch {}
    }
    d.querySelectorAll(
      "script,style,svg,footer,nav,noscript,aside,[hidden],template",
    ).forEach((n) => {
      n.remove();
    });
    const text = (d.body.textContent || "").replace(/\s+/g, " ").slice(0, 6000);
    if (
      /captcha|access denied|just a moment|проверка браузера|вы не робот|подтвердите, что вы не робот/i.test(
        d.title + " " + text.slice(0, 350),
      )
    )
      return result("unknown", "Площадка ограничила доступ");
    const archived = text.match(
      /(?:вакансия (?:находится )?)?в архиве с \d{1,2} [а-яё]+ \d{4}|вакансия (?:находится )?в архиве|вакансия (?:уже )?(?:закрыта|снята с публикации|неактуальна)|отклики на неё больше не принимаются|this (?:job|position|vacancy) (?:was removed|has (?:expired|been filled)|is (?:closed|no longer available))|no longer accepting applications/i,
    );
    const active =
      (!!d.querySelector('form input[type="file"]') &&
        /submit application/i.test(d.body.textContent || "")) ||
      !!d.querySelector(
        '[data-qa="vacancy-response-link-top"],[data-qa="vacancy-response-link-bottom"]',
      ) ||
      [
        ...d.querySelectorAll("button:not([disabled]),a[href],[role=button]"),
      ].some((n) =>
        /^(откликнуться|отправить резюме|apply now|apply for this job|apply)$/i.test(
          n.textContent?.trim() || "",
        ),
      );
    if (archived && !active) return result("closed", archived[0]);
    if (dates.length === 1 && Date.parse(dates[0]) < Date.now() && !active)
      return result("closed", "Истёк срок публикации на сайте");
    if (
      active &&
      !archived &&
      d.querySelector('h1,h2,[data-qa="vacancy-title"]')
    )
      return result("open", "На странице доступен отклик");
    return result("unknown", "Нет однозначного статуса на странице");
  } finally {
    dom.window.close();
  }
}
export async function inspectPosition(row: {
  link: string;
  name: string;
  title: string;
}): Promise<PositionResult> {
  const url = publicPosting(row.link);
  const unknown = (note: string, link = url): PositionResult => ({
    state: "unknown",
    url: link,
    note,
    checked: new Date().toISOString(),
  });
  if (url) {
    try {
      return inspectPosting(
        await fetchManualJobPage(url, AbortSignal.timeout(16000)),
        url,
      );
    } catch {
      return unknown("Страница недоступна. Закрытие не подтверждено");
    }
  }
  if (/не указана|без названия|не указано/i.test(row.name + " " + row.title))
    return unknown("Нет прямой ссылки или названия для поиска");
  try {
    const hit = await research(
      ["url"],
      "Найди публичную ссылку работодателя, HH или Хабр Карьеры на эту конкретную позицию по точному названию и компании. Архив допустим. Не подбирай аналоги. При неоднозначности оставь пусто. " +
        JSON.stringify({
          company: row.name.slice(0, 100),
          title: row.title.slice(0, 150),
        }),
      true,
    );
    const candidate = publicPosting(hit.url);
    if (candidate)
      return unknown(
        "Возможное совпадение. Нужна сверка с исходной вакансией",
        candidate,
      );
  } catch {
    return unknown("Поиск недоступен. Исходной ссылки нет");
  }
  return unknown("Исходной ссылки нет, точная публикация не найдена");
}
