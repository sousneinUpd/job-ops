import type { DeliveryRow } from "@shared/application-plan";
import { employerKey } from "@shared/availability";
import {
  type ApplicationStage,
  type Job,
  STAGE_LABELS,
  type StageEvent,
} from "@shared/types";
import { useQuery } from "@tanstack/react-query";
import { Download, FileText, Loader2, Search, UserRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchJobFromUrl } from "../api/admin";
import { fetchApi } from "../api/core";
import { transitionJobStage, updateJobStageEvent } from "../api/jobs";
import { ApplicationPlanDialog } from "./ApplicationPlanDialog";
import { DeliveryActions } from "./DeliveryActions";
import {
  RejectionEditor,
  type RejectionTarget,
  rejectionLabel,
} from "./RejectionDialog";
import {
  ContactLinks,
  type OutlineProvider,
  ProviderSelect,
  VacancySections,
} from "./VacancySections";

export const boardStages = [
  "created",
  "applied",
  "recruiter_screen",
  "closed",
  "technical_interview",
  "onsite",
  "offer",
] as const;
export const boardLabels: Record<ApplicationStage, string> = {
  ...STAGE_LABELS,
  created: "Создано",
  applied: "Отклик",
  recruiter_screen: "HR call",
  closed: "Отказ",
  technical_interview: "Техэтап",
  onsite: "Финал",
  offer: "Оффер",
};
const input =
  "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm text-foreground";
