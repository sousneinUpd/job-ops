import type { Opportunity, VacancyCheck } from "@shared/discovery";
import { classifyWork } from "./work-conditions";

const excluded =
  /\b(?:except(?: for)?|excluding|must (?:live|reside|be based) outside(?: of)?|only outside|based outside|not (?:available )?(?:in|from)|cannot hire (?:in|from)) russia\b|\brussia (?:is )?(?:excluded|not supported)\b|(?:кроме|исключая|за исключением|вне) (?:рф|россии)|(?:из|в) (?:рф|россии) (?:нельзя|невозможно|не рассматриваем)|не (?:нанимаем|рассматриваем)(?: кандидатов)? из (?:рф|россии)/i;
const residency =
  /\bmust (?:currently )?(?:live|reside|be (?:based|located|resident|a resident)) (?:in|of) (?:the )?(?:eu|us|usa|uk|united states|canada|germany|poland|kazakhstan)\b(?! (?:or|and)\b)|(?:обязательно проживание|необходимо проживать) в (?:ес|сша|германии|польше|казахстане)/i;
const conditions =
  /\b(?:visa|work permit|work authori[sz]ation|right to work|must be (?:located|based)|residents? only|(?:eu|us|uk|emea|apac)[ -]only|except|excluding|outside|not worldwide|not remote worldwide|remote (?:emea|apac)|anywhere (?:in|within) (?!the world))\b|релокаци|разрешение на работу|только (?:для|резиденты)|не из рф|кроме|исключая/i;

export function regionEvidence(
  hit: Opportunity,
  liveText: string,
): Pick<VacancyCheck, "region" | "reason"> {
  const description = [liveText, hit.description].join("\n");
  const text = [liveText, hit.description, hit.title, hit.location]
    .map((value) => value.replace(/\s+/g, " "))
    .join("\n");
  if (excluded.test(text))
    return {
      region: "restricted",
      reason: "В условиях прямо исключена работа из РФ.",
    };
  if (residency.test(text))
    return {
      region: "restricted",
      reason: "Указано обязательное проживание в другом регионе.",
    };
  const globalLocation = /^(?:worldwide|anywhere|global)$/i.test(
    hit.location.trim(),
  );
  const domestic =
    hit.region === "ru" || /^(?:russia|россия|рф)$/i.test(hit.location.trim());
  // Apply the same location and contract checks to domestic and international listings.
  const work = classifyWork({
    ...hit,
    description,
    worldwide:
      domestic ||
      globalLocation ||
      hit.category === "worldwide" ||
      /работа из любой (?:страны|точки мира)/i.test(text),
  });
  if (
    work.category !== "worldwide" ||
    conditions.test(text) ||
    hit.category === "visa" ||
    hit.category === "contract"
  )
    return {
      region: "review",
      reason: "Уточните требования к месту работы и оформлению из РФ.",
    };
  if (domestic)
    return { region: "domestic", reason: "В источнике указан регион РФ." };
  if (globalLocation || /^(?:remote)?$/i.test(hit.location.trim()))
    return {
      region: "worldwide",
      reason: "Указана работа по всему миру. Уточните доступность из РФ.",
    };
  return {
    region: "review",
    reason: "Возможность работы из РФ не подтверждена.",
  };
}
