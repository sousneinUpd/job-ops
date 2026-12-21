import type { Bucket, Report } from "@shared/availability";
import { isoDay } from "@shared/reapply";
import type { StageEvent } from "@shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRightLeft,
  ExternalLink,
  Layers,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { invalidateJobData } from "@/client/hooks/queries/invalidate";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { transitionJobStage } from "../api";
import { fetchApi } from "../api/core";
import { RejectionEditor, type RejectionTarget } from "./RejectionDialog";

type Timeline = {
  id: string;
  contact: string;
  events: {
    id: string;
    stage: string;
    title: string;
    at: number | null;
    note: string;
    outcome: string | null;
    after: string | null;
  }[];
};
type Row = {
  updatedAt?: string;
  event: string;
  companyId: string;
  attempts: Timeline[];
  hold: {
    at: number;
    event: string;
    until: string | null;
    job: string;
    stage: string;
    reason: string;
  } | null;
  title: string;
  id: string;
  name: string;
  key: string;
  stage: string;
  bucket: Bucket;
  mode: string;
  contact: string;
  note: string;
  category: string | null;
  review: boolean;
  historic: boolean;
  checking: boolean;
  confirmed: string;
  position: {
    state: "open" | "closed" | "unknown";
    url: string;
    note: string;
    checked: string;
  } | null;
  pending: boolean;
  report: Report | null;
};
type Card = {
  companyUpdatedAt?: number;
  job: { id: string; title: string; employer: string };
  stage: string;
  latestEventAt: number | null;
};
const labels = {
  board: "Доска",
  silent: "Без ответа",
  empty: "Нет вакансий",
  matching: "Ищем позицию",
  freeze: "Фриз",

  withdrawn: "Отказался сам",
};
const url = "/interviews/watch",
  key = ["job-watch"];
