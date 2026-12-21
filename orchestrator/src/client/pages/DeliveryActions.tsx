import type { DeliveryRow, PlanChannel } from "@shared/application-plan";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { fetchApi, fetchBlobApi } from "../api/core";

type ManualChannel = Exclude<PlanChannel, "email">;
const manualChannels: ManualChannel[] = ["telegram", "hh", "site"];
function destination(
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

export function DeliveryActions({ rows }: { rows: DeliveryRow[] }) {
  const [updates, setUpdates] = useState<Record<string, DeliveryRow>>({});
  const [error, setError] = useState("");
  const client = useQueryClient();
  const confirm = useMutation({
    mutationFn: ({ id, channel }: { id: string; channel: ManualChannel }) =>
      fetchApi<DeliveryRow>("/local-agents/plans/confirm", {
        method: "POST",
        body: JSON.stringify({ id, channel, confirm: true }),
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
      link.download = "resume.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    },
  });
  return (
    <section className="space-y-3" aria-live="polite">
      <h3 className="font-semibold">Результаты доставки</h3>
      {rows.map((original) => {
        const row = updates[original.id] ?? original;
        return (
          <article key={row.id} className="space-y-2 rounded border p-3">
            <h4>
              {row.title} · {row.company}
            </h4>
            <p className="text-xs text-muted-foreground">
              {row.cv.title} · v{row.cv.version}{" "}
              {row.createdAt && new Date(row.createdAt).toLocaleString("ru-RU")}
            </p>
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
                    manual: "Вручную",
                  }[row.status.email]
                }
              </p>
            )}
            <p className="whitespace-pre-wrap">{row.draft}</p>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(row.draft);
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
                      {url && (
                        <a
                          className="underline"
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Открыть
                        </a>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={confirm.isPending}
                        onClick={() => {
                          if (
                            window.confirm(
                              "Вы уже отправили отклик по этому каналу?",
                            )
                          )
                            confirm.mutate({ id: row.id, channel });
                        }}
                      >
                        Подтвердить отправку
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
