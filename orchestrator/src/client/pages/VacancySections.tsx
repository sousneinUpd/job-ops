import type { Job } from "@shared/types";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";

export type RecruiterContact = {
  legacy?: string;
  name?: string;
  tg?: string;
  mail?: string;
};
export function ContactLinks({ contact }: { contact: RecruiterContact }) {
  const tg =
    contact.tg?.trim().replace(/^(?:https?:\/\/)?t\.me\/|^@/i, "") || "";
  const email = contact.mail?.trim() || "";
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm [overflow-wrap:anywhere]">
      {contact.legacy && (
        <small className="w-full text-muted-foreground">
          Из заметок HR · связь с вакансией не подтверждена
        </small>
      )}
      {contact.name && <b>{contact.name}</b>}
      {tg &&
        (/^[a-z0-9_]{5,32}$/i.test(tg) ? (
          <a
            href={"https://t.me/" + tg}
            target="_blank"
            rel="noreferrer"
            className="text-primary underline"
          >
            @{tg}
          </a>
        ) : (
          contact.tg
        ))}
      {email &&
        (/^[\w.+-]+@[\w.-]+\.[a-z]+$/i.test(email) ? (
          <a href={"mailto:" + email} className="text-primary underline">
            {email}
          </a>
        ) : (
          email
        ))}
    </div>
  );
}
export function displaySalary(value?: string | null) {
  const s = value?.trim() || "";
  if (
    !s ||
    /^(?:не указан[аоы]?|неизвестно|n\/a|not specified|unknown|null|-)\.?$/i.test(
      s,
    )
  )
    return "";
  if (!/\d/.test(s) && /собеседован|обсужда|договорн/i.test(s))
    return "По договорённости";
  return s;
}
const keys = {
  about: "О компании",
  project: "О проекте",
  requiredStack: "Обязательный стек",
  optionalStack: "Желательный стек",
  otherStack: "Технологии проекта",
  conditions: "Условия работы",
  instructions: "Что важно для отклика",
};
export type OutlineProvider = "local" | "codex";
export function ProviderSelect({
  value,
  onChange,
  disabled,
}: {
  value: OutlineProvider;
  onChange: (value: OutlineProvider) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-muted-foreground">
      Разбор
      <select
        className="rounded-md border bg-background px-2 py-1 text-foreground"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as OutlineProvider)}
      >
        <option value="local">Локально</option>
        <option value="codex">Codex</option>
      </select>
    </label>
  );
}
export function VacancySections({
  job,
  d,
  run,
  provider,
  setProvider,
  preview,
}: {
  job: Job;
  d: Record<string, string>;
  run: () => void;
  provider: OutlineProvider;
  setProvider: (value: OutlineProvider) => void;
  preview?: boolean;
}) {
  const salary = displaySalary(d.pay) || displaySalary(job.salary);
  return (
    <section className="min-w-0 space-y-4 rounded-xl border bg-card p-4 text-sm leading-6">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <div>
          <h3 className="font-semibold text-xs text-muted-foreground uppercase tracking-wide">
            Зарплата
          </h3>
          <p
            className={
              salary
                ? "text-base font-semibold text-emerald-600 dark:text-emerald-400"
                : "text-muted-foreground"
            }
          >
            {salary || "Не указана"}
          </p>
        </div>
        {!preview && job.jobDescription && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="gap-1"
            disabled={!!d.state}
            onClick={run}
          >
            <FileText className="size-4" />
            {d.outlineHash ? "Обновить разделы" : "Разобрать по разделам"}
          </Button>
        )}
      </div>
      {!preview && (
        <ProviderSelect
          value={provider}
          onChange={setProvider}
          disabled={!!d.state}
        />
      )}
      {d.outlineHash || preview ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {Object.entries(keys).map(([k, label]) => {
            const value = d[k]?.trim();
            if (
              !value &&
              ["otherStack", "conditions", "instructions"].includes(k)
            )
              return null;
            const stack = k === "requiredStack" || k === "optionalStack";
            return (
              <section
                key={k}
                className={
                  stack
                    ? "rounded-lg bg-muted/50 p-3"
                    : "sm:col-span-2 border-t pt-3"
                }
              >
                <h4 className="font-semibold mb-1">{label}</h4>
                {value ? (
                  value.split(/\n+/).map((line) => (
                    <p key={line} className="text-foreground/90">
                      {line}
                    </p>
                  ))
                ) : (
                  <p className="text-muted-foreground">Не указано в вакансии</p>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <p className="whitespace-pre-line">
          {d.summary ||
            job.jobDescription
              ?.replace(/---+/g, "\n\n")
              .replace(/([.!?])\s+(?=[А-ЯA-Z])/g, "$1\n") ||
            "Описания пока нет"}
        </p>
      )}
    </section>
  );
}
