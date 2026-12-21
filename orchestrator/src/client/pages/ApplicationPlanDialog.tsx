import type {
  DeliveryRow,
  PlanChannel,
  PlanInput,
  PlanResult,
  PlanRow,
} from "@shared/application-plan";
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
import { DeliveryActions } from "./DeliveryActions";
import { LetterProfile, useLetterProfile } from "./LetterProfile";

const channels: PlanChannel[] = ["telegram", "email", "hh", "site"];
const labels: Record<PlanChannel, string> = {
  telegram: "Telegram",
  email: "Email",
  hh: "hh",
  site: "Сайт",
};
type Selection = { selected: boolean; draft: string; channels: PlanChannel[] };

export function ApplicationPlanDialog({
  ids,
  hold,
  close,
}: {
  ids: string[];
  hold?: string;
  close: () => void;
}) {
  const options = useQuery({
    queryKey: ["application-plan-options", ids],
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
  const [edits, setEdits] = useState<Record<string, Selection>>({});
  const [preferred, setMarket] = useState<PlanInput["market"]>();
  const market = preferred ?? options.data?.[0]?.market ?? "ru";
  const [lang, setLanguage] = useState<PlanInput["language"]>();
  const language = lang ?? (market === "ru" ? "ru" : "en");
  const [mode, setMode] = useState<PlanInput["mode"]>("manual");
  const [cvId, setCvId] = useState("");
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  function resetPdf() {
    setCvId("");
    setOverrides({});
  }
  const [result, setResult] = useState<PlanResult | null>(null);
  const [reviewed, setReviewed] = useState<{
    input: PlanInput;
    review: string;
  } | null>(null);
  const [delivered, setDelivered] = useState<DeliveryRow[]>([]);
  const [attempted, setAttempted] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const client = useQueryClient();
  const revision = useRef(0);
  const invalidate = () => {
    setResult(null);
    setReviewed(null);
    setConfirmed(false);
    revision.current++;
  };
  const selection = (row: PlanRow): Selection =>
    edits[row.id] ?? {
      selected: !!Object.keys(row.channels).length,
      draft: row.draft,
      channels: channels.filter((c) => !!row.channels[c]),
    };
  const update = (row: PlanRow, patch: Partial<Selection>) => {
    setEdits((old) => ({ ...old, [row.id]: { ...selection(row), ...patch } }));
    invalidate();
  };
  const preview = useMutation({
    mutationFn: async ({ input }: { input: PlanInput; revision: number }) =>
      fetchApi<PlanResult>("/local-agents/plans/preview", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: (data, variables) => {
      if (variables.revision !== revision.current) return;
      const checked = data.rows.map((r) => {
        const old = options.data?.find((v) => v.id === r.id);
        if (
          !old ||
          old.company !== r.company ||
          old.title !== r.title ||
          channels.some(
            (c) => r.channels[c] && r.channels[c] !== old.channels[c],
          )
        )
          return {
            ...r,
            issues: [
              "Данные изменились. Сверьте нового адресата и откройте план заново.",
              ...r.issues,
            ],
          };
        return r;
      });
      setResult({ ...data, rows: checked });
      setReviewed({ input: variables.input, review: data.review });
    },
  });
  const dispatch = useMutation({
    mutationFn: async (plan: { input: PlanInput; review: string }) =>
      fetchApi<{ rows: DeliveryRow[] }>("/local-agents/plans/dispatch", {
        method: "POST",
        body: JSON.stringify({ ...plan, confirm: true }),
      }),
    onSuccess: (data) => {
      setDelivered(data.rows);
    },
    onSettled: () => {
      client.invalidateQueries({ queryKey: ["jobs"] });
    },
  });
  const rows = options.data ?? [];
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
  const profile = useLetterProfile();
  const facts = profile.data?.[language] ?? "";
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
  const submit = () => {
    invalidate();
    preview.mutate({
      revision: revision.current,
      input: {
        mode,
        market,
        language,
        ...(cvId ? { cvId } : {}),
        items: selected.map((row) => ({
          id: row.id,
          ...(overrides[row.id] ? { cvId: overrides[row.id] } : {}),
          draft: selection(row).draft,
          channels: selection(row).channels,
        })),
      },
    });
  };
  const selectAll = (selected: boolean) => {
    setEdits(
      Object.fromEntries(
        rows.map((row) => [row.id, { ...selection(row), selected }]),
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
      <DialogContent className="max-h-[90dvh] w-[calc(100%_-_1.5rem)] max-w-2xl overflow-y-auto rounded-xl p-4 sm:p-6 [overflow-wrap:anywhere]">
        <DialogTitle>План отклика</DialogTitle>
        {hold && (
          <p role="alert" className="text-sm text-amber-600">
            {hold}. Проверьте ограничения компании перед откликом.
          </p>
        )}
        <DialogDescription>
          Сначала выберите резюме и каналы, затем проверьте письмо. Gmail
          отправит письма только после подтверждения. Telegram, hh.ru и сайт —
          вручную.
        </DialogDescription>
        <div className="flex flex-wrap gap-2">
          {(["manual", "auto"] as const).map((m) => (
            <Button
              size="sm"
              key={m}
              aria-pressed={mode === m}
              variant={mode === m ? "default" : "outline"}
              onClick={() => {
                setMode(m);
                invalidate();
              }}
            >
              {m === "manual" ? "Ручной режим" : "Проверить авторежим"}
            </Button>
          ))}
        </div>
        {attempted && dispatch.isPending && (
          <output>
            Идёт подготовка каналов. Результат сохранится в деталях вакансии.
          </output>
        )}
        {!attempted && (
          <>
            {options.isLoading && <p>Загрузка вакансий…</p>}
            {(options.error || cvs.error) && (
              <p role="alert">{options.error?.message || cvs.error?.message}</p>
            )}
            <div className="my-3 grid gap-2 sm:grid-cols-3">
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
              <label>
                Резюме
                <select
                  className="w-full rounded border bg-background"
                  value={cvId}
                  onChange={(e) => {
                    setCvId(e.target.value);
                    invalidate();
                  }}
                >
                  <option value="">Авто по компании</option>
                  {matching.map((cv) => (
                    <option key={cv.id} value={cv.id}>
                      {cv.title} · v{cv.version}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setLibrary(!library);
                invalidate();
              }}
            >
              {library ? "Вернуться к плану" : "Загрузить или обновить резюме"}
            </Button>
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
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                {profile.isPending
                  ? "Загрузка основы…"
                  : facts.trim()
                    ? "Общее сопроводительное · " + language.toUpperCase()
                    : profile.isError
                      ? "Не удалось загрузить основу"
                      : "Добавьте общее сопроводительное · " +
                        language.toUpperCase()}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setLibrary(false);
                  setShowProfile((v) => !v);
                }}
              >
                {showProfile ? "Скрыть основу" : "Настроить основу"}
              </Button>
            </div>
            {showProfile && !library && (
              <LetterProfile key={language} initial={language} />
            )}
            {letter.isError && !facts.trim() && (
              <p role="alert">{letter.error.message}</p>
            )}
            <div className="flex gap-3 text-sm">
              <button type="button" onClick={() => selectAll(true)}>
                Выбрать все
              </button>
              <button type="button" onClick={() => selectAll(false)}>
                Снять выбор
              </button>
            </div>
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
                                    ...item,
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
              return (
                <article
                  key={row.id}
                  className="my-3 space-y-2 rounded border p-3"
                >
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={(e) =>
                        update(row, { selected: e.target.checked })
                      }
                    />
                    {row.title} · {row.company}
                  </label>
                  {row.warning && <p className="text-sm">{row.warning}</p>}
                  {item.selected && (
                    <>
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
                            <option value="">Как в настройках группы</option>
                            {matching.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.title} · v{v.version}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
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
                              ? "Переписать локально"
                              : "Создать сопроводительное"}
                        </Button>
                      }
                      {letter.variables?.row.id === row.id &&
                        letter.data?.fallback && (
                          <p className="text-xs text-muted-foreground">
                            Модель недоступна. Примеры подобраны по совпадениям
                            с вакансией.
                          </p>
                        )}
                      {!row.description?.trim() && (
                        <p className="text-xs text-muted-foreground">
                          Нет описания. Подбор только по названию.
                        </p>
                      )}
                      <textarea
                        maxLength={12000}
                        rows={4}
                        placeholder="Введите сопроводительное письмо"
                        aria-label={`Текст: ${row.title}`}
                        className="w-full rounded border bg-background p-2"
                        value={item.draft}
                        onChange={(e) => update(row, { draft: e.target.value })}
                      />
                      <div className="space-y-1">
                        {channels.map((channel) => (
                          <label
                            key={channel}
                            className="flex items-center gap-2 text-sm [overflow-wrap:anywhere]"
                          >
                            <input
                              type="checkbox"
                              disabled={!row.channels[channel]}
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
                            {labels[channel]} ·{" "}
                            {row.channels[channel] || "нет контакта"}
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                </article>
              );
            })}
            {selected.some((r) => !selection(r).channels.length) && (
              <p role="alert">
                Выберите хотя бы один канал у каждой отмеченной вакансии.
              </p>
            )}
            <Button
              disabled={
                !selected.length ||
                selected.some((r) => !selection(r).channels.length) ||
                preview.isPending ||
                letter.isPending
              }
              onClick={submit}
            >
              Проверить без отправки
            </Button>
            {pdf.isError && <p role="alert">{pdf.error.message}</p>}
            {preview.isError && <p role="alert">{preview.error.message}</p>}
            {result && (
              <section aria-live="polite" className="mt-4 space-y-3">
                <h3 className="font-semibold">Результат проверки</h3>
                {result.rows.map((row) => (
                  <article key={row.id} className="rounded border p-3">
                    <h4>
                      {row.title} · {row.company}
                    </h4>
                    <p>
                      {row.cv
                        ? `${row.cv.title} · v${row.cv.version}`
                        : "Резюме не найдено"}
                    </p>
                    {row.cv && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => row.cv && pdf.mutate(row.cv.id)}
                      >
                        Открыть PDF
                      </Button>
                    )}
                    <p className="whitespace-pre-wrap">{row.draft}</p>
                    {channels.map(
                      (c) =>
                        row.channels[c] && (
                          <p key={c}>
                            {labels[c]} · {row.channels[c]}
                          </p>
                        ),
                    )}
                    {row.issues.map((issue) => (
                      <p
                        className="text-sm text-amber-600"
                        role="alert"
                        key={issue}
                      >
                        {issue}
                      </p>
                    ))}
                  </article>
                ))}
                {mode === "manual" && reviewed && !attempted && (
                  <div className="space-y-2">
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />
                      Я проверил, что вакансии открыты, и сверил адресатов и
                      письма.
                    </label>
                    <Button
                      disabled={
                        !confirmed ||
                        !result.rows.length ||
                        result.rows.some(
                          (r) =>
                            !r.cv ||
                            !r.draft.trim() ||
                            !Object.values(r.channels).some(Boolean) ||
                            r.issues.some((issue) =>
                              /Вакансия закрыта|Уже есть попытка Gmail|Нет адресата|Данные изменились/.test(
                                issue,
                              ),
                            ),
                        ) ||
                        dispatch.isPending
                      }
                      onClick={() => {
                        const recipients = result.rows
                          .flatMap((r) =>
                            Object.entries(r.channels)
                              .filter(([, v]) => !!v)
                              .map(([k, v]) => r.title + " · " + k + ": " + v),
                          )
                          .join("\n");
                        if (
                          !window.confirm(
                            (result.rows.some((r) => r.channels.email)
                              ? "Отправить письма через Gmail сейчас? Остальные каналы откроются для ручной отправки."
                              : "Сохранить план для ручной отправки? Сообщения не отправятся.") +
                              "\n" +
                              recipients,
                          )
                        )
                          return;
                        setAttempted(true);
                        dispatch.mutate(reviewed);
                      }}
                    >
                      {result.rows.some((r) => r.channels.email)
                        ? "Отправить через Gmail · " +
                          result.rows.filter((r) => r.channels.email).length
                        : "Подготовить ручную отправку"}
                    </Button>
                  </div>
                )}
              </section>
            )}
          </>
        )}
        {dispatch.isError && (
          <p role="alert">
            {dispatch.error.message} Проверьте журнал в деталях вакансии и папку
            «Отправленные» перед повтором.
          </p>
        )}
        {!!delivered.length && <DeliveryActions rows={delivered} />}
      </DialogContent>
    </Dialog>
  );
}