type OutlinePreview = {
  id: string;
  provider: OutlineProvider;
  details: Record<string, string>;
};
type Data = {
  job: Job;
  details: Record<string, string>;
  events: StageEvent[];
  outlinePreview?: OutlinePreview | null;
};
function localTime(seconds: number) {
  const d = new Date(seconds * 1000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}

type Fields = Record<string, string>;
const labels = { name: "Имя рекрутера", tg: "Telegram", mail: "Email" };
function Contacts({
  provider,
  data = {},
  id,
  busy,
  refresh,
  revision = 0,
}: {
  provider: OutlineProvider;
  revision?: number;
  data?: Fields;
  id?: string;
  busy: boolean;
  refresh?: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<Fields>({});
  const [pending, setPending] = useState(false);
  const [resultAt, setResultAt] = useState<{
    revision: number;
    fields: Fields;
  }>();
  const preview = resultAt?.revision === revision ? resultAt.fields : undefined;
  const [confirmation, setConfirmation] = useState<{
    next: Fields;
    previous: Fields;
  }>();
  const current: Fields = {
    name: data.name || "",
    tg: data.tg || "",
    mail: data.mail || "",
  };
  const values = { ...current, ...draft };
  const found = id ? data : preview;
  const changed = Object.keys(labels).some((k) => current[k] !== values[k]);
  const saved = !!(current.tg || current.mail);
  const searching = pending || !!data.hrState;
  const proposed = !!(
    (found?.telegram && found.telegram !== values.tg) ||
    (found?.email && found.email !== values.mail)
  );
  async function persist(
    next: Fields,
    previous: Fields = current,
    confirmed = false,
  ) {
    if (!id) {
      setDraft(next);
      return;
    }
    if (
      !confirmed &&
      Object.keys(labels).some(
        (k) => (saved || current[k]) && next[k] !== current[k],
      )
    ) {
      setConfirmation({ next, previous });
      return;
    }
    setPending(true);
    try {
      await post("/" + id, { action: "save", ...next, previous, confirmed });
      await refresh?.();
      setDraft({});
      toast.success("Контакты сохранены");
    } catch {
      await refresh?.();
      toast.error("Не удалось сохранить. Проверьте актуальные контакты.");
    } finally {
      setConfirmation(undefined);
      setPending(false);
    }
  }
  async function search(button: HTMLButtonElement, web = false) {
    setConfirmation(undefined);
    setPending(true);
    try {
      if (id) {
        await post("/" + id, {
          action: web ? "hr-web" : "hr",
          outlineProvider: provider,
        });
        await refresh?.();
        return;
      }
      const form = button.form;
      if (!form) return;
      if (!form.reportValidity()) return;
      const read = () => {
        const f = new FormData(form);
        return { url: f.get("url"), description: f.get("description") };
      };
      const fields = read();
      setResultAt(undefined);
      const result = await post<Fields>("/preview-hr", {
        ...fields,
        outlineProvider: provider,
      });
      if (JSON.stringify(fields) !== JSON.stringify(read())) {
        toast.info("Вакансия изменилась. Повторите поиск.");
        return;
      }
      setResultAt({ revision, fields: result });
    } catch {
      toast.error("Не удалось найти HR. Повторите поиск.");
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="space-y-3 rounded-xl border bg-muted/25 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <UserRound className="size-4 text-primary" />
          <h3 className="font-semibold">Контакты HR</h3>
        </div>
        {id && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || searching}
            onClick={(e) => void search(e.currentTarget, true)}
          >
            Веб · локальная модель
          </Button>
        )}
        <Button
          variant="outline"
          type="button"
          size="sm"
          className="gap-1.5"
          disabled={busy || searching}
          onClick={(e) => void search(e.currentTarget)}
        >
          {searching ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Search className="size-4" />
          )}
          {searching
            ? "Ищу контакты…"
            : saved
              ? "Обновить контакты"
              : "Найти контакты"}
          {!searching && (provider === "local" ? " · Локально" : " · Codex")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {provider === "local"
          ? "Локальный поиск проверяет вакансию. В сохранённой карточке «Веб» ищет публичные контакты по компании и предлагает их для проверки."
          : "Codex ищет контакты HR в интернете."}
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1.25fr]">
        {Object.entries(labels).map(([key, label]) => (
          <label
            key={key}
            className="min-w-0 space-y-1.5 text-xs text-muted-foreground"
          >
            <span className="block">{label}</span>
            <input
              className={input}
              name={key}
              placeholder={
                key === "tg"
                  ? "@username"
                  : key === "mail"
                    ? "hr@company.ru"
                    : "Имя"
              }
              value={values[key]}
              maxLength={250}
              onChange={(e) => {
                setDraft({ ...draft, [key]: e.target.value });
                setConfirmation(undefined);
              }}
            />
          </label>
        ))}
      </div>
      {id && saved && (
        <ContactLinks contact={{ ...current, legacy: data.legacy }} />
      )}
      {!id && (
        <p className="text-xs text-muted-foreground">
          Поля необязательны. Поиск контактов запускается вручную.
        </p>
      )}
      {data.hrQueued && (
        <p className="text-xs text-muted-foreground">
          Поиск начнётся после разбора вакансии.
        </p>
      )}
      {searching && (
        <output className="text-xs text-muted-foreground">
          {id
            ? "Поиск идёт в фоне. Окно можно закрыть."
            : "Можно создать карточку, не дожидаясь результата."}
        </output>
      )}
      {data.hrError && <p role="alert">{data.hrError}</p>}
      {!searching && !data.hrError && (id ? data.hrAt : preview) && (
        <div className="space-y-1 text-xs">
          {!found?.telegram && !found?.email ? (
            <p>Публичных контактов не найдено.</p>
          ) : (
            <>
              <p className="font-medium">
                {proposed ? "Найденные контакты" : "Источники контактов"}
              </p>
              {["telegram", "email"].map(
                (k) =>
                  found?.[k] && (
                    <p key={k}>
                      {found[k]} ·{" "}
                      <a
                        className="underline"
                        target="_blank"
                        rel="noreferrer"
                        href={found[k + "Url"]}
                      >
                        Источник ↗
                      </a>
                    </p>
                  ),
              )}
              {proposed && !confirmation && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy || pending}
                  onClick={() =>
                    void persist({
                      ...values,
                      tg: found?.telegram || values.tg,
                      mail: found?.email || values.mail,
                    })
                  }
                >
                  {saved ? "Выбрать найденные" : "Использовать найденные"}
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {confirmation ? (
        <fieldset
          className="space-y-2 border-t pt-3"
          aria-label="Подтверждение замены"
        >
          <p className="font-medium">Заменить сохранённые контакты?</p>
          {Object.entries(labels).map(
            ([k, label]) =>
              confirmation.next[k] !== confirmation.previous[k] && (
                <p key={k} className="text-xs">
                  {label} · {confirmation.previous[k] || "—"} →{" "}
                  {confirmation.next[k] || "удалить"}
                </p>
              ),
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={pending}
              onClick={() =>
                void persist(confirmation.next, confirmation.previous, true)
              }
            >
              Подтвердить замену
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setConfirmation(undefined);
                setDraft({});
              }}
            >
              Отмена
            </Button>
          </div>
        </fieldset>
      ) : (
        id &&
        changed && (
          <Button
            type="button"
            size="sm"
            disabled={busy || pending}
            onClick={() => void persist(values)}
          >
            Сохранить контакты
          </Button>
        )
      )}
    </section>
  );
}

function post<T>(path: string, body: unknown) {
  return fetchApi<T>("/interviews" + path, {
    method: "POST",
    body: JSON.stringify(body),
  });
}
export function InterviewDialog({
  inline = false,
  descriptionOnly = false,
  id,
  select,
  refresh,
}: {
  id: string;
  inline?: boolean;
  descriptionOnly?: boolean;
  select?: (id: string | null) => void;
  refresh: () => Promise<unknown>;
}) {
  const [rejection, setRejection] = useState<RejectionTarget | null>(null);
  const [provider, setProvider] = useState<OutlineProvider>("local");
  const [editSource, setEditSource] = useState(false);
  const [description, setDescription] = useState("");
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState("");
  async function loadText(button: HTMLButtonElement) {
    const form = button.form;
    if (!form || !form.reportValidity()) return;
    const read = () => String(new FormData(form).get("url") || "").trim();
    const url = read();
    setFetching(true);
    setFetchError("");
    try {
      const result = await fetchJobFromUrl({ url });
      if (read() !== url) return;
      const content = result.content.trim();
      if (!content) throw Error();
      if (
        String(new FormData(form).get("description") || "").trim() &&
        !window.confirm("Заменить введённое описание загруженным текстом?")
      )
        return;
      setDescription(content.slice(0, 40000));
      setRevision((n) => n + 1);
      if (content.length > 40000)
        setFetchError("Показаны первые 40 000 символов.");
    } catch (error) {
      if (read() !== url) return;
      setFetchError(
        error instanceof Error &&
          /^(Описание не загрузилось|Сайт ограничил доступ|Вакансия закрыта)/.test(
            error.message,
          )
          ? error.message
          : error instanceof Error && /timeout|timed out/i.test(error.message)
            ? "Сайт не ответил вовремя. Повторите позже или вставьте текст вручную."
            : "Не удалось загрузить страницу. Проверьте ссылку или вставьте текст вручную.",
      );
    } finally {
      setFetching(false);
    }
  }
  const creating = id === "new";
  const [employerText, setEmployerText] = useState("");
  const companies = useQuery({
    queryKey: ["job-watch"],
    enabled: creating,
    queryFn: () =>
      fetchApi<
        { name: string; key: string; hold?: { until: string | null } }[]
      >("/interviews/watch"),
  });
  const choices = Array.from(
    new Map(
      (companies.data || [])
        .filter((r) => r.key && !r.key.startsWith("unknown:"))
        .map((r) => [r.key, r]),
    ).values(),
  );
  const selected = choices.find((c) => c.key === employerKey(employerText, ""));
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ["interview", id],
    enabled: !creating,
    queryFn: () => fetchApi<Data>("/interviews/" + id),
    refetchInterval: (q) =>
      q.state.data?.details.state ||
      q.state.data?.details.hrState ||
      q.state.data?.details.hrQueued
        ? 2500
        : false,
  });
  const [editPlan, setEditPlan] = useState<string>();
  const history = useQuery({
    queryKey: ["jobs", "delivery", id],
    enabled: !creating && !!id,
    retry: false,
    queryFn: () =>
      fetchApi<DeliveryRow | null>(
        "/local-agents/plans/history/" + encodeURIComponent(id || ""),
      ),
  });
  const data = query.data;
  const d = data?.details || {};
  const job = data?.job;
  async function perform(task: () => Promise<unknown>) {
    setBusy(true);
    try {
      await task();
      if (!creating) await query.refetch();
      void refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }
  function update(action: string, form?: HTMLFormElement) {
    const fields = form ? Object.fromEntries(new FormData(form)) : {};
    void perform(async () => {
      await post("/" + id, {
        action,
        ...fields,
        ...(["read", "parse", "structure", "salary"].includes(action)
          ? { outlineProvider: provider }
          : {}),
      });
      if (action === "save") toast.success("Сохранено");
    });
  }
  const sections = job && (
    <>
      {data?.outlinePreview && (
        <div className="space-y-2 rounded-xl border p-3">
          <h3 className="font-semibold">
            Предпросмотр ·{" "}
            {data.outlinePreview.provider === "codex" ? "Codex" : "Локально"}
          </h3>
          <VacancySections
            job={{ ...job, salary: data.outlinePreview.details.pay || "" }}
            d={data.outlinePreview.details}
            run={() => {}}
            provider={provider}
            setProvider={setProvider}
            preview
          />
          <div className="flex gap-2">
            {(["apply-outline", "discard-outline"] as const).map((action) => (
              <Button
                key={action}
                type="button"
                size="sm"
                variant={action === "apply-outline" ? "default" : "outline"}
                disabled={busy || !!d.state}
                onClick={() => {
                  const previewId = data.outlinePreview?.id;
                  if (previewId)
                    void perform(() => post("/" + id, { action, previewId }));
                }}
              >
                {action === "apply-outline" ? "Принять" : "Отменить"}
              </Button>
            ))}
          </div>
        </div>
      )}
      <VacancySections
        job={job}
        d={d}
        run={() => update("structure")}
        provider={provider}
        setProvider={setProvider}
      />
    </>
  );
  const content = (
    <>
      {" "}
      {creating ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const values = Object.fromEntries(new FormData(e.currentTarget));
            void perform(async () => {
              const r = await post<{ id: string; duplicate: boolean }>("", {
                ...values,
                outlineProvider: provider,
              });
              toast.success(
                r.duplicate ? "Уже на доске" : "Добавлено в «Создано»",
              );
              select?.(r.id);
            });
          }}
        >
          <label className="block">
            Ссылка на вакансию
            <input
              className={input}
              type="url"
              required
              pattern="https?://.+"
              name="url"
              onChange={() => setRevision((n) => n + 1)}
              placeholder="https://…"
              maxLength={2000}
            />
          </label>
          <label className="block">
            Компания · необязательно
            <input
              className={input}
              name="company"
              maxLength={250}
              placeholder="Определить по вакансии"
              value={employerText}
              onChange={(e) => setEmployerText(e.target.value)}
            />
          </label>
          {employerText.trim() && (
            <div className="flex flex-wrap gap-1">
              {selected ? (
                <span className="text-xs text-primary">
                  В карточку «{selected.name}»
                  {selected.hold
                    ? selected.hold.until
                      ? " · Фриз до " +
                        selected.hold.until.split("-").reverse().join(".")
                      : " · Фриз, дата отказа неизвестна"
                    : ""}
                </span>
              ) : (
                choices
                  .filter((c) =>
                    c.name
                      .toLowerCase()
                      .includes(employerText.trim().toLowerCase()),
                  )
                  .slice(0, 5)
                  .map((c) => (
                    <button
                      type="button"
                      className="rounded border px-2 py-1 text-xs"
                      key={c.key}
                      onClick={() => setEmployerText(c.name)}
                    >
                      {c.name}
                    </button>
                  ))
              )}
            </div>
          )}
          <ProviderSelect
            value={provider}
            onChange={setProvider}
            disabled={busy}
          />
          <Contacts provider={provider} busy={busy} revision={revision} />
          <section className="space-y-3 rounded-xl border bg-muted/25 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="size-4 text-primary" />
                <label htmlFor="new-jd" className="font-semibold">
                  Описание вакансии
                </label>
              </div>
              <Button
                variant="outline"
                type="button"
                className="gap-1.5"
                size="sm"
                disabled={fetching || busy}
                onClick={(e) => void loadText(e.currentTarget)}
              >
                {fetching ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Download className="size-4" />
                )}
                {fetching ? "Загрузка…" : "Fetch"}
              </Button>
            </div>
            <textarea
              className={input + " resize-y"}
              name="description"
              id="new-jd"
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setRevision((n) => n + 1);
              }}
              rows={5}
              maxLength={40000}
              placeholder="Загрузите по ссылке или вставьте текст вручную"
            />
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {fetchError ||
                (description
                  ? description.length + " / 40 000"
                  : "Необязательно. Если оставить пустым, загрузим после создания.")}
            </p>
          </section>
          <Button disabled={busy} type="submit" className="w-full">
            Создать
          </Button>
        </form>
      ) : query.isError ? (
        <p>Не удалось загрузить вакансию</p>
      ) : job && data ? (
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap gap-3 text-xs">
            <a
              className="underline"
              href={job.jobUrl}
              target="_blank"
              rel="noreferrer"
            >
              Источник ↗
            </a>
            {!inline && (
              <a href={"/job/" + id} className="underline">
                Полная карточка
              </a>
            )}
            {job.location}
          </div>
          {d.state && (
            <output className="rounded-md bg-muted p-2">
              {d.state}… Можно закрыть окно.
            </output>
          )}
          {d.error && (
            <p role="alert" className="text-amber-600">
              {d.error}
            </p>
          )}
          <div className="flex flex-wrap gap-1">
            {boardStages.map((s) => (
              <Button
                type="button"
                className="text-xs px-2"
                size="sm"
                key={s}
                disabled={busy || s === data.events.at(-1)?.toStage}
                variant={
                  s === data.events.at(-1)?.toStage ? "default" : "outline"
                }
                onClick={() =>
                  s === "closed"
                    ? setRejection({
                        id,
                        title: job.employer + " · " + job.title,
                        from: data.events.at(-1)?.toStage || "applied",
                      })
                    : void perform(() =>
                        transitionJobStage(id, {
                          toStage: s,
                          metadata: {
                            actor: "user",
                            eventType: "status_update",
                            eventLabel: boardLabels[s],
                          },
                        }),
                      )
                }
              >
                {boardLabels[s]}
              </Button>
            ))}
          </div>
          {inline && (
            <div className="space-y-1">
              <h2 className="text-xl font-semibold">{job.title}</h2>
              <p className="text-muted-foreground">{job.employer}</p>
            </div>
          )}
          {sections}
          {editPlan && (
            <ApplicationPlanDialog
              ids={[editPlan]}
              initialEdit={editPlan}
              close={() => {
                setEditPlan(undefined);
                void history.refetch();
              }}
            />
          )}
          {history.data && (
            <DeliveryActions
              key={history.data.revision ?? history.data.id}
              rows={[history.data]}
              onEdit={setEditPlan}
            />
          )}
          <Contacts
            provider={provider}
            id={id}
            busy={busy}
            data={d}
            refresh={async () => {
              await query.refetch();
              void refresh();
            }}
          />
          <section className="space-y-1">
            <h3 className="font-semibold">История этапов</h3>
            {data.events.map((ev) => (
              <form
                key={ev.id + ev.occurredAt}
                className="flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const time = Date.parse(
                    String(new FormData(e.currentTarget).get("date")),
                  );
                  if (Number.isFinite(time))
                    void perform(async () => {
                      await updateJobStageEvent(id, ev.id, {
                        occurredAt: Math.floor(time / 1000),
                        ...(ev.metadata?.reasonCode === "undated_history"
                          ? {
                              metadata: {
                                ...ev.metadata,
                                reasonCode: "manual_date",
                                eventLabel: "Отказ",
                              },
                            }
                          : {}),
                      });
                      toast.success("Дата сохранена");
                    });
                }}
              >
                <span className="flex-1">
                  {ev.metadata?.eventType === "note"
                    ? ev.title
                    : ev.toStage === "closed" && ev.outcome !== "rejected"
                      ? ev.outcome === "withdrawn"
                        ? "Отказался сам"
                        : "Закрыто"
                      : boardLabels[ev.toStage]}
                </span>
                <input
                  aria-label={"Дата " + boardLabels[ev.toStage]}
                  className="rounded border bg-background px-2 py-1 text-xs"
                  type="datetime-local"
                  step="1"
                  name="date"
                  required
                  max={
                    ev.outcome === "rejected"
                      ? localTime(Math.floor(Date.now() / 1000))
                      : undefined
                  }
                  defaultValue={
                    ev.metadata?.reasonCode === "undated_history"
                      ? ""
                      : localTime(ev.occurredAt)
                  }
                />
                <Button variant="ghost" size="sm" disabled={busy}>
                  Сохранить
                </Button>
                {ev.toStage === "closed" && ev.outcome === "rejected" && (
                  <div className="w-full rounded-md bg-muted p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <b>{rejectionLabel(ev)}</b>
                      <button
                        type="button"
                        className="underline"
                        onClick={() =>
                          setRejection({
                            id,
                            title: job.employer + " · " + job.title,
                            from: ev.fromStage,
                            event: ev,
                          })
                        }
                      >
                        {ev.metadata?.note
                          ? "Изменить причину"
                          : "Указать причину"}
                      </button>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap">
                      {ev.metadata?.note}
                    </p>
                  </div>
                )}
              </form>
            ))}
          </section>
          <section className="border-t pt-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setEditSource((v) => !v)}
            >
              {editSource ? "Закрыть редактор" : "Редактировать исходный текст"}
            </Button>
            {(editSource || !job.jobDescription || !!d.error) && (
              <form
                key={job.title + job.employer + job.jobDescription}
                className="space-y-2 py-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  update(
                    (e.nativeEvent as SubmitEvent).submitter?.getAttribute(
                      "value",
                    ) || "save",
                    e.currentTarget,
                  );
                }}
              >
                <label>
                  Должность
                  <input
                    className={input}
                    name="title"
                    required
                    defaultValue={job.title}
                  />
                </label>
                <label>
                  Компания
                  <input
                    className={input}
                    name="employer"
                    required
                    defaultValue={job.employer}
                  />
                </label>
                <textarea
                  className={input}
                  rows={6}
                  name="jobDescription"
                  maxLength={40000}
                  defaultValue={job.jobDescription || ""}
                  placeholder="Описание вакансии"
                />
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy || !!d.state} size="sm" value="save">
                    Сохранить
                  </Button>
                  <Button
                    disabled={busy || !!d.state}
                    variant="outline"
                    size="sm"
                    value="parse"
                  >
                    Разобрать текст
                  </Button>
                  <Button
                    disabled={busy || !!d.state}
                    size="sm"
                    variant="ghost"
                    type="button"
                    onClick={() => update("read")}
                  >
                    Загрузить заново
                  </Button>
                </div>
              </form>
            )}
          </section>
          <section className="space-y-2 border-t pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">Зарплаты Android в компании</h3>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || !!d.state}
                onClick={() => update("salary-web")}
              >
                Веб · локальная модель
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !!d.state}
                onClick={() => update("salary")}
              >
                Найти зарплаты · {provider === "local" ? "Локально" : "Codex"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {provider === "local"
                ? "«Локально» проверяет сохранённые вакансии. «Веб» ищет по названию компании в Bing, hh.ru и Хабр Карьере. Модель проверяет найденный текст на компьютере."
                : "Если Codex недоступен, JobOps попробует веб-поиск с локальной моделью."}
            </p>
            {d.salaryNote && (
              <p className="text-sm break-words">{d.salaryNote}</p>
            )}
            {["middle", "senior"].map((k) => (
              <p key={k}>
                <b className="capitalize">{k}</b> ·{" "}
                {d[k] ||
                  (d.salaryAt
                    ? "Нет подтверждённых данных"
                    : "Нет данных")}{" "}
                {d[k + "Source"] && <small>{d[k + "Source"]} </small>}
                {d[k + "Url"] && (
                  <a
                    href={d[k + "Url"]}
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    Источник ↗
                  </a>
                )}
              </p>
            ))}
          </section>
        </div>
      ) : (
        <p>Загрузка…</p>
      )}
      {rejection && (
        <RejectionEditor
          target={rejection}
          close={() => setRejection(null)}
          refresh={async () => {
            await query.refetch();
            void refresh();
          }}
        />
      )}
    </>
  );
  if (descriptionOnly)
    return job ? (
      <>
        {sections}
        {d.state && <output>{d.state}…</output>}
        {d.error && <p>{d.error}</p>}
      </>
    ) : null;
  if (inline)
    return (
      <article className="rounded-xl border bg-card/60 p-4 text-sm [overflow-wrap:anywhere]">
        {content}
      </article>
    );
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) {
          select?.(null);
          void refresh();
        }
      }}
    >
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl text-sm [overflow-wrap:anywhere]">
        <DialogTitle className="pr-6">
          {creating ? "Новый собес" : job?.title || "Вакансия"}
        </DialogTitle>
        <DialogDescription>
          {creating
            ? "Ссылка сохранится сразу в «Создано». Отклик не отправляется."
            : job?.employer}
        </DialogDescription>
        {content}
      </DialogContent>
    </Dialog>
  );
}
