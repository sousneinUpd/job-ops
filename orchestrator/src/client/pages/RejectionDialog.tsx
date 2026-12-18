import { freezesCompany } from "@shared/availability";
import type {
  ApplicationStage,
  StageEvent,
  StageEventMetadata,
} from "@shared/types";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import * as api from "../api";
import { fetchApi } from "../api/core";

const stages = {
  created: "Создано",
  applied: "Отклик",
  recruiter_screen: "HR call",
  technical_interview: "Техэтап",
  onsite: "Финал",
  offer: "Оффер",
};
type Phase = keyof typeof stages;
function phase(s?: ApplicationStage | null): Phase | undefined {
  if (s === "assessment") return "technical_interview";
  if (s === "hiring_manager_screen") return "recruiter_screen";
  if (s && s !== "closed") return s;
}
function stageOf(ev: StageEvent) {
  return ev.metadata?.rejectionStage || phase(ev.fromStage);
}
export function rejectionLabel(ev: StageEvent) {
  const s = stageOf(ev);
  return s ? "Отказ после этапа «" + stages[s] + "»" : "Отказ";
}
export type RejectionTarget = {
  id: string;
  title: string;
  from: ApplicationStage | null;
  event?: StageEvent;
  note?: string;
  date?: string;
};
export function RejectionEditor({
  target,
  close,
  refresh,
}: {
  target: RejectionTarget;
  close: () => void;
  refresh: () => Promise<unknown>;
}) {
  const { id, event, from } = target;
  const [stage, setStage] = useState(event ? stageOf(event) : phase(from));
  const [note, setNote] = useState(event?.metadata?.note ?? target.note ?? "");
  const [date, setDate] = useState(() => {
    if (event?.metadata?.reasonCode === "undated_history") return "";
    const d = event
      ? new Date(event.occurredAt * 1000)
      : target.date
        ? new Date(target.date)
        : new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 19);
  });
  const original = event?.metadata?.reasonCode;
  const [rule, setRule] = useState(
    original === "company_failure" || original === "position_only"
      ? original
      : "auto",
  );
  const [saving, setSaving] = useState(false);
  async function save() {
    const occurredAt = Math.floor(Date.parse(date) / 1000);
    if (saving || !stage) return;
    if (
      !Number.isFinite(occurredAt) ||
      occurredAt <= 0 ||
      occurredAt > Date.now() / 1000
    ) {
      toast.error("Укажите дату отказа не позднее текущего момента");
      return;
    }
    setSaving(true);
    const metadata: StageEventMetadata = {
      ...event?.metadata,
      reasonCode:
        rule !== "auto"
          ? rule
          : original === "undated_history"
            ? "manual_date"
            : original === "position_only" || original === "company_failure"
              ? null
              : original,
      actor: "user",
      eventType: "status_update",
      eventLabel: "Отказ после этапа «" + stages[stage] + "»",
      rejectionStage: stage,
      note: note.trim() || null,
    };
    try {
      if (event)
        await api.updateJobStageEvent(id, event.id, { metadata, occurredAt });
      else
        await api.transitionJobStage(id, {
          toStage: "closed",
          outcome: "rejected",
          metadata,
          occurredAt,
        });
    } catch {
      toast.error("Не удалось сохранить отказ. Попробуйте ещё раз.");
      setSaving(false);
      return;
    }
    close();
    toast.success(event ? "Причина обновлена" : "Отказ сохранён");
    await refresh();
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogContent className="sm:max-w-xl max-h-[92dvh] overflow-y-auto text-sm">
        <DialogTitle>После чего вам отказали?</DialogTitle>
        <DialogDescription>{target.title}</DialogDescription>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(stages) as Phase[]).map((key) => (
            <Button
              type="button"
              key={key}
              size="sm"
              className="text-xs px-2.5"
              aria-pressed={key === stage}
              variant={key === stage ? "default" : "outline"}
              onClick={() => setStage(key)}
            >
              {stages[key]}
            </Button>
          ))}
        </div>
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1">
            {[
              ["auto", "Авто"],
              ["position_only", "Отказ без фриза"],
              ["company_failure", "Фриз компании"],
            ].map(([value, label]) => (
              <Button
                type="button"
                key={value}
                size="sm"
                className="text-xs"
                aria-pressed={rule === value}
                variant={rule === value ? "default" : "outline"}
                onClick={() => setRule(value)}
              >
                {label}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {freezesCompany(stage || "", note, rule)
              ? "Фриз компании с даты отказа · по умолчанию 6 месяцев"
              : "Остальные вакансии компании останутся доступны"}
          </p>
        </div>
        <label>
          Дата отказа
          <input
            type="datetime-local"
            step="1"
            className="ml-3 rounded border bg-background p-2"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label>
          Причина отказа{" "}
          <span className="text-xs text-muted-foreground">· необязательно</span>
          <textarea
            className="mt-2 w-full resize-y rounded-md border bg-background p-3"
            rows={4}
            maxLength={Math.max(1500, event?.metadata?.note?.length || 0)}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={saving} onClick={close}>
            Отмена
          </Button>
          <Button disabled={saving || !stage} onClick={save}>
            {event ? "Сохранить изменения" : "Сохранить отказ"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
type Row = StageEvent & {
  kind: string;
  archived: boolean;
  employer: string;
  jobTitle: string;
};
export function RejectionReport({
  close,
  open,
}: {
  close: () => void;
  open: (id: string) => void;
}) {
  const {
    data = [],
    isPending,
    isError,
  } = useQuery({
    queryKey: ["rejections"],
    queryFn: () => fetchApi<Row[]>("/interviews/rejections/history"),
    staleTime: 0,
  });
  const [stage, setStage] = useState("");
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("personal");
  const filters = {
    personal: "Личные",
    automatic: "Вероятные автоотказы",
    unconfirmed: "Без пояснений",
    vacancy: "Нет вакансий",
  };
  const category = (r: Row) => (r.archived ? "vacancy" : r.kind || "personal");
  const subset = data.filter((r) => category(r) === kind);
  const all = subset.filter((r) =>
    [r.employer, r.jobTitle, r.metadata?.note]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const rows = all.filter((r) => !stage || (stageOf(r) || "unknown") === stage);
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl text-sm">
        <DialogTitle>Аналитика отказов</DialogTitle>
        <DialogDescription>
          По умолчанию показаны личные отказы за шесть месяцев. Предположения об
          автоматическом ответе учитываются отдельно.
        </DialogDescription>
        <div className="flex flex-wrap gap-1">
          {Object.entries(filters).map(([k, label]) => (
            <Button
              key={k}
              size="sm"
              variant={k === kind ? "default" : "outline"}
              onClick={() => {
                setStage("");
                setSearch("");
                setKind(k);
              }}
            >
              {label} · {data.filter((r) => category(r) === k).length}
            </Button>
          ))}
        </div>
        {isPending ? (
          "Загрузка…"
        ) : isError ? (
          "Не удалось загрузить историю"
        ) : (
          <>
            <input
              className="rounded-md border bg-background p-2"
              placeholder="Поиск по причине, компании или должности"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="space-y-1">
              {Object.entries({ ...stages, unknown: "Не указан" }).map(
                ([value, label]) => {
                  const n = all.filter(
                    (i) => (stageOf(i) || "unknown") === value,
                  ).length;
                  if (!n && value === "unknown" && stage !== value) return null;
                  const percent = Math.round(
                    (100 * n) / Math.max(1, all.length),
                  );
                  return (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={value === stage}
                      className="relative flex w-full justify-between overflow-hidden rounded border border-transparent px-2 py-1.5 text-left text-xs aria-pressed:border-primary hover:bg-muted"
                      onClick={() => setStage(value === stage ? "" : value)}
                    >
                      <span
                        className="absolute inset-y-0 left-0 bg-primary/15"
                        style={{ width: percent + "%" }}
                      />
                      <span>{label}</span>
                      <b>
                        {n} · {percent}%
                      </b>
                    </button>
                  );
                },
              )}
            </div>
            <div className="flex items-center justify-between">
              <b>
                Событий · {rows.length} из {subset.length}
              </b>
              <button
                type="button"
                className="text-xs underline"
                onClick={() => {
                  setStage("");
                  setSearch("");
                }}
              >
                Все этапы и причины
              </button>
            </div>
            {!rows.length && <p>Пока нет отказов по этим условиям.</p>}
            <div className="divide-y">
              {rows.map((r) => (
                <button
                  type="button"
                  key={r.id}
                  className="block w-full py-3 text-left hover:text-primary"
                  onClick={() => open(r.applicationId)}
                >
                  <b>
                    {r.employer} · {r.jobTitle}
                  </b>
                  <p className="text-xs text-muted-foreground">
                    {r.metadata?.reasonCode === "undated_history"
                      ? "Дата неизвестна"
                      : new Date(r.occurredAt * 1000).toLocaleDateString(
                          "ru-RU",
                        )}{" "}
                    ·{" "}
                    {r.kind === "automatic"
                      ? "Вероятный автоотказ"
                      : r.kind === "vacancy"
                        ? "Закрытие вакансии"
                        : r.kind === "unconfirmed"
                          ? "Без пояснений"
                          : rejectionLabel(r)}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {r.metadata?.note || "Причина не указана"}
                  </p>
                </button>
              ))}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
