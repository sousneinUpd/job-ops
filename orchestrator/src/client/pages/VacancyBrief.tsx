import type { PlanRow } from "@shared/application-plan";

export function briefContent(row: PlanRow) {
  const clean = (value: string | undefined, limit: number) =>
    (value || "")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, limit);
  const description = (row.description || "").replace(/<[^>]*>/g, " ").trim();
  const parts = description
    .split(/(?:\n|\r|(?<=[.!?])\s+)/)
    .map((s) => s.trim())
    .filter(Boolean);
  const content = parts.filter(
    (s) => !/^(?:page title|job title|summary|https?:|@|#)/i.test(s),
  );
  const expectations =
    /^(?:требовани|ожидан|навыки|что (?:мы )?жд[её]м|мы жд[её]м|requirements|qualifications|you (?:have|will need))/i;
  const section =
    /^(?:условия|мы предлагаем|контакт|плюсом|будет плюсом|benefits|nice.to.have|задачи|обязанности|responsibilities)/i;
  function block(start: RegExp) {
    const index = content.findIndex((s) => start.test(s));
    if (index < 0) return "";
    const header = content[index];
    if (/:\s*\S/.test(header) || (!/:$/.test(header) && header.length > 24))
      return header;
    const lines: string[] = [];
    for (const s of content.slice(index + 1, index + 5)) {
      if (section.test(s) || expectations.test(s)) break;
      lines.push(s);
    }
    return lines.join(" ");
  }
  const requirement =
    block(expectations) ||
    content
      .filter((s) =>
        /опыт|знани[ея]|experience|proficien|years of|обязательно/i.test(s),
      )
      .slice(0, 2)
      .join(" ");
  const duties = block(
    /^(?:задачи|обязанности|responsibilities|что предстоит)/i,
  );
  const about = clean(
    row.project ||
      row.summary ||
      duties ||
      content.find((s) => !expectations.test(s)),
    280,
  );

  const required = clean(row.requiredStack || requirement, 350);
  const optional = clean(row.optionalStack, 180);
  return { about, required, optional };
}

export function VacancyBrief({ row }: { row: PlanRow }) {
  const { about, required, optional } = briefContent(row);
  return (
    <div className="space-y-2 text-sm">
      {about && (
        <section>
          <div className="font-medium">О вакансии</div>
          <p>{about}</p>
        </section>
      )}
      {(required || optional) && (
        <section>
          <div className="font-medium">Что ждут</div>
          {required && <p>{required}</p>}
          {optional && <p>Будет плюсом: {optional}</p>}
        </section>
      )}
    </div>
  );
}
