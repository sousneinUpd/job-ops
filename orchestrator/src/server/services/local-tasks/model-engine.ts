import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { conflict, serviceUnavailable } from "@infra/errors";
import { getDataDir } from "@server/config/dataDir";
import type { ModelPreview, PreviewRequest } from "@shared/local-models";
import { displayResult, messages, outputFormat } from "./model-prompts";

const base = "http://127.0.0.1:11439";
const modelDir = () =>
  resolve(
    process.env.JOBOPS_OLLAMA_MODELS_DIR?.trim() ||
      join(getDataDir(), "ollama-models"),
  );
const allowed = (s: string) =>
  /^[a-z0-9][a-z0-9_.-]*$/i.test(s) && !/cloud/i.test(s);
export function installedModels() {
  const library = join(
    modelDir(),
    "manifests",
    "registry.ollama.ai",
    "library",
  );
  if (!existsSync(library)) return [];
  return readdirSync(library, { withFileTypes: true })
    .filter((d) => d.isDirectory() && allowed(d.name))
    .flatMap((d) =>
      readdirSync(join(library, d.name), { withFileTypes: true })
        .filter((f) => f.isFile() && allowed(f.name))
        .map((f) => d.name + ":" + f.name),
    )
    .sort();
}

// One physical GPU. Only the child we launched may receive inputs or be stopped.
let child: ChildProcess | undefined;
let idle: NodeJS.Timeout | undefined;
let busy = false;
export function shutdownEngine() {
  clearTimeout(idle);
  child?.kill();
  child = undefined;
}
async function request(path: string, options: RequestInit = {}) {
  const response = await fetch(base + "/api/" + path, {
    signal: AbortSignal.timeout(1500),
    ...options,
    redirect: "error",
  });
  if (!response.ok) throw new Error("Ollama request failed");
  return response.json();
}
export async function engineState() {
  if (child) {
    try {
      const info = await request("ps");
      return {
        running: true,
        loaded: info.models.map((m: { name: string }) => m.name) as string[],
      };
    } catch {}
  }
  return { running: false, loaded: [] as string[] };
}
async function ensureEngine() {
  if (child && (await engineState()).running) return;
  if (child) throw new Error("Engine unavailable");
  // Never adopt an existing server on this port.
  const occupied = await fetch(base + "/api/version", {
    signal: AbortSignal.timeout(1200),
    redirect: "manual",
  }).catch(() => null);
  if (occupied) throw new Error("Local port in use");
  const windowsExecutable = join(
    process.env.LOCALAPPDATA ?? "",
    "Programs",
    "Ollama",
    "ollama.exe",
  );
  const executable =
    process.env.JOBOPS_OLLAMA_BIN?.trim() ||
    (process.platform === "win32" && existsSync(windowsExecutable)
      ? windowsExecutable
      : "ollama");
  const server = spawn(executable, ["serve"], {
    windowsHide: true,
    stdio: "ignore",
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      USERPROFILE: process.env.USERPROFILE,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      APPDATA: process.env.APPDATA,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      HOME: process.env.HOME,
      OLLAMA_HOST: base.slice(7),
      OLLAMA_MODELS: realpathSync.native(modelDir()),
      OLLAMA_KEEP_ALIVE: "60s",
      OLLAMA_NO_CLOUD: "1",
      OLLAMA_NUM_PARALLEL: "1",
      OLLAMA_MAX_LOADED_MODELS: "1",
    },
  });
  child = server;
  const clear = () => {
    if (child === server) child = undefined;
  };
  server.once("exit", clear);
  server.once("error", clear);
  for (let i = 0; i < 50 && child === server; i++) {
    await delay(200);
    if (child === server && (await engineState()).running && child === server)
      return;
  }
  throw new Error("Ollama failed to start");
}

export async function previewModel(
  input: PreviewRequest,
  structured?: {
    messages: { role: string; content: string }[];
    format: object;
  },
): Promise<ModelPreview> {
  if (busy) throw conflict("Модель занята. Дождитесь окончания проверки.");
  busy = true;
  clearTimeout(idle);
  const start = Date.now();
  try {
    await ensureEngine();
    const response = await request("chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(180000),
      body: JSON.stringify({
        model: input.model,
        messages: structured?.messages ?? messages(input),
        format: structured?.format ?? outputFormat(input),
        stream: false,
        think: false,
        keep_alive: "60s",
        options: { temperature: 0, num_ctx: 4096, num_predict: 768 },
      }),
    });
    const text = response.message?.content?.trim();
    if (typeof text !== "string" || !text || response.done_reason === "length")
      throw new Error("Incomplete output");
    let output = structured ? text : displayResult(text, input);
    if (
      input.task === "letter" &&
      (input.language === "en") === /[а-яё]/i.test(input.facts ?? "")
    ) {
      const translation: PreviewRequest = {
        ...input,
        task: "translate",
        text: output,
      };
      const translated = await request("chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(90000),
        body: JSON.stringify({
          model: input.model,
          messages: messages(translation),
          format: outputFormat(translation),
          stream: false,
          think: false,
          keep_alive: "60s",
          options: { temperature: 0, num_ctx: 4096, num_predict: 768 },
        }),
      });
      output = displayResult(translated.message.content, translation);
    }
    if (!output?.trim()) throw new Error("Missing output");
    return {
      model: input.model,
      text: output,
      elapsedMs: Date.now() - start,
      tokensPerSecond: response.eval_duration
        ? Math.round((response.eval_count * 1e9) / response.eval_duration)
        : 0,
    };
  } catch {
    throw serviceUnavailable(
      "Нет полного ответа от локальной модели. Проверьте Ollama и длину текста.",
    );
  } finally {
    busy = false;
    idle = setTimeout(shutdownEngine, 60_000);
    idle.unref();
  }
}
