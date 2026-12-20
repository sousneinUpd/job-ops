import type {
  AgentAction,
  AgentMode,
  AgentSchedule,
  AgentState,
  AgentTask,
} from "@shared/local-agents";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Clock, Pause, Play, Square } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchApi } from "../api/core";
import { LocalModels } from "./LocalModels";
import { VacancySearchPanel } from "./VacancySearchPanel";

const CvLibraryPanel = lazy(() =>
  import("./CvLibraryPanel").then((m) => ({ default: m.CvLibraryPanel })),
);

const tasks: AgentTask[] = ["discovery", "dry-run", "freezes"];
const taskNames: Record<AgentTask, string> = {
  discovery: "Поиск вакансий",
  "dry-run": "Полнота вакансий",
  freezes: "Сроки фризов",
};
const modes: Record<AgentMode, string> = {
  ready: "Готовы",
  paused: "Пауза",
  stopped: "Остановлены",
};
const statuses = {
  queued: "В очереди",
  running: "Выполняется",
  "waiting-network": "Ожидает сеть",
  cancelled: "Отменено",
  done: "Готово",
  failed: "Ошибка",
};
const key = ["local-agents"] as const;
export function scheduleValid(schedule: AgentSchedule) {
  return (
    Number.isInteger(schedule.hour) &&
    schedule.hour >= 0 &&
    schedule.hour <= 23 &&
    (!schedule.enabled || schedule.tasks.length > 0)
  );
}
function PanelBody() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchApi<AgentState>("/local-agents"),
    refetchInterval: ({ state }) =>
      state.data?.runs.some(
        (run) => run.status === "queued" || run.status === "running",
      )
        ? 1200
        : 15000,
  });
  const [edited, setDraft] = useState<AgentSchedule | null>(null);
  const draft = edited ?? query.data?.schedule;
  const [confirmStop, setConfirmStop] = useState(false);

  const action = useMutation({
    mutationFn: (body: AgentAction) =>
      fetchApi<AgentState>("/local-agents", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: (state, body) => {
      client.setQueryData(key, state);
      if (body.action === "schedule") setDraft(null);
      if (body.action === "mode") setConfirmStop(false);
      void client.invalidateQueries({ queryKey: key });
    },
  });
  const state = query.data;
  const busy = action.isPending;
  return (
    <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
      {query.isPending && <output>Загрузка состояния…</output>}
      {query.isError && (
        <p role="alert" className="text-sm text-destructive">
          Не удалось загрузить состояние.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => void query.refetch()}
          >
            Повторить
          </button>
        </p>
      )}
      {action.isError && (
        <p role="alert" className="text-sm text-destructive">
          {action.error.message}
        </p>
      )}
      {state && (
        <>
          <section className="space-y-3 rounded-xl border bg-muted/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">Локальные задачи</h3>
              <span className="rounded-full border bg-background px-3 py-1 text-xs">
                {modes[state.mode]}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {state.mode === "ready" ? (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    action.mutate({ action: "mode", mode: "paused" })
                  }
                >
                  <Pause className="mr-2 h-4 w-4" />
                  Пауза
                </Button>
              ) : (
                <Button
                  disabled={busy}
                  onClick={() =>
                    action.mutate({ action: "mode", mode: "ready" })
                  }
                >
                  <Play className="mr-2 h-4 w-4" />
                  Возобновить
                </Button>
              )}
              {state.mode !== "stopped" && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => setConfirmStop(true)}
                >
                  <Square className="mr-2 h-4 w-4" />
                  Стоп
                </Button>
              )}
            </div>
            {confirmStop && (
              <div
                role="alert"
                className="space-y-2 rounded-lg border border-destructive/40 p-3 text-sm"
              >
                <p>
                  Остановить исполнителя? Незавершённые задачи будут отменены.
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="destructive"
                    disabled={busy}
                    onClick={() =>
                      action.mutate({ action: "mode", mode: "stopped" })
                    }
                  >
                    Подтвердить стоп
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setConfirmStop(false)}
                  >
                    Отмена
                  </Button>
                </div>
              </div>
            )}
          </section>
          <section className="space-y-3">
            <h3 className="font-semibold">Ручной запуск</h3>
            <p className="text-sm text-muted-foreground">
              Найти вакансии по регионам, проверить полноту карточек или
              посчитать сроки сохранённых фризов.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {tasks.map((task) => {
                const active = state.runs.some(
                  (run) =>
                    run.task === task &&
                    ["queued", "running", "waiting-network"].includes(
                      run.status,
                    ),
                );
                return (
                  <Button
                    key={task}
                    variant="outline"
                    className="justify-start"
                    disabled={busy || state.mode !== "ready" || active}
                    onClick={() => action.mutate({ action: "run", task })}
                  >
                    <Play className="mr-2 h-4 w-4" />
                    {taskNames[task]}
                  </Button>
                );
              })}
            </div>
          </section>
          {state.runs[0] && (
            <output className="block rounded-lg border-l-2 border-primary bg-muted/40 px-3 py-2 text-sm">
              <span className="block text-xs text-muted-foreground">
                {taskNames[state.runs[0].task as AgentTask] ??
                  state.runs[0].task}{" "}
                · {statuses[state.runs[0].status]} ·{" "}
                {new Date(state.runs[0].acceptedAt).toLocaleString("ru-RU")}
              </span>
              {state.runs[0].summary}
            </output>
          )}
          {draft && (
            <section className="space-y-3 rounded-xl border p-4">
              <h3 className="flex items-center gap-2 font-semibold">
                <Clock className="h-4 w-4" />
                Расписание
              </h3>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(e) =>
                    setDraft({ ...draft, enabled: e.target.checked })
                  }
                />
                Ежедневный запуск
              </label>
              <label className="flex items-center gap-3 text-sm">
                Час по времени компьютера
                <select
                  className="rounded-md border bg-background px-2 py-1"
                  value={draft.hour}
                  onChange={(e) =>
                    setDraft({ ...draft, hour: Number(e.target.value) })
                  }
                >
                  {Array.from({ length: 24 }, (_, hour) => (
                    <option key={String(hour)} value={hour}>
                      {String(hour).padStart(2, "0")}:00
                    </option>
                  ))}
                </select>
              </label>
              <fieldset className="space-y-2" disabled={busy}>
                <legend className="mb-1 text-sm">Задачи</legend>
                {tasks.map((task) => (
                  <label key={task} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={draft.tasks.includes(task)}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          tasks: e.target.checked
                            ? [...draft.tasks, task]
                            : draft.tasks.filter((t) => t !== task),
                        })
                      }
                    />
                    {taskNames[task]}
                  </label>
                ))}
              </fieldset>
              {!scheduleValid(draft) && (
                <p className="text-sm text-destructive">
                  Выберите хотя бы одну задачу.
                </p>
              )}
              <Button
                disabled={
                  busy ||
                  !scheduleValid(draft) ||
                  JSON.stringify(draft) === JSON.stringify(state.schedule)
                }
                onClick={() =>
                  action.mutate({ action: "schedule", schedule: draft })
                }
              >
                {action.isSuccess &&
                action.variables.action === "schedule" &&
                !edited
                  ? "Расписание сохранено"
                  : "Сохранить расписание"}
              </Button>
            </section>
          )}
          <section className="space-y-2">
            <h3 className="font-semibold">Журнал запусков</h3>
            {state.runs.some((run) => run.status === "waiting-network") && (
              <Button
                disabled={busy || state.mode !== "ready"}
                variant="outline"
                onClick={() => action.mutate({ action: "resume-network" })}
              >
                Возобновить после сбоя сети
              </Button>
            )}
            {state.runs.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Запусков пока нет.
              </p>
            )}
            <ul className="divide-y rounded-lg border">
              {state.runs.map((run) => (
                <li key={run.id} className="space-y-1 p-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-medium">
                      {taskNames[run.task as AgentTask] ?? run.task}
                    </span>
                    <span>{statuses[run.status]}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {new Date(run.acceptedAt).toLocaleString("ru-RU")} ·{" "}
                    {run.trigger === "manual" ? "Вручную" : "По расписанию"}
                  </p>
                  {run.summary && <p className="break-words">{run.summary}</p>}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
export function AgentsPanel({
  initialTab = "tasks",
  open,
  onOpenChange,
}: {
  initialTab?: "search" | "tasks";
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [tab, setTab] = useState<"tasks" | "models" | "search" | "cv">(
    initialTab,
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100%_-_1.5rem)] max-w-2xl flex-col gap-3 overflow-y-auto rounded-xl p-4 sm:p-6">
        <DialogTitle className="flex items-center gap-2">
          <Bot className="h-5 w-5" />
          Агенты
        </DialogTitle>
        <DialogDescription>
          Без отправок. На доску попадают только выбранные вакансии. Расписание
          работает, пока запущен JobOps.
        </DialogDescription>
        {open && (
          <>
            <div className="flex flex-wrap gap-2">
              <Button
                variant={tab === "tasks" ? "default" : "outline"}
                aria-pressed={tab === "tasks"}
                onClick={() => setTab("tasks")}
              >
                Задачи
              </Button>
              <Button
                variant={tab === "models" ? "default" : "outline"}
                aria-pressed={tab === "models"}
                onClick={() => setTab("models")}
              >
                Модели
              </Button>
              <Button
                variant={tab === "search" ? "default" : "outline"}
                aria-pressed={tab === "search"}
                onClick={() => setTab("search")}
              >
                Поиск
              </Button>
              <Button
                variant={tab === "cv" ? "default" : "outline"}
                aria-pressed={tab === "cv"}
                onClick={() => setTab("cv")}
              >
                Резюме
              </Button>
            </div>
            {tab === "tasks" ? (
              <PanelBody />
            ) : tab === "models" ? (
              <LocalModels />
            ) : tab === "cv" ? (
              <Suspense fallback={<p>Загрузка…</p>}>
                <CvLibraryPanel />
              </Suspense>
            ) : (
              <VacancySearchPanel />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
