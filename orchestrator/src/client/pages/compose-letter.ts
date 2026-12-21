import type { PlanRow } from "@shared/application-plan";

const skills: [string, RegExp][] = [
  ["Compose", /\bcompose\b|компоуз/i],
  ["Kotlin Multiplatform", /\bkmp\b|multiplatform|мультиплатформ/i],
  ["offline-first", /offline|о[ф]{1,2}лайн|без сети/i],
  ["design systems", /ui[- ]?kit|design system|дизайн[- ]систем/i],
  ["Kotlin", /\bkotlin\b/i],
  ["Coroutines", /coroutines|корутин/i],
  ["refactoring", /refactor|рефактор/i],
  ["tests", /тест(ы|а|ов|ами|ир)|\b(test|testing|tests)\b/i],
  ["architecture", /архитектур|architecture/i],
  [
    "leadership",
    /leadership|led projects|ведени[ея] проект|вёл проект|руководил/i,
  ],
];
const russian: Record<string, string> = {
  "design systems": "дизайн-системы",
  tests: "тестирование",
  refactoring: "рефакторинг",
  architecture: "архитектура",
  leadership: "ведение проектов",
};
function interest(title: string, ru: boolean) {
  const clean = title
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/https?:\/\/\S+|@\S+/gi, " ");
  const platform = /\bandroid\b|андроид/i.test(clean)
    ? "Android"
    : /\bkmp\b|kotlin multiplatform/i.test(clean)
      ? "Kotlin Multiplatform"
      : /\bkotlin\b/i.test(clean)
        ? "Kotlin"
        : /\bmobile\b|мобильн/i.test(clean)
          ? "Mobile"
          : "";
  const engineer = /\bengineer\b|инженер/i.test(clean);
  const developer = /\b(?:developer|dev)\b|разработчик/i.test(clean);
  if (
    !platform ||
    !(developer || engineer) ||
    /\b(?:qa|ios|sdet|backend|tester)\b|тестировщик/i.test(clean)
  )
    return ru
      ? "Заинтересовала ваша вакансия."
      : "I’m interested in this role.";
  const levels = [
    [/\b(?:senior|sr)\b|сеньор|синьор|старший/i, "Senior"],
    [/\b(?:middle|mid)\b|мидл/i, "Middle"],
    [/\blead\b|ведущий|тимлид/i, "Lead"],
  ] as const;
  const found = levels.filter(([re]) => re.test(clean));
  const level = found.length === 1 ? found[0][1] : "";
  const role = [
    level,
    platform,
    engineer && !developer ? "Engineer" : "Developer",
  ]
    .filter(Boolean)
    .join(" ");
  return ru
    ? "Заинтересовала ваша вакансия " + role + "."
    : "I’m interested in your " + role + " role.";
}
export function composeLetter(
  row: PlanRow,
  language: "ru" | "en",
  base: string,
  ranked = "",
) {
  const ru = language === "ru";
  const [intro, ...facts] = base
    .split(/\n+|;\s*/)
    .map((s) => s.trim().replace(/^[•-]\s*/, ""))
    .filter(Boolean);
  const job = row.description?.trim() || row.title;
  const order = ranked
    .split("\n")
    .filter((s) => s.startsWith("• "))
    .map((s) => s.slice(2));
  const candidates = Array.from(new Set(facts))
    .map((fact) => {
      const matches = skills
        .filter(([, pattern]) => pattern.test(job) && pattern.test(fact))
        .map(([label]) => label);
      const i = order.indexOf(fact);
      return { fact, matches, score: matches.length * 5 + (i < 0 ? 0 : 3 - i) };
    })
    .sort((a, b) => b.score - a.score);
  const matched = candidates.filter((c) => c.matches.length);
  const selected = candidates.slice(0, Math.min(3, matched.length || 2));
  const topics = [...new Set(selected.flatMap((c) => c.matches))]
    .slice(0, 3)
    .map((s) => (ru ? (russian[s] ?? s) : s));
  const fit = topics.length
    ? ru
      ? "Для этой роли особенно пригодится мой опыт"
      : "My background matches your focus on"
    : null;
  return [
    [ru ? "Здравствуйте!" : "Hello!", interest(row.title, ru)].join("\n"),
    intro,
    [
      fit ? fit + (ru ? " — " : " ") + topics.join(", ") + "." : null,
      ...selected.map((c) => "• " + c.fact),
    ]
      .filter(Boolean)
      .join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}
