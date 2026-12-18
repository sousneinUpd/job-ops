import { type FollowUp, remaining } from "@shared/reapply";
import { useQuery } from "@tanstack/react-query";
import { Bell, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchApi } from "../api/core";

const date = (s: string) => s.split("-").reverse().join(".");
const stamp = (s: string) =>
  new Date(s).toLocaleString("ru-RU", {
    dateStyle: "short",
    timeStyle: "short",
  });
const reactions: Record<string, string> = {
  search: "Поиск запущен",
  write: "Открыт черновик",
  skip: "Неактуально",
  restore: "Возвращено",
};
export const followKey = ["interview-freezes"];
function post(action: string, ids: string[], months?: number) {
  return fetchApi("/interviews/follow-ups", {
    method: "POST",
    body: JSON.stringify({ action, ids, months }),
  });
}
function Message({
  row,
  close,
  react,
  edit,
}: {
  row: FollowUp;
  close: () => void;
  react: () => void;
  edit: () => void;
}) {
  const { data } = useQuery({
    queryKey: ["interview", row.jobId],
    queryFn: () =>
      fetchApi<{ details: Record<string, string> }>("/interviews/" + row.jobId),
  });
  const details = data?.details;
  const username =
    details?.tg?.trim().replace(/^(?:https?:\/\/)?t\.me\/|^@/i, "") || "";
  const email = details?.mail?.trim() || "";
  const [url, setUrl] = useState(row.results[0]?.url || "");
  const [message, setMessage] = useState(
    "Здравствуйте! Мы с вами уже общались по поводу этой позиции. Подскажите, пожалуйста, актуальна ли ещё вакансия?",
  );
  const text = encodeURIComponent(message.trim() + "\n" + url);
  const valid = /^https?:\/\/[^\s]+$/i.test(url);
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogContent>
        <DialogTitle>Написать HR · {row.company}</DialogTitle>
        <DialogDescription>
          Проверьте, что вакансия открыта. Отправка вручную в Telegram или
          почте.
        </DialogDescription>
        <input
          className="rounded border bg-background p-2 text-sm"
          placeholder="Ссылка на актуальную вакансию"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <textarea
          className="rounded border bg-background p-2 text-sm"
          rows={5}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          {valid && /^[a-z0-9_]{5,32}$/i.test(username) && (
            <Button asChild size="sm">
              <a
                href={"https://t.me/" + username + "?text=" + text}
                target="_blank"
                rel="noreferrer"
                onClick={react}
              >
                Telegram · @{username}
              </a>
            </Button>
          )}
          {valid && /^[\w.+-]+@[\w.-]+\.[a-z]+$/i.test(email) && (
            <Button asChild size="sm" variant="outline">
              <a
                href={"mailto:" + email + "?subject=Android&body=" + text}
                onClick={react}
              >
                Email · {email}
              </a>
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={edit}>
            Контакты HR
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
export function FollowUps({
  undated = [],
  openJob,
  refresh,
}: {
  undated?: { id: string; name: string }[];
  openJob: (id: string) => void;
  refresh: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [write, setWrite] = useState<FollowUp>();
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: followKey,
    queryFn: () =>
      fetchApi<{ today: string; rows: FollowUp[] }>("/interviews/follow-ups"),
    refetchInterval: (q) =>
      q.state.data?.rows?.some((r) => r.pending) ? 4000 : 60000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const rows = query.data?.rows || [];
  const today = query.data?.today || "";
  const due = rows.filter((r) => r.due <= today);
  const waiting = rows.filter((r) => r.due > today);
  const eligible = due.filter((r) => r.reaction !== "skip" && !r.pending);
  const unseen = due
    .filter((r) => !r.shownAt)
    .map((r) => r.id)
    .join(",");
  const refetch = query.refetch;
  useEffect(() => {
    if (!open || !unseen) return;
    const timer = setTimeout(() => {
      if (!document.hidden)
        void post("shown", unseen.split(","))
          .then(() => refetch())
          .catch(() => toast.error("Не удалось отметить показ"));
    }, 300);
    return () => clearTimeout(timer);
  }, [open, unseen, refetch]);
  async function change(action: string, ids: string[], months?: number) {
    setBusy(true);
    try {
      await post(action, ids, months);
      await refetch();
      if (action === "apply") {
        await refresh();
        toast.success("Вакансия возвращена в «Отклик»");
      }
    } catch {
      toast.error("Не удалось обновить напоминание. Проверьте дату и статус.");
      await refetch();
    } finally {
      setBusy(false);
    }
  }
  function openCard(row: FollowUp) {
    setOpen(false);
    setWrite(undefined);
    openJob(row.jobId);
  }
  function table(items: FollowUp[], ready: boolean) {
    return (
      <section className="space-y-2">
        <h3 className="font-semibold">
          {ready ? "Можно откликнуться" : "Ещё на паузе"} · {items.length}
        </h3>
        {!items.length ? (
          <p className="text-muted-foreground text-xs">
            {ready
              ? "Срок повторного отклика ещё не наступил."
              : "Нет ожидающих вакансий."}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted text-muted-foreground">
                <tr>
                  {[
                    "Компания и вакансия",
                    "Дата отказа",
                    "Пауза",
                    "Повторный отклик",
                    ...(ready ? ["Вакансии и действия"] : ["Осталось"]),
                  ].map((k) => (
                    <th className="p-3" key={k}>
                      {k}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className="p-3 max-w-56">
                      <button
                        className="text-left font-semibold hover:underline"
                        type="button"
                        onClick={() => openCard(row)}
                      >
                        {row.company}
                      </button>
                      <p>{row.title}</p>
                      <a
                        className="underline text-muted-foreground"
                        href={row.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Старая вакансия ↗
                      </a>
                    </td>
                    <td className="p-3">
                      <button
                        className="underline"
                        title="Открыть историю и изменить дату"
                        type="button"
                        onClick={() => openCard(row)}
                      >
                        {date(row.rejected)}
                      </button>
                    </td>
                    <td className="p-3">
                      <select
                        className="rounded border bg-background p-1"
                        aria-label={"Срок паузы " + row.company}
                        disabled={busy}
                        value={row.months}
                        onChange={(e) =>
                          void change(
                            "months",
                            [row.id],
                            Number(e.target.value),
                          )
                        }
                      >
                        {Array.from({ length: 37 }, (_, n) => n).map((i) => (
                          <option value={i} key={i}>
                            {i} мес.
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-3 min-w-36">
                      <b>{date(row.due)}</b>
                      {ready && (
                        <div className="mt-1 text-muted-foreground space-y-1">
                          <p>
                            {row.shownAt
                              ? "Показано " + stamp(row.shownAt)
                              : "Новое напоминание"}
                          </p>
                          <p>
                            {row.reaction && row.reactedAt
                              ? reactions[row.reaction] +
                                " · " +
                                stamp(row.reactedAt)
                              : "Нет реакции"}
                          </p>
                        </div>
                      )}
                    </td>
                    <td className="p-3">
                      {!ready ? (
                        <b>{remaining(today, row.due)}</b>
                      ) : (
                        <div className="space-y-2 min-w-56">
                          {row.pending && <p>Поиск в фоне…</p>}
                          {row.error && <p>{row.error}</p>}
                          {row.checkedAt && (
                            <p className="text-muted-foreground">
                              {row.results.length
                                ? "Поиск"
                                : "Ничего не найдено"}{" "}
                              · {stamp(row.checkedAt)}
                            </p>
                          )}
                          {row.results.map((hit) => (
                            <a
                              key={hit.url}
                              className="block underline"
                              target="_blank"
                              rel="noreferrer"
                              href={hit.url}
                            >
                              {hit.title} ↗ ·{" "}
                              {hit.verified
                                ? "Есть признаки открытой вакансии"
                                : "Проверить вручную"}
                            </a>
                          ))}
                          <div className="flex flex-wrap gap-1">
                            {row.reaction !== "skip" && (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy || row.pending}
                                  onClick={() =>
                                    void change("search", [row.id])
                                  }
                                >
                                  Найти вакансии
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setWrite(row)}
                                >
                                  Написать HR
                                </Button>
                                <Button
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        "Вы уже откликнулись повторно? Вакансия перейдёт в «Отклик». Сообщение не отправляется.",
                                      )
                                    )
                                      void change("apply", [row.id]);
                                  }}
                                >
                                  Снова в отклик
                                </Button>
                              </>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() =>
                                void change(
                                  row.reaction === "skip" ? "restore" : "skip",
                                  [row.id],
                                )
                              }
                            >
                              {row.reaction === "skip"
                                ? "Вернуть"
                                : "Неактуально"}
                            </Button>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  }
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="h-8 text-xs gap-1"
        onClick={() => setOpen(true)}
      >
        <Bell className="size-3.5" />
        Повторный отклик
        {due.some((r) => r.reaction !== "skip") && (
          <b className="text-primary">
            {due.filter((r) => r.reaction !== "skip").length}
          </b>
        )}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-6xl max-h-[92dvh] overflow-y-auto text-sm">
          <DialogTitle>Повторный отклик</DialogTitle>
          <DialogDescription>
            По умолчанию пауза длится 6 календарных месяцев после отказа.
            Измените срок, если компания указала другой. Нажмите на дату отказа
            для редактирования в карточке.
          </DialogDescription>
          {query.isError ? (
            <Button onClick={() => void refetch()}>Повторить загрузку</Button>
          ) : query.isPending ? (
            "Загрузка…"
          ) : (
            <>
              <Button
                className="justify-self-start"
                size="sm"
                disabled={busy || !eligible.length}
                onClick={() =>
                  void change(
                    "search",
                    eligible.map((r) => r.id),
                  )
                }
              >
                <Search className="size-4 mr-1" />
                Найти актуальные вакансии · {eligible.length}
              </Button>
              {table(due, true)}
              {table(waiting, false)}
              {undated.length > 0 && (
                <section className="space-y-2">
                  <h3 className="font-semibold">Фриз · уточнить дату отказа</h3>
                  <p className="text-muted-foreground">
                    После ввода даты JobOps рассчитает срок повторного отклика.
                  </p>
                  {undated.map((r) => (
                    <Button
                      variant="outline"
                      size="sm"
                      key={r.id}
                      onClick={() => {
                        setOpen(false);
                        openJob(r.id);
                      }}
                    >
                      {r.name} · указать дату
                    </Button>
                  ))}
                </section>
              )}
            </>
          )}
          {write && (
            <Message
              row={write}
              close={() => setWrite(undefined)}
              edit={() => openCard(write)}
              react={() => void change("write", [write.id])}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
