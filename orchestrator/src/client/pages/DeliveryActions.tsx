import type { DeliveryRow, PlanChannel } from "@shared/application-plan";
import { canRevise, deliveredChannels } from "@shared/application-plan";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { fetchApi, fetchBlobApi } from "../api/core";

import { VacancyQuestions } from "./VacancyQuestions";

type ManualChannel = Exclude<PlanChannel, "email">;
const manualChannels: ManualChannel[] = ["telegram", "hh", "site"];
export function destination(
  channel: ManualChannel,
  value: string,
  draft: string,
): string | undefined {
  if (channel === "telegram") {
    const handle = value
      .replace(/^@/, "")
      .replace(/^https?:\/\/t\.me\//i, "")
      .split(/[/?#]/)[0];
    if (/^[a-zA-Z0-9_]{5,32}$/.test(handle))
      return "https://t.me/" + handle + "?text=" + encodeURIComponent(draft);
  }
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {
    /* No safe link */
  }
  return undefined;
}

export async function prepareTelegram(
  row: DeliveryRow,
  url: string,
  tab: Window | null,
) {
  try {
    const result = await fetchApi<{ copied: boolean }>(
      "/local-agents/plans/telegram-pdf",
      {
        method: "POST",
        headers: { "X-JobOps-Action": "copy-pdf" },
        body: JSON.stringify({ id: row.id, cvId: row.cv.id }),
      },
    );
    if (!result.copied) throw Error();
  } catch {
    if (tab && !tab.closed) tab.close();
    return "PDF не скопирован. Скачайте файл и прикрепите его в чате вручную.";
  }
  if (tab && !tab.closed) {
    try {
      tab.location.replace(url);
      return "PDF скопирован. Вставьте его в Telegram Desktop через Ctrl+V.";
    } catch {
      /* The browser may have closed the reserved window. */
    }
  }
  return "PDF скопирован. Откройте чат по ссылке ниже и нажмите Ctrl+V.";
}
export function DeliveryActions({
  rows,
  resumed = false,
  initialNotice,
  onEdit,
}: {
  rows: DeliveryRow[];
  resumed?: boolean;
  onEdit?: (id: string) => void;
  initialNotice?: { id: string; text: string };
}) {
  const [notice, setNotice] = useState(initialNotice);
  const copy = useMutation({
    mutationFn: async ({
      row,
      url,
      tab,
    }: {
      row: DeliveryRow;
      url: string;
      tab: Window | null;
    }) => ({ id: row.id, text: await prepareTelegram(row, url, tab) }),
    onSuccess: setNotice,
  });
  const [updates, setUpdates] = useState<Record<string, DeliveryRow>>({});
  const [error, setError] = useState("");
  const client = useQueryClient();
  const confirm = useMutation({
    mutationFn: ({ id, channel }: { id: string; channel: ManualChannel }) =>
      fetchApi<DeliveryRow>("/local-agents/plans/confirm", {
        method: "POST",
        body: JSON.stringify({
          id,
          channel,
          confirm: true,
          revision: (updates[id] ?? rows.find((r) => r.id === id))?.revision,
        }),
      }),
    onSuccess: (row) => {
      setUpdates((old) => ({ ...old, [row.id]: row }));
      client.invalidateQueries({ queryKey: ["jobs"] });
      client.invalidateQueries({ queryKey: ["interview", row.id] });
    },
  });
  const pdf = useMutation({
    mutationFn: async (id: string) => {
      const file = await fetchBlobApi(
        "/local-agents/cvs/" + encodeURIComponent(id) + "/file",
      );
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = file instanceof File ? file.name : "resume.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    },
  });
  return (
    <section className="space-y-3" aria-live="polite">
      <h3 className="font-semibold">
        {resumed ? "Сохранённый отклик" : "Результаты доставки"}
      </h3>
      {rows.map((original) => {
        const row = updates[original.id] ?? original;
        return (
          <article key={row.id} className="space-y-2 rounded border p-3">
            {onEdit && canRevise(row) && (
              <Button size="sm" onClick={() => onEdit(row.id)}>
                {deliveredChannels(row).size
                  ? "Добавить канал"
                  : "Изменить отклик и каналы"}
              </Button>
            )}
            {!canRevise(row) && (
              <p className="text-sm">
                Сначала проверьте результат отправки Gmail.
              </p>
            )}
            <h4>
              {row.title} · {row.company}
            </h4>
            <p className="text-xs text-muted-foreground">
              {row.cv.title} · v{row.cv.version}{" "}
              {row.createdAt && new Date(row.createdAt).toLocaleString("ru-RU")}
            </p>
            {row.status.telegram === "manual" && (
              <p className="rounded-lg bg-muted p-3 text-sm">
                Telegram Desktop · Нажмите «Скопировать PDF и открыть Telegram».
                В чате нажмите <kbd>Ctrl+V</kbd> и проверьте вложение перед
                отправкой. Файл доступен для вставки 15 минут. Копирование
                текста заменит файл в буфере.
              </p>
            )}
            {row.status.telegram === "manual" && notice?.id === row.id && (
              <output className="block text-sm">{notice.text}</output>
            )}
            {!!row.history?.length && (
              <details className="text-sm">
                <summary className="cursor-pointer">
                  Предыдущие версии · {row.history.length}
                </summary>
                {row.history.map((v, i) => (
                  <div
                    className="my-2 rounded border p-2"
                    key={v.revision ?? v.createdAt ?? i}
                  >
                    <strong>
                      {v.cv.title} · v{v.cv.version}
                    </strong>
                    {Object.entries(v.channels).map(([c, address]) => (
                      <p key={c}>
                        {c} · {address} ·{" "}
                        {v.status[c as PlanChannel] === "sent"
                          ? "Отправлено " +
                            new Date(
                              v.sentAt?.[c as PlanChannel] ?? v.createdAt ?? "",
                            ).toLocaleString("ru-RU")
                          : "Без подтверждения"}
                      </p>
                    ))}
                    <p className="whitespace-pre-wrap">{v.draft}</p>
                  </div>
                ))}
              </details>
            )}
            <p>{row.note}</p>
            {row.status.email && (
              <p>
                Gmail · {row.channels.email} ·{" "}
                {
                  {
                    sent: "Отправлено",
                    unknown: "Проверьте исходящие",
                    failed: "Ошибка",
                    pending: "Ожидает",
                    manual: "Черновик",
                  }[row.status.email]
                }
              </p>
            )}
            <p className="whitespace-pre-wrap text-sm">{row.draft}</p>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(row.draft);
                  setNotice(undefined);
                  setError("");
                } catch {
                  setError("Не удалось скопировать письмо.");
                }
              }}
            >
              Скопировать письмо
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => pdf.mutate(row.cv.id)}
            >
              Скачать PDF · v{row.cv.version}
            </Button>
            <VacancyQuestions key={row.cv.id} id={row.id} cvId={row.cv.id} />
            {manualChannels.map((channel) => {
              const value = row.channels[channel];
              const status = row.status[channel];
              if (!value || !status) return null;
              const url = destination(channel, value, row.draft);
              return (
                <div key={channel} className="space-x-2">
                  <span>
                    {
                      { telegram: "Telegram", hh: "hh.ru", site: "Сайт" }[
                        channel
                      ]
                    }{" "}
                    · {value} ·{" "}
                    {
                      {
                        manual: "Вручную",
                        sent: "Отправлено",
                        failed: "Не подготовлено",
                        pending: "Ожидает",
                        unknown: "Проверить",
                      }[status]
                    }
                  </span>
                  {status === "manual" && (
                    <>
                      {channel === "telegram" && url && (
                        <Button
                          size="sm"
                          disabled={copy.isPending}
                          onClick={() => {
                            const tab = window.open("about:blank", "_blank");
                            if (tab) {
                              tab.opener = null;
                              tab.document.body.textContent =
                                "Копируем PDF для вставки через Ctrl+V…";
                            }
                            setNotice(undefined);
                            copy.mutate({ row, url, tab });
                          }}
                        >
                          {copy.isPending && copy.variables.row.id === row.id
                            ? "Копирование…"
                            : "Скопировать PDF и открыть Telegram"}
                        </Button>
                      )}
                      {url && (
                        <a
                          className="inline-flex items-center text-sm underline"
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {channel === "telegram"
                            ? "Открыть Telegram"
                            : "Открыть"}
                        </a>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={confirm.isPending}
                        onClick={() => confirm.mutate({ id: row.id, channel })}
                      >
                        Я отправил
                      </Button>
                    </>
                  )}
                </div>
              );
            })}
          </article>
        );
      })}
      {(error || confirm.error?.message || pdf.error?.message) && (
        <p role="alert">
          {error || confirm.error?.message || pdf.error?.message}
        </p>
      )}
    </section>
  );
}
