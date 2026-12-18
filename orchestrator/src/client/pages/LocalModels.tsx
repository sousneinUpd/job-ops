import {
  type ModelChoices,
  type ModelPreview,
  type ModelState,
  type ModelTask,
  modelTasks,
  type PreviewRequest,
} from "@shared/local-models";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { fetchApi } from "../api/core";

const names: Record<ModelTask, string> = {
  extract: "Извлечение требований",
  format: "Структура",
  translate: "Перевод",
  letter: "Черновик письма",
  contacts: "Рабочие контакты",
};
const key = ["local-agent-models"] as const;
const field = "w-full rounded-md border bg-background px-3 py-2 text-sm";
export function LocalModels() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchApi<ModelState>("/local-agents/models"),
    refetchInterval: ({ state }) => (state.data?.running ? 10000 : false),
  });
  const [draft, setDraft] = useState<ModelChoices | null>(null);
  const choices = draft ?? query.data?.choices;
  const [task, setTask] = useState<ModelTask>("extract");
  const [language, setLanguage] = useState<"ru" | "en">("ru");
  const [text, setText] = useState("");
  const [facts, setFacts] = useState("");
  const save = useMutation({
    mutationFn: (value: ModelChoices) =>
      fetchApi<ModelState>("/local-agents/models", {
        method: "POST",
        body: JSON.stringify({ choices: value }),
      }),
    onSuccess: (state) => {
      client.setQueryData(key, state);
      setDraft(null);
    },
  });
  const preview = useMutation({
    mutationFn: (request: PreviewRequest) =>
      fetchApi<ModelPreview>("/local-agents/models/preview", {
        method: "POST",
        body: JSON.stringify(request),
      }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: key });
    },
  });
  return (
    <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
      {query.isPending && <output>Загрузка моделей…</output>}
      {query.isError && (
        <p role="alert" className="text-sm text-destructive">
          {query.error.message}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => void query.refetch()}
          >
            Повторить
          </button>
        </p>
      )}
      {query.data && choices && (
        <>
          <section className="space-y-3 rounded-xl border p-4">
            <h3 className="font-semibold">Локальные модели</h3>
            <p className="text-sm text-muted-foreground">
              Движок {query.data.running ? "запущен" : "остановлен"}. Загружены:{" "}
              {query.data.loaded.join(", ") || "нет"}.
            </p>
            {query.data.installed.length === 0 && (
              <p className="text-sm">Установленных моделей нет.</p>
            )}
            {modelTasks.map((item) => (
              <label key={item} className="block space-y-1 text-sm">
                <span>{names[item]}</span>
                <select
                  className={field}
                  value={choices[item]}
                  disabled={save.isPending}
                  onChange={(e) =>
                    setDraft({ ...choices, [item]: e.target.value })
                  }
                >
                  {!query.data.installed.includes(choices[item]) && (
                    <option value={choices[item]}>
                      {choices[item] || "Не выбрана"}
                    </option>
                  )}
                  {query.data.installed.map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <Button
              disabled={
                !draft ||
                save.isPending ||
                !modelTasks.every((item) =>
                  query.data?.installed.includes(choices[item]),
                )
              }
              onClick={() => save.mutate(choices)}
            >
              {save.isPending ? "Сохранение…" : "Сохранить модели"}
            </Button>
            {save.isError && (
              <p role="alert" className="text-sm text-destructive">
                {save.error.message}
              </p>
            )}
            {save.isSuccess && !draft && (
              <output className="text-sm">Настройки сохранены.</output>
            )}
          </section>
          <section className="space-y-3 rounded-xl border p-4">
            <h3 className="font-semibold">Проверить локально</h3>
            <p className="text-sm text-muted-foreground">
              Текст не сохраняется. Модель выгружается через минуту простоя.
              Первый запуск может занять больше минуты.
            </p>
            <label className="block space-y-1 text-sm">
              <span>Задача</span>
              <select
                className={field}
                value={task}
                onChange={(e) => {
                  setTask(e.target.value as ModelTask);
                  preview.reset();
                }}
              >
                {modelTasks.map((item) => (
                  <option key={item} value={item}>
                    {names[item]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              <span>Язык результата</span>
              <select
                className={field}
                value={language}
                onChange={(e) => setLanguage(e.target.value as "ru" | "en")}
              >
                <option value="ru">Русский</option>
                <option value="en">English</option>
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              <span>Текст вакансии</span>
              <textarea
                className={field}
                rows={4}
                maxLength={5000}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <Button
              variant="outline"
              onClick={() =>
                setText(
                  "Senior Android в команду платежей. Обязательны Kotlin и Compose, Room будет плюсом. По вакансии пишите @example_recruiter или jobs@example.org.",
                )
              }
            >
              Вставить пример
            </Button>
            {task === "letter" && (
              <label className="block space-y-1 text-sm">
                <span>Факты о кандидате</span>
                <span className="block text-xs text-muted-foreground">
                  Начните с представления. Из следующих строк модель выберет до
                  трёх достижений под вакансию.
                </span>
                <textarea
                  className={field}
                  rows={3}
                  maxLength={1200}
                  value={facts}
                  onChange={(e) => setFacts(e.target.value)}
                  placeholder="Первая строка — представление. Далее по одному достижению на строку."
                />
              </label>
            )}
            <Button
              disabled={
                preview.isPending ||
                !text.trim() ||
                (task === "letter" && !facts.trim()) ||
                !query.data.installed.includes(choices[task]) ||
                !!draft
              }
              onClick={() =>
                preview.mutate({
                  task,
                  model: choices[task],
                  text,
                  language,
                  ...(task === "letter" ? { facts } : {}),
                })
              }
            >
              {preview.isPending ? "Проверка…" : "Запустить проверку"}
            </Button>
            {draft && (
              <p className="text-sm text-muted-foreground">
                Сначала сохраните выбор моделей.
              </p>
            )}
            {preview.isError && (
              <p role="alert" className="text-sm text-destructive">
                {preview.error.message}
              </p>
            )}
            {preview.data && (
              <div className="space-y-2 rounded-lg bg-muted/40 p-3 text-sm">
                <output className="block">
                  {preview.data.model} ·{" "}
                  {(preview.data.elapsedMs / 1000).toFixed(1)} с ·{" "}
                  {preview.data.tokensPerSecond.toFixed(1)} ток/с
                </output>
                <pre className="whitespace-pre-wrap break-words font-sans [overflow-wrap:anywhere]">
                  {preview.data.text}
                </pre>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
