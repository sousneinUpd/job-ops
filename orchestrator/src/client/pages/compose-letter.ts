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
  const subject = [row.title, row.company].filter(Boolean).join(" · ");
  const fit = topics.length
    ? ru
      ? "Для этой роли особенно пригодится мой опыт"
      : "My background matches your focus on"
    : null;
  return [
    ru ? "Здравствуйте!" : "Hello!",
    intro,
    ru
      ? "Откликаюсь на вакансию «" + subject + "»."
      : "I’m applying for the " + row.title + " role at " + row.company + ".",
    fit ? fit + (ru ? " — " : " ") + topics.join(", ") + "." : null,
    ...selected.map((c) => "• " + c.fact),
  ]
    .filter(Boolean)
    .join("\n");
}
