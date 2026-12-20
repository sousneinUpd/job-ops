import {
  countries,
  type DiscoveryState,
  defaultSearch,
  type Opportunity,
  type Region,
  regions,
  type SearchSettings,
  type VacancyCheck,
} from "@shared/discovery";
import type { AgentState } from "@shared/local-agents";
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fetchApi } from "../api/core";

const names: Record<Region, string> = { ru: "РФ", cis: "СНГ", world: "Мир" };
const categories = {
  worldwide: "Удалёнка по миру",
  contract: "Контракт",
  visa: "Визовая поддержка",
  review: "Уточнить условия",
};
const agentKey = ["local-agents"] as const;
const discoveryKey = ["local-agents", "discovery"] as const;
const settingsKey = ["local-agents", "discovery", "settings"] as const;
const viewedKey = [...discoveryKey, "viewed"] as const;
type ViewChange = { url: string; viewed: boolean };
const statusNames = {
  open: "Открыта",
  closed: "Закрыта",
  unknown: "Статус неизвестен",
};
const regionNames = {
  restricted: "Есть ограничения по региону",
  review: "Уточнить регион",
  worldwide: "По всему миру",
  domestic: "Внутри страны",
};

function VacancyActions({
  hit,
  revision,
  saved,
  busy,
  onAdd,
}: {
  hit: Opportunity;
  revision: DiscoveryState["updatedAt"];
  saved?: string;
  busy: boolean;
  onAdd: (hit: Opportunity) => void;
}) {
  const client = useQueryClient();
  const check = useMutation({
    mutationFn: () =>
      fetchApi<VacancyCheck>("/local-agents/discovery/check", {
        method: "POST",
        body: JSON.stringify({ url: hit.url }),
      }),
  });
  const result = check.data;
  const [confirm, setConfirm] = useState(false);
  const blocked =
    hit.duplicate || !!saved || busy || (!hit.description && !hit.feedImport);
  function proceed(value: VacancyCheck, confirmed: boolean) {
    const current = client.getQueryData<DiscoveryState>(discoveryKey);
    if (
      !current ||
      (current.updatedAt ?? null) !== revision ||
      !current.hits.some((h) => h.url === hit.url && !h.duplicate) ||
      value.state === "closed"
    )
      return;
    if (
      !confirmed &&
      (value.state === "unknown" ||
        value.region === "restricted" ||
        value.region === "review")
    ) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    onAdd(hit);
  }
  function verify(save: boolean) {
    setConfirm(false);
    check.mutate(undefined, {
      onSuccess: (value) => {
        if (save) proceed(value, false);
      },
    });
  }
  function requestAdd() {
    const age = result ? Date.now() - Date.parse(result.checked) : Number.NaN;
    if (result && age >= 0 && age < 300000) proceed(result, confirm);
    else verify(true);
  }
  return (
    <>
      {result && (
        <output className="w-full text-xs break-words">
          <strong>
            {statusNames[result.state]} · {regionNames[result.region]}
          </strong>
          {" · "}
          <time dateTime={result.checked}>
            {new Date(result.checked).toLocaleString("ru-RU")}
          </time>
          <br />
          {result.note} {result.reason}
        </output>
      )}
      {check.isError && (
        <p role="alert" className="w-full text-xs text-destructive">
          Не удалось проверить вакансию. Повторите проверку.
        </p>
      )}
      {confirm && (
        <p role="alert" className="w-full text-xs">
          Проверьте условия. Сохранить в «Создано» без отправки отклика?
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        disabled={check.isPending || busy}
        onClick={() => verify(false)}
      >
        {check.isPending
          ? "Проверяем…"
          : result || check.isError
            ? "Проверить ещё раз"
            : "Проверить"}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={blocked || check.isPending || result?.state === "closed"}
        onClick={requestAdd}
      >
        {saved ??
          (hit.duplicate
            ? "Уже существует"
            : confirm
              ? "Сохранить без отклика"
              : "Добавить в «Создано»")}
      </Button>
      {confirm && (
        <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
          Отмена
        </Button>
      )}
    </>
  );
}
export function VacancySearchPanel() {
  const client = useQueryClient();
  const [draft, setDraft] = useState<SearchSettings | null>(null);
  const [editing, setEditing] = useState(false);
  const [category, setCategory] = useState("all");
  const [region, setRegion] = useState<Region | "all">("all");
  const [hideDuplicates, setHideDuplicates] = useState(true);
  const [hideViewed, setHideViewed] = useState(false);
  const [saved, setSaved] = useState<Record<string, string>>({});
  const agents = useQuery({
    queryKey: agentKey,
    queryFn: () => fetchApi<AgentState>("/local-agents"),
    refetchInterval: ({ state }) =>
      state.data?.runs.some(
        (r) => r.status === "queued" || r.status === "running",
      )
        ? 1200
        : 15000,
  });
  const active = agents.data?.runs.some(
    (r) =>
      r.task === "discovery" &&
      ["queued", "running", "waiting-network"].includes(r.status),
  );
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !active)
      void client.invalidateQueries({ queryKey: discoveryKey, exact: true });
    wasActive.current = !!active;
  }, [active, client]);
  const discovery = useQuery({
    queryKey: discoveryKey,
    queryFn: () => fetchApi<DiscoveryState>("/local-agents/discovery"),
  });
  const settings = useQuery({
    queryKey: settingsKey,
    queryFn: () => fetchApi<SearchSettings>("/local-agents/discovery/settings"),
  });
  const value = draft ?? settings.data ?? defaultSearch;
  const changed =
    !!draft && JSON.stringify(draft) !== JSON.stringify(settings.data);
  const valid =
    value.regions.length > 0 &&
    (!value.regions.includes("cis") || value.countries.length > 0);
  const save = useMutation({
    mutationFn: (body: SearchSettings) =>
      fetchApi<SearchSettings>("/local-agents/discovery/settings", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: (s) => {
      client.setQueryData(settingsKey, s);
      setDraft(null);
    },
  });
  const run = useMutation({
    mutationFn: () =>
      fetchApi<AgentState>("/local-agents", {
        method: "POST",
        body: JSON.stringify({ action: "run", task: "discovery" }),
      }),
    onSuccess: (s) => {
      client.setQueryData(agentKey, s);
      setRegion("all");
      setCategory("all");
    },
  });
  const add = useMutation({
    mutationFn: (hit: Opportunity) =>
      fetchApi<{ id: string; duplicate: boolean }>("/interviews", {
        method: "POST",
        body: JSON.stringify({
          url: hit.url,
          title: hit.title,
          company: hit.company,
          description: hit.description,
          feedImport: hit.feedImport ?? false,
          feedSalary: hit.salary?.slice(0, 250),
          outlineProvider: "local",
        }),
      }),
    onSuccess: (r, h) => {
      toast.success(r.duplicate ? "Уже на доске" : "Добавлено в «Создано»");
      setSaved((p) => ({
        ...p,
        [h.url]: r.duplicate ? "Уже существует" : "Добавлено в «Создано»",
      }));
      void client.invalidateQueries({
        predicate: (q) =>
          q.queryKey[0] !== "local-agents" || q.queryKey[1] === "discovery",
      });
    },
  });
  const pendingViews = useMutationState({
    filters: { mutationKey: viewedKey, status: "pending" },
    select: (mutation) => (mutation.state.variables as ViewChange).url,
  });
  const view = useMutation({
    mutationKey: viewedKey,
    mutationFn: (change: ViewChange) =>
      fetchApi<{ viewedAt: number | null }>("/local-agents/discovery/viewed", {
        method: "POST",
        body: JSON.stringify(change),
      }),
    onSuccess: ({ viewedAt }, { url }) => {
      client.setQueryData<DiscoveryState>(
        discoveryKey,
        (state) =>
          state && {
            ...state,
            hits: state.hits.map((hit) =>
              hit.url === url ? { ...hit, viewedAt } : hit,
            ),
          },
      );
      if (client.isFetching({ queryKey: discoveryKey, exact: true })) {
        void client.invalidateQueries({ queryKey: discoveryKey, exact: true });
      }
    },
    onError: () => toast.error("Не удалось сохранить отметку о просмотре"),
  });
  function markOpened(hit: DiscoveryState["hits"][number]) {
    if (hit.viewedAt == null && !pendingViews.includes(hit.url)) {
      view.mutate({ url: hit.url, viewed: true });
    }
  }
  const hits = discovery.data?.hits ?? [];
  const available = hits.filter(
    (h) =>
      (!hideViewed || h.viewedAt == null) &&
      (!hideDuplicates || (!h.duplicate && !saved[h.url])),
  );
  const visible = available.filter(
    (h) =>
      (region === "all" || (h.region ?? "world") === region) &&
      (category === "all" || h.category === category),
  );
  return (
    <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <span className="font-semibold text-sm">
          {value.regions.map((r) => names[r]).join(" · ") || "Выберите регионы"}
        </span>
        <Button
          variant="outline"
          size="sm"
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          {editing ? "Закрыть настройки" : "Настройки поиска"}
        </Button>
      </div>
      {editing && (
        <section className="space-y-3 rounded-xl border p-4">
          <fieldset
            disabled={!settings.data || save.isPending}
            className="grid gap-3 grid-cols-3"
          >
            <legend className="text-sm font-semibold mb-2">Где искать</legend>
            {regions.map((r) => (
              <label key={r} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={value.regions.includes(r)}
                  onChange={(e) =>
                    setDraft({
                      ...value,
                      regions: e.target.checked
                        ? [...value.regions, r]
                        : value.regions.filter((x) => x !== r),
                    })
                  }
                />
                {names[r]}
              </label>
            ))}
            {value.regions.includes("cis") && (
              <fieldset className="col-span-3 grid grid-cols-2 sm:grid-cols-3 gap-2 p-2 rounded-lg bg-muted/40">
                <legend className="text-sm font-medium">Страны СНГ</legend>
                {Object.entries(countries).map(([id, name]) => (
                  <label key={id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={value.countries.includes(id)}
                      onChange={(e) =>
                        setDraft({
                          ...value,
                          countries: e.target.checked
                            ? [...value.countries, id]
                            : value.countries.filter((x) => x !== id),
                        })
                      }
                    />
                    {name}
                  </label>
                ))}
              </fieldset>
            )}
            <label className="col-span-3 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                disabled={!value.regions.includes("ru")}
                checked={value.habr}
                onChange={(e) => setDraft({ ...value, habr: e.target.checked })}
              />
              Хабр Карьера дополнительно к hh.ru в РФ
            </label>
            <label className="col-span-3 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={value.includeLeads}
                onChange={(e) =>
                  setDraft({ ...value, includeLeads: e.target.checked })
                }
              />
              Включать вакансии Team Lead
            </label>
            <label className="col-span-3 block text-sm">
              Дополнительный фильтр · любое слово через запятую
              <input
                className="mt-1 w-full rounded-md border bg-background p-2"
                placeholder="Например, Kotlin, банк, Senior"
                maxLength={120}
                value={value.keywords}
                onChange={(e) =>
                  setDraft({ ...value, keywords: e.target.value })
                }
              />
            </label>
          </fieldset>
          <Button
            disabled={!changed || !valid || save.isPending}
            onClick={() =>
              save.mutate(value, { onSuccess: () => setEditing(false) })
            }
          >
            Сохранить настройки
          </Button>
          {!valid && (
            <p role="alert" className="text-sm text-destructive">
              Выберите регион и хотя бы одну страну для поиска по СНГ.
            </p>
          )}
        </section>
      )}
      <section className="flex flex-wrap items-center justify-between gap-2">
        {save.isSuccess && !changed && !active && (
          <p className="text-xs text-muted-foreground w-full">
            Настройки сохранены. Действуют со следующего запуска.
          </p>
        )}
        {agents.data && (
          <p className="text-sm text-muted-foreground">
            Расписание ·{" "}
            {agents.data.schedule.enabled &&
            agents.data.schedule.tasks.includes("discovery")
              ? `Ежедневно в ${String(agents.data.schedule.hour).padStart(2, "0")}:00`
              : "Выключено"}{" "}
            · Настраивается в «Задачи»
          </p>
        )}
        <Button
          disabled={
            !settings.data ||
            changed ||
            !agents.data ||
            agents.data.mode !== "ready" ||
            active ||
            run.isPending
          }
          onClick={() => run.mutate()}
        >
          {active ? "Поиск выполняется…" : "Запустить поиск"}
        </Button>
        {agents.data && agents.data.mode !== "ready" && (
          <p className="text-sm">Возобновите работу агентов в «Задачи».</p>
        )}
        {changed && (
          <p className="text-sm">Сохраните изменения в «Настройки поиска».</p>
        )}
        {[settings.error, save.error, run.error, agents.error, discovery.error]
          .filter(Boolean)
          .map((err, i) => (
            <p
              key={String(i)}
              role="alert"
              className="text-sm text-destructive"
            >
              {err?.message}
            </p>
          ))}
        {agents.data?.runs.find((r) => r.task === "discovery")?.status ===
          "failed" && (
          <p role="alert">
            {agents.data.runs.find((r) => r.task === "discovery")?.summary ??
              "Ошибка поиска"}
          </p>
        )}
      </section>
      <section className="space-y-3 rounded-xl border p-4">
        <h3 className="font-semibold">
          Результаты · {visible.length} из {hits.length}
        </h3>
        {discovery.data?.updatedAt && (
          <p className="text-xs text-muted-foreground">
            Обновлено ·{" "}
            {new Date(discovery.data.updatedAt).toLocaleString("ru-RU")}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {(["all", ...regions] as const).map((r) => (
            <Button
              key={r}
              size="sm"
              variant={region === r ? "default" : "outline"}
              aria-pressed={region === r}
              onClick={() => {
                setRegion(r);
                setCategory("all");
              }}
            >
              {r === "all" ? "Все" : names[r]} ·{" "}
              {r === "all"
                ? available.length
                : available.filter((h) => (h.region ?? "world") === r).length}
            </Button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <select
            className="min-w-0 max-w-full rounded-md text-sm border bg-background p-2"
            aria-label="Условия работы"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="all">Все условия</option>
            {Object.entries(categories).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={hideDuplicates}
              onChange={(e) => setHideDuplicates(e.target.checked)}
            />
            Скрыть добавленные
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={hideViewed}
              onChange={(e) => setHideViewed(e.target.checked)}
            />
            Скрыть просмотренные
          </label>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
          {discovery.data?.reports.map((r) => (
            <p key={r.name} className="text-xs">
              {r.name} · {r.error ?? r.count}
            </p>
          ))}
        </div>
        {visible.map((h) => (
          <article key={h.url} className="space-y-2 rounded-lg border p-3">
            <a
              className="break-words font-medium text-primary underline"
              href={h.url}
              onClick={() => markOpened(h)}
              onAuxClick={(event) => {
                if (event.button === 1) markOpened(h);
              }}
              target="_blank"
              rel="noreferrer"
            >
              {h.title}
            </a>
            <p className="text-sm text-muted-foreground">
              {[h.company, h.location, h.source, h.salary]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <p className="text-xs">
              {names[h.region ?? "world"]} ·{" "}
              {h.feedImport
                ? "Проверка при добавлении"
                : categories[h.category] + " · " + h.reason}
            </p>
            {h.viewedAt != null && (
              <span className="inline-block rounded-full bg-muted px-2 py-1 text-xs">
                Просмотрено · {new Date(h.viewedAt).toLocaleDateString("ru-RU")}
              </span>
            )}
            <div className="flex flex-wrap gap-1">
              <VacancyActions
                key={discovery.data?.updatedAt}
                revision={discovery.data?.updatedAt ?? null}
                hit={h}
                busy={add.isPending}
                saved={saved[h.url]}
                onAdd={(hit) => add.mutate(hit)}
              />
              <Button
                size="sm"
                variant="ghost"
                disabled={pendingViews.includes(h.url)}
                onClick={() =>
                  view.mutate({ url: h.url, viewed: h.viewedAt == null })
                }
              >
                {h.viewedAt == null
                  ? "Отметить просмотренной"
                  : "Снять отметку"}
              </Button>
            </div>
            {add.isError && add.variables?.url === h.url && (
              <p role="alert" className="text-sm text-destructive">
                {add.error.message}
              </p>
            )}
          </article>
        ))}
        {!visible.length && (
          <p className="text-sm text-muted-foreground">Результатов нет.</p>
        )}
      </section>
    </div>
  );
}
