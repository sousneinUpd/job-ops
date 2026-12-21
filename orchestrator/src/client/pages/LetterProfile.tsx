import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { fetchApi } from "../api/core";

type Language = "ru" | "en";
type Profile = Partial<Record<Language, string>>;
const key = ["local-agents", "letter-background"];
const path = "/local-agents/plans/background";
export function useLetterProfile() {
  return useQuery({
    queryKey: key,
    queryFn: () => fetchApi<Profile>(path),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
export function LetterProfile({ initial = "ru" }: { initial?: Language }) {
  const client = useQueryClient();
  const profile = useLetterProfile();
  const [language, choose] = useState(initial);
  const [edits, edit] = useState<Profile>({});
  const saved = profile.data?.[language] ?? "";
  const facts = edits[language] ?? saved;
  const save = useMutation({
    mutationFn: (input: { language: Language; facts: string }) =>
      fetchApi(path, { method: "POST", body: JSON.stringify(input) }),
    onSuccess: async (_, input) => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData<Profile>(key, (old) => ({
        ...old,
        [input.language]: input.facts,
      }));
      edit((old) => ({ ...old, [input.language]: undefined }));
    },
  });
  return (
    <section className="space-y-2 rounded-xl border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-semibold">Общее сопроводительное</h3>
        {(["ru", "en"] as const).map((l) => (
          <Button
            type="button"
            key={l}
            size="sm"
            aria-pressed={language === l}
            variant={language === l ? "default" : "outline"}
            onClick={() => choose(l)}
          >
            {l.toUpperCase()}
          </Button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        Сначала коротко представьтесь. Дальше укажите по одному достижению на
        строку. Для каждой вакансии JobOps выберет до трёх подходящих примеров.
      </p>
      <textarea
        className="w-full rounded-md border bg-background p-3 text-sm"
        aria-label={"Общее сопроводительное " + language.toUpperCase()}
        rows={7}
        maxLength={1200}
        value={facts}
        disabled={profile.isPending || save.isPending}
        onChange={(e) => edit({ ...edits, [language]: e.target.value })}
      />
      <div className="flex items-center gap-3">
        <Button
          type="button"
          size="sm"
          disabled={!facts.trim() || saved === facts.trim() || save.isPending}
          onClick={() => save.mutate({ language, facts: facts.trim() })}
        >
          {save.isPending ? "Сохранение…" : "Сохранить основу"}
        </Button>
        <span className="text-xs text-muted-foreground">
          {facts.length}/1200
        </span>
        {save.isSuccess &&
          save.variables.language === language &&
          facts === saved && <output>Сохранено</output>}
      </div>
      {profile.isError && (
        <p role="alert">
          Не удалось загрузить основу.{" "}
          <button type="button" onClick={() => void profile.refetch()}>
            Повторить
          </button>
        </p>
      )}
      {save.isError && <p role="alert">{save.error.message}</p>}
    </section>
  );
}
