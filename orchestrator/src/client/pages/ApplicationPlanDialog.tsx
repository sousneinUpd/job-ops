import type {
  DeliveryRow,
  PlanChannel,
  PlanInput,
  PlanResult,
  PlanRow,
} from "@shared/application-plan";
import { deliveredChannels, deliveryKey } from "@shared/application-plan";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchApi, fetchBlobApi } from "../api/core";
import type { CvVersion } from "./CvLibraryPanel";
import { CvLibraryPanel } from "./CvLibraryPanel";
import { composeLetter } from "./compose-letter";
import {
  DeliveryActions,
  destination,
  prepareTelegram,
} from "./DeliveryActions";
import { LetterProfile, useLetterProfile } from "./LetterProfile";
import { usePlanReview } from "./usePlanReview";
import { VacancyBrief } from "./VacancyBrief";

const channels: PlanChannel[] = ["telegram", "email", "hh", "site"];
const labels: Record<PlanChannel, string> = {
  telegram: "Telegram",
  email: "Email",
  hh: "hh",
  site: "Сайт",
};
type Selection = { selected: boolean; draft: string; channels: PlanChannel[] };

function Experience({ id }: { id: string }) {
  const { data } = useQuery({
    queryKey: ["cv-experience", id],
    queryFn: () =>
      fetchApi<{ experience: string }>(
        "/local-agents/cvs/" + encodeURIComponent(id) + "/experience",
      ),
    retry: false,
    staleTime: 300000,
    gcTime: 30000,
  });
  return data?.experience ? (
    <p className="mt-1 line-clamp-4 text-xs leading-relaxed">
      <strong>Опыт · </strong>
      {data.experience}
    </p>
  ) : null;
}
type Props = {
  ids: string[];
  hold?: string;
  close: () => void;
  initialEdit?: string;
};
export function ApplicationPlanDialog(props: Props) {
  const [edit, setEdit] = useState(props.initialEdit);
  const [generation, reload] = useState(0);
  return (
    <PlanForm
      key={generation}
      {...props}
      ids={edit ? [edit] : props.ids}
      editing={!!edit}
      change={(id) => {
        setEdit(id);
        reload((n) => n + 1);
      }}
    />
  );
}
function PlanForm({
  editing,
  change,
  ids,
  hold,
  close,
}: Props & { editing: boolean; change: (id?: string) => void }) {
  const options = useQuery({
    queryKey: ["application-plan-options", ids, editing],
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: () =>
      fetchApi<PlanRow[]>("/local-agents/plans/options", {
        method: "POST",
        body: JSON.stringify({ ids }),
      }),
  });
  const cvs = useQuery({
    queryKey: ["local-agents", "cvs"],
    queryFn: () => fetchApi<CvVersion[]>("/local-agents/cvs"),
  });
  const [addresses, setAddresses] = useState<
    Record<string, PlanRow["channels"]>
  >({});
  const rows = (options.data ?? [])
    .filter((row) => editing || !row.saved)
    .map((row) => ({
      ...row,
      channels: { ...row.channels, ...addresses[row.id] },
    }));
  const saved = editing
    ? []
    : (options.data ?? []).flatMap((row) => (row.saved ? [row.saved] : []));
  const original = editing ? rows[0]?.saved : undefined;
  const previousCv = cvs.data?.find((v) => v.id === original?.cv.id);
  const [adding, setAdding] = useState("");

  const [edits, setEdits] = useState<Record<string, Partial<Selection>>>({});
  const [preferred, setMarket] = useState<PlanInput["market"]>();
  const market = preferred ?? previousCv?.market ?? rows[0]?.market ?? "ru";
  const [lang, setLanguage] = useState<PlanInput["language"]>();
  const language =
    lang ?? previousCv?.language ?? (market === "ru" ? "ru" : "en");
  const [mode, setMode] = useState<PlanInput["mode"]>("manual");
  const [choice, setCvId] = useState<string>();
  const cvId = choice ?? original?.cv.id ?? "";
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  function resetPdf() {
    setCvId("");
    setOverrides({});
  }
  const [delivered, setDelivered] = useState<DeliveryRow[]>([]);
  const [attempted, setAttempted] = useState(false);

  const client = useQueryClient();
  const revision = useRef(0);
  const sending = useRef(false);
  const profile = useLetterProfile();
  const facts = profile.data?.[language] ?? "";
  const invalidate = () => {
    revision.current++;
  };
  const selections = new Map(
    rows.map(
      (row) =>
        [
          row.id,
          {
            selected: rows.length === 1 || !!Object.keys(row.channels).length,
            channels: channels.filter(
              (c) =>
                !!row.channels[c] &&
                (!row.saved ||
                  row.saved.status[c] === "manual" ||
                  row.saved.status[c] === "failed"),
            ),
            ...edits[row.id],
            draft:
              edits[row.id]?.draft ??
              row.saved?.draft ??
              (row.draft.trim()
                ? row.draft
                : facts.trim()
                  ? composeLetter(row, language, facts)
                  : ""),
          },
        ] as const,
    ),
  );
  function selection(row: PlanRow): Selection {
    const item = selections.get(row.id);
    if (!item) throw new Error("Вакансия не найдена");
    return item;
  }
  const update = (row: PlanRow, patch: Partial<Selection>) => {
    setEdits((old) => ({ ...old, [row.id]: { ...old[row.id], ...patch } }));
    invalidate();
  };

  // Reserve one tab during the click. Only navigate after the server records the handoff.
  const pendingTab = useRef<Window | null>(null);
  const [notice, setNotice] = useState<{ id: string; text: string }>();
  async function finishTab(rows: DeliveryRow[]) {
    const tab = pendingTab.current;
    pendingTab.current = null;
    if (!tab || tab.closed) return;
    for (const row of rows) {
      for (const c of ["telegram", "hh", "site"] as const) {
        const address = row.channels[c];
        if (!address || row.status[c] !== "manual") continue;
        const url = destination(c, address, row.draft);
        if (url) {
          if (c === "telegram") {
            setNotice({
              id: row.id,
              text: await prepareTelegram(row, url, tab),
            });
            return;
          }
          try {
            tab.location.replace(url);
          } catch {
            /* Manual links remain in delivery results. */
          }
          return;
        }
      }
    }
    tab.close();
  }
  const dispatch = useMutation({
    mutationFn: async ({
      saveOnly,
      ...plan
    }: {
      input: PlanInput;
      review: string;
      saveOnly: boolean;
    }) =>
      fetchApi<{ rows: DeliveryRow[] }>(
        saveOnly ? "/local-agents/plans/save" : "/local-agents/plans/dispatch",
        {
          method: "POST",
          body: JSON.stringify({ ...plan, confirm: true }),
        },
      ),
    onSuccess: async (data) => {
      await finishTab(data.rows);
      setDelivered(data.rows);
    },
    onError: () => {
      void finishTab([]);
      void options.refetch();
    },
    onSettled: () => {
      client.invalidateQueries({ queryKey: ["jobs"] });
    },
  });

  const selected = rows.filter((row) => selection(row).selected);
  const matching = (cvs.data ?? []).filter(
    (cv) => cv.market === market && cv.language === language,
  );
  const importCv = useMutation({
    mutationFn: () =>
      fetchApi<CvVersion>("/local-agents/plans/import-resume", {
        method: "POST",
        body: JSON.stringify({ id: ids[0], language }),
      }),
    onSuccess: (cv) => {
      setMarket(cv.market);
      setLanguage(cv.language);
      resetPdf();
      setCvId(cv.id);
      invalidate();
      void client.invalidateQueries({ queryKey: ["local-agents", "cvs"] });
    },
  });
  const [library, setLibrary] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const letter = useMutation({
    mutationFn: async ({ row }: { row: PlanRow; at: number }) => {
      if (!facts.trim()) {
        setShowProfile(true);
        throw new Error("Сохраните основу письма в разделе резюме.");
      }
      try {
        const model = (
          await fetchApi<{ choices: { letter: string } }>(
            "/local-agents/models",
          )
        ).choices.letter;
        const ranked = await fetchApi<{ text: string }>(
          "/local-agents/models/preview",
          {
            method: "POST",
            body: JSON.stringify({
              task: "letter",
              language,
              model,
              facts: facts.trim(),
              text: [row.title, row.company, row.description]
                .filter(Boolean)
                .join("\n")
                .slice(0, 5000),
            }),
          },
        );
        return {
          text: composeLetter(row, language, facts, ranked.text),
          fallback: false,
        };
      } catch {
        return { text: composeLetter(row, language, facts), fallback: true };
      }
    },
    onSuccess: (value, { row, at }) => {
      if (
        at === revision.current &&
        client.getQueryData<Record<string, string>>([
          "local-agents",
          "letter-background",
        ])?.[language] === facts
      )
        update(row, { draft: value.text });
    },
  });
  const pdf = useMutation({
    mutationFn: async (id: string) => {
      const file = await fetchBlobApi(
        "/local-agents/cvs/" + encodeURIComponent(id) + "/file",
      );
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    },
  });

  const incomplete = selected.some((r) => !selection(r).channels.length);
  const input: PlanInput | null =
    attempted || !selected.length || incomplete || cvs.isPending
      ? null
      : {
          mode,
          market,
          language,
          ...(cvId ? { cvId } : {}),
          items: selected.map((row) => ({
            id: row.id,
            ...(row.saved ? { editKey: deliveryKey(row.saved) } : {}),
            ...(addresses[row.id] ? { addresses: addresses[row.id] } : {}),
            ...(overrides[row.id] ? { cvId: overrides[row.id] } : {}),
            draft: selection(row).draft,
            channels: selection(row).channels,
          })),
        };
  const review = usePlanReview(input, rows, cvs.dataUpdatedAt);
  const result = review.result;
  const emailCount = selected.filter((r) =>
    selection(r).channels.includes("email"),
  ).length;
  const manualCount =
    selected.reduce((sum, r) => sum + selection(r).channels.length, 0) -
    emailCount;
  const actionLabel = emailCount
    ? "Отправить"
    : manualCount === 1 && selected.length === 1
      ? "Открыть " + labels[selection(selected[0]).channels[0]]
      : "Открыть каналы";
  function send(saveOnly = false) {
    if (
      sending.current ||
      !input ||
      !result ||
      review.blocked ||
      mode !== "manual" ||
      letter.isPending
    )
      return;
    sending.current = true;
    if (!saveOnly && manualCount) {
      try {
        const tab = window.open("about:blank", "_blank");
        if (tab) {
          tab.opener = null;
          tab.document.title = "JobOps";
          tab.document.body.textContent = "Подготовка отклика…";
          pendingTab.current = tab;
        }
      } catch {
        pendingTab.current = null;
      }
    }
    setAttempted(true);
    dispatch.mutate({ input, review: result.review, saveOnly });
  }
  const selectAll = (selected: boolean) => {
    setEdits(
      Object.fromEntries(
        rows.map((row) => [row.id, { ...edits[row.id], selected }]),
      ),
    );
    invalidate();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[94dvh] gap-3 w-[calc(100%_-_1.5rem)] max-w-5xl overflow-y-auto rounded-xl p-4 sm:p-5 [overflow-wrap:anywhere]">
        <div className="flex items-center justify-between gap-2 pr-7">
          <DialogTitle>
            {attempted
              ? dispatch.variables?.saveOnly
                ? "Черновик"
                : "Отправка отклика"
              : editing
                ? "Изменить отклик"
                : "Отклик"}
          </DialogTitle>
          {!attempted && !!rows.length && (
            <button
              type="button"
              className="text-xs font-medium text-primary hover:underline"
              onClick={() => setLibrary(!library)}
            >
              {library ? "Скрыть библиотеку" : "Библиотека резюме"}
            </button>
          )}
        </div>
        <DialogDescription className="sr-only">
          Письмо, резюме и каналы отправки
        </DialogDescription>
        {hold && (
          <p role="alert" className="text-sm text-amber-600">
            {hold}. Проверьте ограничения компании перед откликом.
          </p>
        )}
        {attempted && dispatch.isPending && (
          <output>
            Идёт подготовка каналов. Результат сохранится в деталях вакансии.
          </output>
        )}
        {!attempted && (!saved.length || !!rows.length) && (
          <>
            {editing && (
              <div className="flex items-center justify-between gap-2 text-sm">
                <span>
                  Выберите нужные каналы. Предыдущая версия останется в истории.
                </span>
                <button
                  type="button"
                  className="underline"
                  onClick={() => change()}
                >
                  Назад без изменений
                </button>
              </div>
            )}
            {options.isLoading && <p>Загрузка вакансий…</p>}
            {(options.error || cvs.error) && (
              <p role="alert">{options.error?.message || cvs.error?.message}</p>
            )}
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-[1fr_1fr_2fr]">
              <label>
                Рынок
                <select
                  className="w-full rounded border bg-background"
                  value={market}
                  onChange={(e) => {
                    const value = e.target.value as PlanInput["market"];
                    setMarket(value);
                    setLanguage(value === "ru" ? "ru" : "en");
                    resetPdf();
                    invalidate();
                  }}
                >
                  <option value="ru">Россия</option>
                  <option value="international">Международный</option>
                </select>
              </label>
              <label>
                Язык
                <select
                  className="w-full rounded border bg-background"
                  value={language}
                  onChange={(e) => {
                    setLanguage(e.target.value as PlanInput["language"]);
                    resetPdf();
                    invalidate();
                  }}
                >
                  <option value="ru">Русский</option>
                  <option value="en">English</option>
                </select>
              </label>
              <label className="col-span-2 sm:col-span-1">
                Резюме
                <select
                  className="w-full rounded border bg-background"
                  value={cvId}
                  onChange={(e) => {
                    setCvId(e.target.value);
                    invalidate();
                  }}
                >
                  <option value="">Автовыбор по компании</option>
                  {matching.map((cv) => (
                    <option key={cv.id} value={cv.id}>
                      {cv.title} · v{cv.version}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {!matching.length &&
              !cvs.isPending &&
              (market === "ru") === (language === "ru") && (
                <Button
                  variant="outline"
                  disabled={importCv.isPending}
                  onClick={() => importCv.mutate()}
                >
                  Импортировать настроенный PDF · {language.toUpperCase()}
                </Button>
              )}
            {importCv.isError && <p role="alert">{importCv.error.message}</p>}{" "}
            {library && <CvLibraryPanel initialLanguage={language} />}
            {!matching.length && !cvs.isPending && (
              <p className="text-sm text-muted-foreground">
                Нет PDF для выбранного рынка и языка. Добавьте резюме выше.
              </p>
            )}
            {!facts.trim() && !profile.isPending && !library && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowProfile((v) => !v)}
              >
                {showProfile ? "Скрыть основу" : "Настроить основу письма"}
              </Button>
            )}
            {showProfile && !library && (
              <LetterProfile key={language} initial={language} />
            )}
            {letter.isError && !facts.trim() && (
              <p role="alert">{letter.error.message}</p>
            )}
            {rows.length > 1 && (
              <div className="flex gap-3 text-sm">
                <button type="button" onClick={() => selectAll(true)}>
                  Выбрать все
                </button>
                <button type="button" onClick={() => selectAll(false)}>
                  Снять выбор
                </button>
              </div>
            )}
            {rows.length > 1 && (
              <div className="flex flex-wrap gap-2 text-sm">
                <span>Каналы для выбранных</span>
                {channels.map((c) => {
                  const available = selected.filter((r) => r.channels[c]);
                  if (!available.length) return null;
                  const checked = available.every((r) =>
                    selection(r).channels.includes(c),
                  );
                  return (
                    <label key={c} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setEdits((old) => ({
                            ...old,
                            ...Object.fromEntries(
                              available.map((r) => {
                                const item = selection(r);
                                return [
                                  r.id,
                                  {
                                    ...old[r.id],
                                    channels: checked
                                      ? item.channels.filter((k) => k !== c)
                                      : [...new Set([...item.channels, c])],
                                  },
                                ];
                              }),
                            ),
                          }));
                          invalidate();
                        }}
                      />
                      {labels[c]} ({available.length})
                    </label>
                  );
                })}
              </div>
            )}
            {rows.map((row) => {
              const item = selection(row);
              const checked = result?.rows.find((r) => r.id === row.id);
              const cv = checked?.cv;
              const info = matching.find((v) => v.id === cv?.id);
              return (
                <article
                  key={row.id}
                  className="space-y-2 rounded-xl border p-3"
                >
                  <div className="flex items-center gap-2 font-semibold">
                    {rows.length > 1 && (
                      <input
                        aria-label={row.title}
                        type="checkbox"
                        checked={item.selected}
                        onChange={(e) =>
                          update(row, { selected: e.target.checked })
                        }
                      />
                    )}
                    {row.title} · {row.company}
                  </div>
                  {row.warning && (
                    <p className="text-xs text-amber-600">{row.warning}</p>
                  )}
                  {item.selected && (
                    <>
                      <div className="grid gap-4 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                        <div className="min-w-0 space-y-2">
                          <VacancyBrief row={row} />
                          <div className="flex items-center justify-between gap-2">
                            <strong className="text-sm">
                              Сопроводительное
                            </strong>
                            {
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={letter.isPending || profile.isPending}
                                onClick={() =>
                                  letter.mutate({ row, at: revision.current })
                                }
                              >
                                {letter.isPending &&
                                letter.variables.row.id === row.id
                                  ? "Подготовка…"
                                  : item.draft
                                    ? "Переписать моделью"
                                    : "Создать сопроводительное"}
                              </Button>
                            }
                          </div>
                          {letter.variables?.row.id === row.id &&
                            letter.data?.fallback && (
                              <p className="text-xs text-muted-foreground">
                                Модель недоступна. Примеры подобраны по
                                совпадениям с вакансией.
                              </p>
                            )}
                          {!row.description?.trim() && (
                            <p className="text-xs text-muted-foreground">
                              Нет описания. Подбор только по названию.
                            </p>
                          )}
                          <textarea
                            maxLength={12000}
                            rows={8}
                            placeholder="Введите сопроводительное письмо"
                            aria-label={`Текст: ${row.title}`}
                            className="w-full rounded-lg border bg-background p-3 text-sm leading-relaxed"
                            value={item.draft}
                            onChange={(e) =>
                              update(row, { draft: e.target.value })
                            }
                          />
                        </div>
                        <div className="min-w-0 space-y-3">
                          {rows.length > 1 && matching.length > 0 && (
                            <label className="block text-sm">
                              PDF для этой вакансии
                              <select
                                className="w-full rounded border bg-background p-1"
                                value={overrides[row.id] || ""}
                                onChange={(e) => {
                                  setOverrides({
                                    ...overrides,
                                    [row.id]: e.target.value,
                                  });
                                  invalidate();
                                }}
                              >
                                <option value="">
                                  Как в настройках группы
                                </option>
                                {matching.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    {v.title} · v{v.version}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3 text-sm">
                            <div>
                              {cv ? (
                                <>
                                  <strong>
                                    {cv.title} · v{cv.version}
                                  </strong>
                                  {!cvId && !overrides[row.id] && (
                                    <span className="ml-2 text-xs text-muted-foreground">
                                      Автовыбор
                                    </span>
                                  )}
                                  <Experience id={cv.id} />
                                  {info?.description && (
                                    <p className="line-clamp-3 text-xs text-muted-foreground">
                                      {info.description}
                                    </p>
                                  )}
                                </>
                              ) : review.checking ? (
                                "Подбираем PDF…"
                              ) : (
                                "PDF не выбран"
                              )}
                            </div>
                            {cv && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={pdf.isPending}
                                onClick={() => pdf.mutate(cv.id)}
                              >
                                Открыть PDF
                              </Button>
                            )}
                          </div>
                          <fieldset className="grid gap-1.5">
                            <legend className="mb-2 text-sm font-semibold">
                              Каналы
                            </legend>
                            {channels
                              .filter((c) => !!row.channels[c])
                              .map((channel) => (
                                <label
                                  key={channel}
                                  className="flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-sm has-[:checked]:border-primary/60 has-[:checked]:bg-primary/5"
                                >
                                  <input
                                    type="checkbox"
                                    checked={item.channels.includes(channel)}
                                    onChange={(e) =>
                                      update(row, {
                                        channels: e.target.checked
                                          ? [...item.channels, channel]
                                          : item.channels.filter(
                                              (c) => c !== channel,
                                            ),
                                      })
                                    }
                                  />
                                  <span className="min-w-0">
                                    <span className="font-medium">
                                      {labels[channel]} ·{" "}
                                      {channel === "email"
                                        ? "Gmail"
                                        : "вручную"}
                                    </span>
                                    <span className="block text-xs text-muted-foreground">
                                      {row.channels[channel]}
                                    </span>
                                  </span>
                                </label>
                              ))}
                            {row.saved &&
                              Array.from(deliveredChannels(row.saved)).map(
                                (c) => (
                                  <p
                                    key={c}
                                    className="text-sm text-muted-foreground"
                                  >
                                    {labels[c]} · уже отправлено
                                  </p>
                                ),
                              )}
                            <button
                              type="button"
                              className="text-left text-sm font-medium text-primary"
                              onClick={() =>
                                setAdding(adding === row.id ? "" : row.id)
                              }
                            >
                              {adding === row.id
                                ? "Готово"
                                : "+ Добавить или изменить канал"}
                            </button>
                            {adding === row.id &&
                              channels
                                .filter(
                                  (c) =>
                                    !row.saved ||
                                    !deliveredChannels(row.saved).has(c),
                                )
                                .map((c) => (
                                  <label key={c} className="text-xs">
                                    {labels[c]}
                                    <input
                                      className="mt-1 w-full rounded border bg-background p-2 text-sm"
                                      placeholder={
                                        c === "telegram"
                                          ? "@username"
                                          : c === "email"
                                            ? "hr@example.org"
                                            : "https://…"
                                      }
                                      value={row.channels[c] ?? ""}
                                      onChange={(e) => {
                                        const raw = e.target.value.trim();
                                        const value =
                                          c === "telegram" && raw
                                            ? "@" +
                                              raw
                                                .replace(
                                                  /^(?:https?:\/\/t\.me\/|@)/i,
                                                  "",
                                                )
                                                .replace(/\/$/, "")
                                            : raw;
                                        setAddresses((old) => ({
                                          ...old,
                                          [row.id]: {
                                            ...old[row.id],
                                            [c]: value,
                                          },
                                        }));
                                        update(row, {
                                          channels: value
                                            ? [
                                                ...new Set([
                                                  ...item.channels,
                                                  c,
                                                ]),
                                              ]
                                            : item.channels.filter(
                                                (k) => k !== c,
                                              ),
                                        });
                                      }}
                                    />
                                  </label>
                                ))}
                          </fieldset>
                        </div>
                      </div>
                      {checked?.issues
                        .filter(
                          (i) =>
                            i !== row.warning &&
                            !i.includes("проверьте форму вручную"),
                        )
                        .map((i) => (
                          <p
                            key={i}
                            role="alert"
                            className="text-xs text-amber-600"
                          >
                            {i}
                          </p>
                        ))}
                    </>
                  )}
                </article>
              );
            })}
            {pdf.isError && <p role="alert">{pdf.error.message}</p>}
            {review.error && (
              <p role="alert">
                {review.error}{" "}
                <button
                  type="button"
                  className="underline"
                  onClick={review.retry}
                >
                  Проверить ещё раз
                </button>
              </p>
            )}
            <footer className="sticky -bottom-4 flex flex-wrap items-center justify-between gap-3 border-t bg-background py-3 sm:-bottom-5">
              <div className="min-w-0 flex-1 text-xs text-muted-foreground">
                {incomplete ? (
                  "Выберите канал для каждой вакансии."
                ) : !selected.length ? (
                  "Выберите вакансию."
                ) : (
                  <>
                    {emailCount > 0 && <p>Через Gmail сразу · {emailCount}</p>}
                    {selected.some((row) =>
                      selection(row).channels.includes("telegram"),
                    ) && (
                      <p>
                        При открытии Telegram PDF заменит содержимое буфера
                        Windows. В чате нажмите Ctrl+V.
                      </p>
                    )}
                    {manualCount > 0 && (
                      <p>
                        Вручную · {manualCount}. Откроется{" "}
                        {manualCount > 1
                          ? "первый канал, остальные — в результатах"
                          : "канал"}
                        .
                      </p>
                    )}
                  </>
                )}
                <label className="mt-1 flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={mode === "auto"}
                    onChange={(e) =>
                      setMode(e.target.checked ? "auto" : "manual")
                    }
                  />
                  Проверить авторежим без отправки
                </label>
              </div>
              {mode === "manual" && selected.length === 1 && (
                <Button
                  variant="outline"
                  onClick={() => send(true)}
                  disabled={
                    !input ||
                    review.blocked ||
                    letter.isPending ||
                    dispatch.isPending
                  }
                >
                  Сохранить черновик
                </Button>
              )}
              {mode === "manual" ? (
                <Button
                  className="min-w-32"
                  disabled={
                    !input ||
                    review.blocked ||
                    letter.isPending ||
                    dispatch.isPending
                  }
                  onClick={() => send()}
                >
                  {actionLabel}
                </Button>
              ) : (
                <span className="text-sm">Без отправки</span>
              )}
            </footer>
          </>
        )}
        {!!saved.length && (
          <DeliveryActions rows={saved} resumed onEdit={change} />
        )}
        {dispatch.isError && (
          <p role="alert">
            {dispatch.variables?.input.items.every((item) =>
              saved.some((s) => s.id === item.id),
            )
              ? "Показан сохранённый отклик."
              : dispatch.error.message}{" "}
            {!dispatch.variables?.saveOnly &&
              dispatch.variables?.input.items.some(
                (item) =>
                  item.channels.includes("email") &&
                  !saved.some((s) => s.id === item.id),
              ) &&
              "Проверьте исходящие Gmail перед повтором."}
          </p>
        )}
        {dispatch.isError && (
          <Button variant="outline" onClick={() => change()}>
            Вернуться к отклику
          </Button>
        )}
        {!!delivered.length && (
          <DeliveryActions
            rows={delivered}
            initialNotice={notice}
            onEdit={change}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
