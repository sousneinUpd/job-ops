import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { fetchApi, fetchBlobApi } from "../api/core";
import { LetterProfile } from "./LetterProfile";

export type CvVersion = {
  id: string;
  family: string;
  version: number;
  title: string;
  description: string;
  market: "ru" | "international";
  language: "ru" | "en";
  createdAt: string;
};

const key = ["local-agents", "cvs"] as const;
const field = "w-full rounded-md border bg-background px-3 py-2 text-sm";

export function validPdfFile(file: Pick<File, "size" | "name">) {
  return (
    file.size > 0 &&
    file.size <= 5 * 1024 * 1024 &&
    file.name.toLowerCase().endsWith(".pdf")
  );
}

function readPdf(file: File): Promise<string> {
  if (!validPdfFile(file))
    return Promise.reject(new Error("Выберите PDF размером до 5 МБ."));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Не удалось прочитать PDF."));
    reader.onload = () => {
      const result = String(reader.result);
      const encoded = result.split(",")[1];
      if (!encoded) reject(new Error("Не удалось прочитать PDF."));
      else resolve(encoded);
    };
    reader.readAsDataURL(file);
  });
}

export function CvLibraryPanel({
  initialLanguage,
}: {
  initialLanguage?: "ru" | "en";
} = {}) {
  const client = useQueryClient();
  const list = useQuery({
    queryKey: key,
    queryFn: () => fetchApi<CvVersion[]>("/local-agents/cvs"),
  });
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [market, setMarket] = useState<CvVersion["market"]>("ru");
  const [language, setLanguage] = useState<CvVersion["language"]>("ru");
  const [family, setFamily] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [region, setRegion] = useState<CvVersion["market"]>("ru");
  const [lang, setLang] = useState<CvVersion["language"]>("ru");
  const [company, setCompany] = useState("");
  const [fileKey, setFileKey] = useState(0);
  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Выберите PDF.");
      return fetchApi<CvVersion>("/local-agents/cvs", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          market,
          language,
          ...(family ? { family } : {}),
          pdf: await readPdf(file),
        }),
      });
    },
    onSuccess: () => {
      setFamily("");
      setTitle("");
      setDescription("");
      preview.reset();
      setFile(null);
      setFileKey((n) => n + 1);
      void client.invalidateQueries({ queryKey: key });
    },
  });
  const preview = useMutation({
    mutationFn: () =>
      fetchApi<CvVersion | null>("/local-agents/cvs/preview", {
        method: "POST",
        body: JSON.stringify({
          company: company.trim(),
          market: region,
          language: lang,
        }),
      }),
  });
  const view = useMutation({
    mutationFn: async (id: string) => {
      const blob = await fetchBlobApi(
        `/local-agents/cvs/${encodeURIComponent(id)}/file`,
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    },
  });
  const families = Array.from(
    new Map(
      [...(list.data ?? [])].reverse().map((v) => [v.family, v] as const),
    ).values(),
  );
  return (
    <div className="space-y-4 overflow-y-auto">
      <LetterProfile initial={initialLanguage} />
      <section className="space-y-2 rounded-xl border p-4">
        <h3 className="font-semibold">Библиотека резюме</h3>
        {list.isPending && <p>Загрузка…</p>}
        {list.isError && <p role="alert">{list.error.message}</p>}
        {list.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">Резюме пока нет.</p>
        )}
        {families.map((f) => (
          <details key={f.family} className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">
              {f.title} · {f.market === "ru" ? "Россия" : "Международный"} ·{" "}
              {f.language.toUpperCase()} · v{f.version}
            </summary>
            {(list.data ?? [])
              .filter((v) => v.family === f.family)
              .map((v) => (
                <div
                  key={v.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  <span className="min-w-0 break-words">
                    {v.title} · версия {v.version} ·{" "}
                    {new Date(v.createdAt).toLocaleDateString("ru-RU")}
                    {v.description && (
                      <small className="block text-muted-foreground">
                        {v.description}
                      </small>
                    )}
                  </span>
                  <Button variant="outline" onClick={() => view.mutate(v.id)}>
                    Открыть PDF
                  </Button>
                </div>
              ))}
            <Button
              variant="outline"
              onClick={() => {
                upload.reset();
                setFamily(f.family);
                setTitle(f.title);
                setDescription(f.description);
                setMarket(f.market);
                setLanguage(f.language);
              }}
            >
              Новая версия
            </Button>
          </details>
        ))}
        {view.isError && <p role="alert">{view.error.message}</p>}
      </section>
      <section className="space-y-3 rounded-xl border p-4">
        <h3 className="font-semibold">Загрузка PDF</h3>
        <label className="block text-sm">
          Вариант резюме
          <select
            className={field}
            value={family}
            onChange={(e) => {
              const id = e.target.value;
              upload.reset();
              setFamily(id);
              if (!id) {
                setTitle("");
                setDescription("");
              }
              const f = families.find((v) => v.family === id);
              if (f) {
                setTitle(f.title);
                setDescription(f.description);
                setMarket(f.market);
                setLanguage(f.language);
              }
            }}
          >
            <option value="">Новое резюме</option>
            {families.map((f) => (
              <option key={f.family} value={f.family}>
                {f.title}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          Название
          <input
            className={field}
            maxLength={80}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="block text-sm">
          Описание
          <textarea
            className={field}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <label className="block text-sm">
          Рынок
          <select
            className={field}
            disabled={!!family}
            value={market}
            onChange={(e) => {
              setMarket(e.target.value as CvVersion["market"]);
              setLanguage(e.target.value === "ru" ? "ru" : "en");
            }}
          >
            <option value="ru">Россия</option>
            <option value="international">Международный</option>
          </select>
        </label>
        <label className="block text-sm">
          Язык
          <select
            className={field}
            disabled={!!family}
            value={language}
            onChange={(e) =>
              setLanguage(e.target.value as CvVersion["language"])
            }
          >
            <option value="ru">Русский</option>
            <option value="en">Английский</option>
          </select>
        </label>
        <label className="block text-sm">
          PDF до 5 МБ
          <input
            key={fileKey}
            className={field}
            type="file"
            accept=".pdf,application/pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        <Button
          disabled={!title.trim() || !file || upload.isPending}
          onClick={() => upload.mutate()}
        >
          Сохранить версию
        </Button>
        {upload.isError && <p role="alert">{upload.error.message}</p>}
        {upload.isSuccess && <output>Версия сохранена.</output>}
      </section>
      <section className="space-y-3 rounded-xl border p-4">
        <h3 className="font-semibold">Предпросмотр выбора A/B</h3>
        <p className="text-sm text-muted-foreground">
          Для одного рынка и языка варианты распределяются по компаниям.
          Проверка не закрепляет выбор и ничего не отправляет.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-sm">
            Рынок компании
            <select
              className={field}
              value={region}
              onChange={(e) => {
                setRegion(e.target.value as CvVersion["market"]);
                setLang(e.target.value === "ru" ? "ru" : "en");
                preview.reset();
              }}
            >
              <option value="ru">Россия</option>
              <option value="international">Международный</option>
            </select>
          </label>
          <label className="text-sm">
            Язык резюме
            <select
              className={field}
              value={lang}
              onChange={(e) => {
                setLang(e.target.value as CvVersion["language"]);
                preview.reset();
              }}
            >
              <option value="ru">Русский</option>
              <option value="en">Английский</option>
            </select>
          </label>
        </div>
        <label className="block text-sm">
          Компания
          <input
            className={field}
            maxLength={200}
            value={company}
            onChange={(e) => {
              setCompany(e.target.value);
              preview.reset();
            }}
          />
        </label>
        <Button
          disabled={!company.trim() || preview.isPending}
          onClick={() => preview.mutate()}
        >
          Проверить выбор
        </Button>
        {preview.isError && <p role="alert">{preview.error.message}</p>}
        {preview.isSuccess && (
          <output>
            {preview.data
              ? `${preview.data.title} · версия ${preview.data.version}`
              : "Подходящего резюме нет."}
          </output>
        )}
      </section>
    </div>
  );
}
