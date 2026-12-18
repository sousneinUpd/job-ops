import { gunzipSync } from "node:zlib";
import { publicText } from "./public-sources";

type Board = { platform: string; slug: string; name: string };
const base = "https://cdn.jsdelivr.net/gh/ConorsCode/open-jobs-data@main/";
export function shortlist(
  companies: Board[],
  jobs: { title: string; company: string; platform: string }[],
) {
  if (!Array.isArray(companies) || !Array.isArray(jobs)) throw Error("format");
  const employers = new Set(
    jobs
      .filter((j) => /android|\bkmp\b|kotlin multiplatform/i.test(j.title))
      .map((j) => j.platform + ":" + j.company),
  );
  return companies.filter((c) => employers.has(c.platform + ":" + c.name));
}
async function directory(signal: AbortSignal) {
  const r = await fetch(
    "https://cdn.jsdelivr.net/gh/moonie0201/ats-directory@main/companies.jsonl.gz",
    { signal, redirect: "error", credentials: "omit" },
  );
  if (!r.ok || !r.body) throw Error("directory");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of r.body) {
    bytes += chunk.length;
    if (bytes > 500000) throw Error("size");
    chunks.push(chunk);
  }
  const raw = gunzipSync(Buffer.concat(chunks), {
    maxOutputLength: 4000000,
  }).toString();
  return raw
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .filter((c) => c.status === "ok")
    .map((c) => ({ platform: c.provider, slug: c.slug, name: "" }));
}
export async function autoBoards(signal: AbortSignal) {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(32000)]);
  const [index, pool] = await Promise.allSettled([
    Promise.all(
      ["companies", "data/jobs"].map(async (path) =>
        JSON.parse(await publicText(base + path + ".json", limit, 32)),
      ),
    ).then(([companies, jobs]) => shortlist(companies, jobs)),
    directory(limit),
  ]);
  const day = Math.floor(Date.now() / 86400000);
  function choose(provider: string, seed: string[]) {
    const valid = (r: Board) =>
      r.platform === provider && /^[a-z0-9_-]{1,60}$/i.test(r.slug);
    const selected = new Set(seed);
    function rotate(rows: Board[], n: number) {
      const list = rows.filter(valid);
      for (let i = 0; i < Math.min(n, list.length); i++)
        selected.add(list[(day * n + i) % list.length].slug);
    }
    if (index.status === "fulfilled") rotate(index.value, 8);
    if (pool.status === "fulfilled") rotate(pool.value, 4);
    return [...selected];
  }
  return {
    ashby: choose("ashby", ["elevenlabs", "voize", "revenuecat"]),
    greenhouse: choose("greenhouse", [
      "monzo",
      "dkbcodefactory",
      "lhvuk",
      "navvis",
    ]),
    issues: [
      index.status === "rejected" ? "Недоступен индекс вакансий" : "",
      pool.status === "rejected" ? "Недоступен каталог досок" : "",
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