export function useWatch(version: number) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: key,
    queryFn: () => fetchApi<Row[]>(url),
    refetchInterval: (q) =>
      q.state.data?.some((r) => r.pending || r.checking) ? 3500 : 600000,
  });
  const { mutate } = useMutation({
    mutationFn: (body: { action: string; id?: string; date?: string }) =>
      fetchApi<Row[]>(url, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: (_, v) => {
      if (["automatic", "personal", "vacancy"].includes(v.action)) {
        void qc.invalidateQueries({ queryKey: ["rejections"] });
        void qc.invalidateQueries({ queryKey: ["interview-freezes"] });
      }
      return qc.invalidateQueries({ queryKey: key });
    },
    onError: () => toast.error("Не удалось обновить проверку"),
  });
  useEffect(() => {
    if (!version) return;
    const start = () => mutate({ action: "auto" });
    start();
    const timer = setInterval(start, 3600000);
    return () => clearInterval(timer);
  }, [mutate, version]);
  const [savedTab, setSavedTab] = useState<Bucket>("board");
  const [search, updateSearch] = useState("");
  const [searchTab, setSearchTab] = useState<Bucket | "all">("all");
  const searching = !!search.trim();
  const tab = searching ? searchTab : savedTab;
  const setTab = (value: Bucket) =>
    searching ? setSearchTab(value) : setSavedTab(value);
  const setSearch = (value: string) => {
    updateSearch(value);
    setSearchTab("all");
  };
  const rows = new Map((q.data || []).map((r) => [r.id, r]));
  const section = (card: Card) => {
    const r = rows.get(card.job.id);
    return r && r.stage === card.stage ? r.bucket : "board";
  };
  const includes = (card: Card, tab: Bucket) => {
    // The main board shows interview stages. The other tabs share one company status.
    const current = section(card);
    if (tab === "board") return current === "board";
    const status = rows.get(card.job.id)?.hold ? "freeze" : current;
    return status === tab;
  };
  const count = (items: Card[]) =>
    items.reduce((n, c) => n + (rows.get(c.job.id)?.attempts?.length || 1), 0);
  return {
    rows,
    count,
    section,
    includes,
    mutate,
    tab,
    search,
    setSearch,
    setSearchTab,
    setTab,
    error: q.isError,
  };
}
type Watch = ReturnType<typeof useWatch>;
export function WatchNav({ watch: w, cards }: { watch: Watch; cards: Card[] }) {
  const input = useRef<HTMLInputElement>(null);
  const clear = () => {
    w.setSearch("");
    input.current?.focus();
  };
  const remaining = new Set(
    [...w.rows.values()].filter((r) => r.pending).map((r) => r.companyId),
  ).size;
  const [bulk, setBulk] = useState(false);
  useEffect(() => {
    if (!remaining) setBulk(false);
  }, [remaining]);
  return (
    <div className="mb-3 flex flex-wrap gap-1 items-center">
      <div className="mr-1 flex h-8 w-full sm:w-56 items-center gap-2 rounded-lg border border-border bg-background px-2.5 text-muted-foreground focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15">
        <Search aria-hidden className="size-3.5 shrink-0" />
        <input
          ref={input}
          type="search"
          autoComplete="off"
          spellCheck={false}
          aria-label="Поиск по компании"
          placeholder="Поиск по компании"
          value={w.search}
          onChange={(event) => w.setSearch(event.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              clear();
            }
          }}
          className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        {w.search && (
          <button
            type="button"
            aria-label="Очистить поиск"
            onClick={clear}
            className="shrink-0 rounded p-0.5 hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      {w.search.trim() && (
        <Button
          size="sm"
          className="h-8 text-xs gap-2"
          variant={w.tab === "all" ? "default" : "ghost"}
          onClick={() => w.setSearchTab("all")}
        >
          Все <span aria-live="polite">{cards.length}</span>
        </Button>
      )}
      {(Object.keys(labels) as Bucket[]).map((k) => (
        <Button
          size="sm"
          key={k}
          className="h-8 text-xs gap-2"
          variant={w.tab === k ? "default" : "ghost"}
          onClick={() => w.setTab(k)}
        >
          {labels[k]}{" "}
          <span className="opacity-75">
            {cards.filter((c) => w.includes(c, k)).length}
          </span>
        </Button>
      ))}
      <Button
        size="sm"
        variant="outline"
        className="h-8 text-xs"
        title="До первой открытой Android-вакансии в каждой компании. Компании на фризе пропускаются."
        disabled={bulk && remaining > 0}
        onClick={() => {
          setBulk(true);
          w.mutate({ action: "all" });
        }}
      >
        {remaining && bulk
          ? "Осталось компаний · " + remaining
          : "Проверить компании"}
      </Button>
      <span className="ml-auto text-xs text-muted-foreground">
        {w.error
          ? "Проверка недоступна"
          : remaining && !bulk
            ? "Проверяем компании · " + remaining
            : ""}
      </span>
    </div>
  );
}
export function WatchMenu({ watch: w, id }: { watch: Watch; id: string }) {
  const qc = useQueryClient();
  const r = w.rows.get(id);
  const [edit, setEdit] = useState<RejectionTarget | null>(null);
  const reviewRejection = useMutation({
    mutationFn: async ({ job, event }: { job: string; event: string }) => {
      const data = await fetchApi<{
        job: { employer: string; title: string };
        events: StageEvent[];
      }>("/interviews/" + job);
      const rejected = data.events.find(
        (e) => e.id === event && e.outcome === "rejected",
      );
      if (!rejected) throw Error("Отказ не найден");
      setDialog(null);
      setEdit({
        id: job,
        from: rejected.fromStage,
        title: data.job.employer + " · " + data.job.title,
        event: rejected,
      });
    },
    onError: () => toast.error("Не удалось открыть отказ"),
  });
  const [dialog, setDialog] = useState<"move" | "status" | null>(null);
  const change = useMutation({
    mutationFn: async (note: string | null) => {
      await transitionJobStage(id, {
        toStage: note === null ? "applied" : "closed",
        outcome: note === null ? null : "withdrawn",
        metadata: {
          actor: "user",
          eventType: "status_update",
          ...(note === null ? { reasonCode: "new_attempt" } : {}),
          eventLabel: note === null ? "Повторный отклик" : "Отказался сам",
          note,
        },
      });
      await invalidateJobData(qc, id);
      await qc.invalidateQueries({ queryKey: key });
    },
    onError: () => toast.error("Не удалось сменить этап"),
  });

  if (!r) return null;
  const p = r.position;
  const canCheck = r.stage === "applied" || (r.review && !r.historic);
  const closed = r.confirmed || p?.state === "closed";
  const action = (code: string) => {
    w.mutate({ action: code, id });
    setDialog(null);
  };
  const options: [string, string][] = r.category
    ? [
        ["automatic", "Вероятный автоотказ"],
        ["personal", "Личный отказ"],
        ["vacancy", "Вакансия закрыта"],
      ]
    : r.bucket === "withdrawn"
      ? []
      : [
          ...(r.bucket !== "board"
            ? [["board", "На доску"] as [string, string]]
            : []),
          ...(r.stage === "applied"
            ? [
                r.confirmed
                  ? (["undoClosed", "Снять отметку о закрытии"] as [
                      string,
                      string,
                    ])
                  : (["confirmClosed", "Вакансия закрыта"] as [string, string]),
              ]
            : []),
          ["matching", "Ищем позицию"],
          ["freeze", "Фриз найма"],
          ...(r.stage === "applied" &&
          !closed &&
          r.bucket !== "empty" &&
          r.mode !== "silent"
            ? [["silent", "Без ответа"] as [string, string]]
            : []),
          ["reset", "Автоматически по сроку ответа"],
        ];
  return (
    <div
      className="flex items-center gap-1 text-[11px] text-muted-foreground"
      data-board-card-menu=""
    >
      {r.hold && w.tab === "board" && (
        <span
          className="text-amber-600 dark:text-amber-400"
          title={holdText(r.hold)}
        >
          Фриз
        </span>
      )}
      {w.tab === "board" && r.report && canCheck && (
        <CompanySearch row={r} watch={w} compact />
      )}
      {canCheck && (
        <>
          <button
            type="button"
            className={
              closed
                ? "text-amber-600 dark:text-amber-400"
                : p?.state === "open"
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-muted-foreground"
            }
            onClick={() => setDialog("status")}
            title="Источник и дата проверки"
          >
            {closed
              ? "Закрыта"
              : p?.state === "open"
                ? "Открыта"
                : p
                  ? "Неясно"
                  : "Не проверена"}
          </button>
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            disabled={r.checking}
            aria-label="Проверить вакансию"
            title="Проверить вакансию"
            onClick={() => action("one")}
          >
            <RefreshCw
              className={r.checking ? "size-3 animate-spin" : "size-3"}
            />
          </Button>
        </>
      )}
      <Button
        variant="ghost"
        size="icon"
        className="size-6 hover:text-primary"
        aria-label="Переместить отклик"
        title="Переместить отклик"
        onClick={() => setDialog("move")}
      >
        <ArrowRightLeft className="size-3.5" />
      </Button>
      {dialog && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) setDialog(null);
          }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogTitle>
              {dialog === "move" ? "Переместить отклик" : "Проверка вакансии"}
            </DialogTitle>
            <DialogDescription>
              {r.name} · {r.title}
            </DialogDescription>
            {dialog === "status" ? (
              <div className="space-y-2 text-sm">
                <p>{r.confirmed}</p>
                {p && (
                  <>
                    <p>{p.note}</p>
                    <p className="text-muted-foreground">
                      {new Date(p.checked).toLocaleString("ru-RU")}
                    </p>
                    {p.url && (
                      <a
                        href={p.url}
                        className="text-primary underline"
                        target="_blank"
                        rel="noreferrer"
                      >
                        {new URL(p.url).hostname} ↗
                      </a>
                    )}
                  </>
                )}
              </div>
            ) : (
              <>
                <div className="grid gap-2">
                  {r.hold && (
                    <p className="text-sm text-muted-foreground">
                      {holdText(r.hold)}
                    </p>
                  )}
                  {(r.hold || r.category === "personal") && (
                    <Button
                      variant="outline"
                      disabled={reviewRejection.isPending}
                      onClick={() =>
                        reviewRejection.mutate(
                          r.hold ?? { job: id, event: r.event },
                        )
                      }
                    >
                      Изменить отказ и фриз
                    </Button>
                  )}
                  {options
                    .filter(
                      ([code]) =>
                        !r.hold ||
                        ![
                          "matching",
                          "freeze",
                          "board",
                          "reset",
                          "silent",
                        ].includes(code),
                    )
                    .map(([code, label]) => (
                      <Button
                        variant="outline"
                        aria-pressed={r.category === code || r.mode === code}
                        className="justify-start aria-pressed:border-primary"
                        key={code}
                        onClick={() => action(code)}
                      >
                        {label}
                      </Button>
                    ))}
                  {r.stage !== "created" && (
                    <Button
                      disabled={change.isPending}
                      onClick={() => {
                        if (
                          window.confirm(
                            (r.hold ? holdText(r.hold) + "\n" : "") +
                              "Записать новый отклик на эту вакансию? Предыдущая попытка сохранится. Сообщение не отправится.",
                          )
                        ) {
                          change.mutate(null);
                          setDialog(null);
                        }
                      }}
                    >
                      Новый отклик без отправки
                    </Button>
                  )}
                  {!r.category && r.bucket !== "withdrawn" && (
                    <Button
                      variant="ghost"
                      className="text-destructive"
                      onClick={() => {
                        const reason = window.prompt(
                          "Почему решили отказаться? Можно оставить пустым.",
                        );
                        if (reason !== null) {
                          change.mutate(reason.trim() || "Решение кандидата");
                          setDialog(null);
                        }
                      }}
                    >
                      Отказался сам
                    </Button>
                  )}
                </div>
                {!r.category && r.bucket !== "withdrawn" && (
                  <label className="text-xs text-muted-foreground">
                    Последний контакт{" "}
                    <input
                      type="date"
                      className="rounded border bg-background p-1"
                      defaultValue={r.contact}
                      max={isoDay(Date.now())}
                      onChange={(e) => {
                        if (e.target.value && e.target.validity.valid)
                          w.mutate({
                            action: "contact",
                            id,
                            date: e.target.value,
                          });
                      }}
                    />
                  </label>
                )}
              </>
            )}
          </DialogContent>
        </Dialog>
      )}
      {edit && (
        <RejectionEditor
          target={edit}
          close={() => setEdit(null)}
          refresh={() =>
            Promise.all([
              invalidateJobData(qc, edit.id),
              qc.invalidateQueries({ queryKey: key }),
              qc.invalidateQueries({ queryKey: ["interview-freezes"] }),
              qc.invalidateQueries({ queryKey: ["rejections"] }),
            ])
          }
        />
      )}
    </div>
  );
}
const stages: Record<string, string> = {
  created: "Создано",
  applied: "Отклик",
  recruiter_screen: "HR call",
  technical_interview: "Техэтап",
  assessment: "Техэтап",
  onsite: "Финал",
  offer: "Оффер",
  closed: "Отказ",
  hiring_manager_screen: "HR call",
};
function label(c: Card, r?: Row) {
  if (r?.historic) return "Нет вакансий · более 6 мес.";
  if (r?.bucket === "empty") {
    if (r.report?.state === "empty")
      return "Открытых Android-вакансий не найдено";
    return r.report?.state === "unknown"
      ? "Вакансия закрыта · поиск неполный"
      : "Вакансия закрыта · новые не проверены";
  }
  if (r?.category === "automatic") return "Вероятный автоотказ";
  if (r?.category === "unconfirmed") return "Без пояснений";
  return r && r.bucket !== "board"
    ? labels[r.bucket]
    : stages[c.stage] || c.stage;
}
function stamp(c: Card, r?: Row) {
  if (c.companyUpdatedAt)
    return new Date(c.companyUpdatedAt).toLocaleDateString("ru-RU");
  if (r?.hold?.job === c.job.id && !r.hold.until) return "Дата неизвестна";
  if (c.latestEventAt)
    return new Date(c.latestEventAt * 1000).toLocaleDateString("ru-RU");
  return r?.contact?.split("-").reverse().join(".") || "—";
}
export function holdText(h: NonNullable<Row["hold"]>) {
  return (
    (h.until
      ? "Фриз до " + h.until.split("-").reverse().join(".")
      : "Фриз · уточнить дату отказа") +
    " · " +
    (stages[h.stage] || h.stage)
  );
}
function Attempts({ items }: { items: Timeline[] }) {
  const [active, setActive] = useState<string | null>(null);
  const current = items.find((a) => a.id === active);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {items.map((a, i) => {
          const last = a.events[a.events.length - 1],
            start = a.events.find((e) => e.stage === "applied") || a.events[0];
          return (
            <button
              type="button"
              key={a.id}
              aria-pressed={a.id === active}
              onClick={() => setActive(a.id === active ? null : a.id)}
              className="border rounded-md px-2 py-1 text-xs hover:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
            >
              №{i + 1} ·{" "}
              {start.at
                ? new Date(start.at * 1000).toLocaleDateString("ru-RU")
                : "Без даты"}{" "}
              ·{" "}
              {last.outcome === "withdrawn"
                ? "Отказался сам"
                : stages[last.stage] || last.stage}
            </button>
          );
        })}
      </div>
      {current && (
        <div className="rounded-md bg-muted/50 p-2 text-xs space-y-2 break-words">
          {current.contact && <p>{current.contact}</p>}
          {current.events.map((e) => (
            <div key={e.id}>
              <span className="text-muted-foreground mr-2">
                {e.at
                  ? new Date(e.at * 1000).toLocaleDateString("ru-RU")
                  : "Дата неизвестна"}
              </span>
              {e.title && e.title !== e.stage
                ? e.title
                : stages[e.stage] || e.stage}
              {e.stage === "closed" &&
                e.after &&
                " · " + (stages[e.after] || e.after)}
              {e.note && <p className="whitespace-pre-wrap">{e.note}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
export function CompanyAttempts({
  items,
  watch: w,
  open,
  close,
}: {
  items: Card[];
  watch: Watch;
  open: (id: string) => void;
  close: () => void;
}) {
  const hold = w.rows.get(items[0].job.id)?.hold;
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogContent className="sm:max-w-2xl max-h-[85dvh] flex flex-col gap-3">
        <DialogTitle>{items[0].job.employer}</DialogTitle>
        <DialogDescription>
          Все отклики · {w.count(items)}. Вакансий · {items.length}. Нажмите на
          попытку, чтобы увидеть этапы.
        </DialogDescription>
        {hold && (
          <div className="rounded-md border border-amber-500/40 p-2 text-xs">
            {holdText(hold)} ·{" "}
            {items.find((c) => c.job.id === hold.job)?.job.title}
            <p>{hold.reason}</p>
          </div>
        )}
        <div className="min-h-0 overflow-y-auto space-y-2 pr-1">
          {items.map((c, index) => {
            const { id, title } = c.job,
              r = w.rows.get(id);
            return (
              <article
                key={id}
                className="relative isolate [&_div_button]:relative [&_div_button]:z-10 [&_div_a]:relative [&_div_a]:z-10 rounded-lg border border-foreground/20 p-3 [&>div+div]:mt-1.5"
              >
                <button
                  type="button"
                  aria-label={"Открыть детали: " + title}
                  className="absolute inset-0 cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-primary"
                  onClick={() => open(id)}
                />
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span
                    className={index === 0 ? "text-primary font-semibold" : ""}
                  >
                    {label(c, r)}
                  </span>
                  <span>{stamp(c, r)}</span>
                  <span className="ml-auto">#{id.slice(0, 6)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 text-sm font-medium">
                    {title}
                  </span>
                  <Link
                    to={"/job/" + id}
                    title="Страница вакансии"
                    aria-label="Страница вакансии"
                  >
                    <ExternalLink className="size-4" />
                  </Link>
                </div>
                {r?.attempts?.length ? <Attempts items={r.attempts} /> : null}
                {r?.note && (
                  <p
                    className="text-xs text-muted-foreground line-clamp-2"
                    title={r.note}
                  >
                    {r.note}
                  </p>
                )}
                <div className="flex items-center justify-between">
                  <WatchMenu watch={w} id={id} />
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7"
                    onClick={() => open(id)}
                  >
                    Детали и даты
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
export function WatchTable({
  sortMode,
  watch: w,
  cards,
  open,
  cases,
  planFor,
  show,
}: {
  watch: Watch;
  cards: Card[];
  open: (id: string) => void;
  sortMode: "company" | "updated" | "title";
  cases: Map<string, Card[]>;
  planFor?: (id: string) => (() => void) | undefined;
  show: (id: string) => void;
}) {
  const visible = cards
    .filter((c) => w.tab === "all" || w.includes(c, w.tab))
    .sort((a, b) => {
      if (sortMode === "title")
        return a.job.title.localeCompare(b.job.title, "ru");
      if (sortMode === "updated") {
        const diff = (b.companyUpdatedAt ?? 0) - (a.companyUpdatedAt ?? 0);
        if (diff) return diff;
      }
      return a.job.employer.localeCompare(b.job.employer, "ru");
    });
  return (
    <div className="min-h-0 overflow-auto pb-5">
      {visible.length === 0 && (
        <div className="text-sm text-muted-foreground py-8 text-center">
          {w.search.trim()
            ? cards.length
              ? "В этом разделе совпадений нет"
              : "Компания не найдена"
            : "Здесь пока нет компаний"}
        </div>
      )}
      <div className="grid gap-2 lg:grid-cols-2 2xl:grid-cols-3">
        {visible.map((c) => {
          const { id, title, employer } = c.job,
            r = w.rows.get(id),
            items = cases.get(id) || [c];

          return (
            <article
              key={id}
              className="relative isolate [&_div_button]:relative [&_div_button]:z-10 [&_div_a]:relative [&_div_a]:z-10 min-w-0 rounded-lg border border-foreground/20 bg-card px-3 py-2 shadow-sm hover:border-primary/60"
            >
              <button
                type="button"
                aria-label={"Открыть детали: " + title}
                className="absolute inset-0 cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-primary"
                onClick={() => open(id)}
              />
              <div className="flex items-center gap-2">
                <strong className="truncate text-sm">{employer}</strong>
                {
                  <button
                    type="button"
                    onClick={() => show(id)}
                    className="flex items-center gap-1 rounded bg-primary/10 px-2 py-1 text-xs text-primary"
                    title="Все отклики компании"
                  >
                    <Layers className="size-3" />
                    {w.count(items)}
                  </button>
                }
                <span className="ml-auto text-[11px] text-muted-foreground">
                  Обновлено {stamp(c, r)}
                </span>
              </div>
              <div className="truncate text-sm" title={title}>
                {title}
              </div>
              <p
                className="truncate text-xs text-muted-foreground my-1"
                title={r?.note || r?.confirmed}
              >
                {r?.hold ? holdText(r.hold) : label(c, r)}
                {r?.note || r?.confirmed ? " · " + (r.note || r.confirmed) : ""}
              </p>
              <div className="border-t pt-1.5 mt-2 flex items-center flex-wrap gap-1">
                <WatchMenu watch={w} id={id} />
                {planFor?.(id) && (
                  <Button
                    size="sm"
                    className="h-7 text-xs"
                    onClick={planFor(id)}
                  >
                    Откликнуться
                  </Button>
                )}
                <div className="ml-auto flex gap-1 items-center">
                  {r &&
                    r.bucket !== "withdrawn" &&
                    !r.key.startsWith("unknown:") && (
                      <CompanySearch row={r} watch={w} />
                    )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => open(id)}
                  >
                    Детали
                  </Button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
function CompanySearch({
  row: r,
  watch: w,
  compact,
}: {
  row: Row;
  watch: Watch;
  compact?: boolean;
}) {
  const [open, toggle] = useState(false),
    report = r.report;
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className={compact ? "h-6 px-1 text-[11px]" : "h-7 text-xs"}
        title="Вакансии компании"
        onClick={() => toggle(true)}
      >
        {r.pending
          ? "Поиск…"
          : compact
            ? report?.state === "open"
              ? "Есть вакансия"
              : "Поиск"
            : report?.state === "open"
              ? "Есть позиции"
              : "Вакансии компании"}
      </Button>
      {open && (
        <Dialog open onOpenChange={toggle}>
          <DialogContent>
            <DialogTitle>{r.name}</DialogTitle>
            <DialogDescription>Открытые вакансии компании</DialogDescription>
            {report && (
              <div className="space-y-2 text-sm">
                <b>
                  {report.state === "open"
                    ? "Найдена вакансия"
                    : report.state === "empty"
                      ? "Позиций нет"
                      : "Неполная проверка"}{" "}
                  · {new Date(report.checked).toLocaleDateString("ru-RU")}
                </b>
                <p>{report.note}</p>
                <div className="flex gap-2 flex-wrap">
                  {report.links.map((u) => (
                    <a
                      key={u}
                      href={u}
                      target="_blank"
                      rel="noreferrer"
                      className="underline text-primary"
                    >
                      {new URL(u).hostname}
                    </a>
                  ))}
                </div>
              </div>
            )}
            <Button
              disabled={r.pending}
              onClick={() => w.mutate({ action: "check", id: r.id })}
            >
              {r.pending ? "Проверяем…" : "Проверить компанию"}
            </Button>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
