import { useState } from "react";
import { Button } from "@/components/ui/button";
import { fetchApi } from "../api/core";

export function VacancyQuestions({ id, cvId }: { id: string; cvId: string }) {
  const [open, setOpen] = useState(false);
  const [questions, setQuestions] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function generate() {
    if (!questions.trim() || questions.length > 2000 || busy) return;
    if (answer && !window.confirm("Заменить текущие ответы?")) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const result = await fetchApi<{ answer: string }>(
        "/local-agents/plans/questions",
        {
          method: "POST",
          body: JSON.stringify({ id, cvId, questions: questions.trim() }),
        },
      );
      setAnswer(result.answer);
      setStatus("Черновик готов. При закрытии окна ответы не сохраняются.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось создать ответы.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    setError("");
    setStatus("");
    try {
      await navigator.clipboard.writeText(answer || "");
      setStatus("Ответы скопированы.");
    } catch {
      setError("Не удалось скопировать. Выделите текст и скопируйте вручную.");
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Вопросы работодателя
      </Button>
      {open && (
        <div className="my-3 space-y-3 rounded-lg border bg-muted/30 p-3 text-sm">
          <p className="text-xs text-muted-foreground">
            Вставьте вопросы с hh.ru или другого сайта. Пронумеруйте вопросы,
            варианты оставьте под ними. Модель использует резюме этого отклика.
            Проверьте ответы и перенесите их вручную.
          </p>
          <label className="block">
            Вопросы и варианты ответов
            <textarea
              className="mt-1 block w-full rounded-lg border bg-background p-3 text-sm leading-relaxed"
              rows={4}
              placeholder="1. Какой у вас опыт работы с Kotlin?"
              value={questions}
              disabled={busy}
              onChange={(e) => setQuestions(e.target.value)}
            />
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !questions.trim() || questions.length > 2000}
            onClick={generate}
          >
            {busy ? "Генерация…" : "Сгенерировать ответы"}
          </Button>
          <span className="ml-2 text-xs text-muted-foreground">
            {questions.length} / 2000
          </span>
          {questions.length > 2000 && (
            <p role="alert">Разделите вопросы на несколько частей.</p>
          )}
          {answer !== null && (
            <>
              <label className="block">
                Ответы
                <textarea
                  className="mt-1 block w-full rounded-lg border bg-background p-3 text-sm leading-relaxed"
                  rows={5}
                  value={answer}
                  disabled={busy}
                  onChange={(e) => {
                    setAnswer(e.target.value);
                    setStatus("");
                  }}
                />
              </label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || !answer.trim()}
                onClick={copy}
              >
                Скопировать ответы
              </Button>
            </>
          )}
          {status && <output className="block">{status}</output>}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </>
  );
}
