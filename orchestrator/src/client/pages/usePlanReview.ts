import type { PlanInput, PlanResult, PlanRow } from "@shared/application-plan";
import { useEffect, useState } from "react";
import { fetchApi } from "../api/core";

type Check = { body: string; result?: PlanResult; error?: string };
export function usePlanReview(
  input: PlanInput | null,
  rows: PlanRow[],
  cvsUpdatedAt: number,
) {
  const body = input ? JSON.stringify(input) : "";
  const [check, setCheck] = useState<Check>();
  const [attempt, retry] = useState(0);
  const key = JSON.stringify([attempt, cvsUpdatedAt, body]);
  useEffect(() => {
    if (!body) {
      setCheck(undefined);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await fetchApi<PlanResult>(
          "/local-agents/plans/preview",
          { method: "POST", body, signal: controller.signal },
        );
        if (!controller.signal.aborted) setCheck({ body: key, result });
      } catch (e) {
        if (!controller.signal.aborted)
          setCheck({
            body: key,
            error:
              e instanceof Error ? e.message : "Не удалось проверить отклик.",
          });
      }
    }, 250);
    const refresh = setInterval(() => retry((n) => n + 1), 540000);
    return () => {
      clearTimeout(timer);
      clearInterval(refresh);
      controller.abort();
    };
  }, [body, key]);
  const current = body && check?.body === key ? check : undefined;
  const result = current?.result;
  const changed =
    !!result &&
    (!input ||
      result.rows.length !== input.items.length ||
      result.rows.some((r, i) => {
        const item = input.items[i];
        const row = rows.find((v) => v.id === r.id);
        return (
          !row ||
          item.id !== r.id ||
          row.title !== r.title ||
          row.company !== r.company ||
          r.draft !== item.draft.trim() ||
          Object.keys(r.channels).length !== item.channels.length ||
          item.channels.some(
            (c) => !r.channels[c] || row.channels[c] !== r.channels[c],
          ) ||
          !!(
            (item.cvId || input.cvId) &&
            r.cv &&
            (item.cvId || input.cvId) !== r.cv.id
          )
        );
      }));
  const blocked =
    !result?.review ||
    changed ||
    result.rows.some(
      (r) =>
        !r.cv ||
        !r.draft.trim() ||
        r.issues.some((issue) =>
          /Вакансия закрыта|Уже есть попытка Gmail|Нет адресата|Данные изменились/.test(
            issue,
          ),
        ),
    );
  return {
    result,
    blocked,
    checking: !!body && !current,
    error: changed
      ? "Данные изменились. Откройте отклик заново и проверьте адресата и файл."
      : current?.error,
    retry: () => {
      setCheck(undefined);
      retry((n) => n + 1);
    },
  };
}
