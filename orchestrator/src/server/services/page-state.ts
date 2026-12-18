import { JSDOM } from "jsdom";
import { readableText } from "./vacancy-text";

const blocked =
  /^(?:just a moment|access denied|проверка браузера|подтвердите,? что вы не робот|verify (?:that )?you are human|captcha|sign in to continue|войдите,? чтобы продолжить)/iu;
const loading =
  /^(?:данные не были загружены|загрузка(?: данных| вакансии)?|ид[её]т загрузка|подождите|loading(?: job| vacancy| details)?|please wait|failed to load(?: data)?|не удалось загрузить данные|(?:please )?(?:enable|turn on) javascript|you need to enable javascript|для работы сайта необходимо включить javascript)(?:[.!…\s]|$)/iu;
export function pageState(html: string) {
  if (!html.trim()) return "loading";
  const doc = JSDOM.fragment(html);
  const title = doc.querySelector("title")?.textContent?.trim() || "";
  doc.querySelectorAll("title,header,footer,nav,aside").forEach((n) => {
    n.remove();
  });
  const root = doc.ownerDocument.createElement("div");
  root.append(doc);
  const target = root.querySelector("main,[role=main],article") || root;
  const text = readableText(target).trim();
  if (
    blocked.test(title) ||
    blocked.test(text) ||
    (!text && root.querySelector('iframe[src*="captcha"],.g-recaptcha'))
  )
    return "blocked";
  if (
    [...root.querySelectorAll('script[type="application/ld+json"]')].some(
      (s) => {
        try {
          const obj = JSON.parse(s.textContent || "");
          return [obj]
            .flat()
            .flatMap((v) => v?.["@graph"] || v)
            .some(
              (v) =>
                [v?.["@type"]].flat().includes("JobPosting") &&
                typeof v.description === "string" &&
                v.description.trim().length > 60,
            );
        } catch {
          return false;
        }
      },
    )
  )
    return "ready";
  if (
    !text ||
    (text.length < 500 && loading.test(text)) ||
    (text.length < 120 &&
      root.querySelector(
        '[aria-busy="true"],.skeleton,.spinner,[role=progressbar]',
      ))
  )
    return "loading";
  return "ready";
}
