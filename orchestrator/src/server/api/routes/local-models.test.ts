import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type ModelChoices,
  type ModelState,
  modelTasks,
} from "@shared/local-models";
import { afterEach, describe, expect, it } from "vitest";
import { startServer, stopServer } from "./test-utils";

let instance: Awaited<ReturnType<typeof startServer>> | undefined;

afterEach(async () => {
  if (instance) await stopServer(instance);
  instance = undefined;
});

async function request(path: string, body?: unknown) {
  if (!instance) throw new Error("Server not started");
  const response = await fetch(`${instance.baseUrl}/api/local-agents${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      "x-request-id": "models-test",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json();
  expect(response.headers.get("x-request-id")).toBe("models-test");
  expect(json.meta.requestId).toBe("models-test");
  return { status: response.status, json };
}

async function setup() {
  instance = await startServer();
  const manifests = join(
    instance.tempDir,
    "ollama-models",
    "manifests",
    "registry.ollama.ai",
    "library",
    "qwen3",
  );
  await mkdir(manifests, { recursive: true });
  for (const tag of ["4b-instruct", "1.7b"])
    await writeFile(join(manifests, tag), "");
}

async function state(body?: unknown): Promise<ModelState> {
  const { status, json } = await request("/models", body);
  expect(status).toBe(200);
  expect(json.ok).toBe(true);
  return json.data;
}

async function invalid(path: string, body: unknown) {
  const { status, json } = await request(path, body);
  expect(status).toBe(400);
  expect(json).toMatchObject({ ok: false, error: { code: "INVALID_REQUEST" } });
}

describe("local model controls", () => {
  it("lists installed manifests without starting the engine and persists task choices", async () => {
    await setup();
    const initial = await state();
    expect(initial.installed).toEqual(
      expect.arrayContaining(["qwen3:4b-instruct", "qwen3:1.7b"]),
    );
    expect(initial.running).toBe(false);
    const choices: ModelChoices = {
      extract: "qwen3:4b-instruct",
      format: "qwen3:1.7b",
      translate: "qwen3:4b-instruct",
      letter: "qwen3:4b-instruct",
      contacts: "qwen3:1.7b",
    };
    expect((await state({ choices })).choices).toEqual(choices);
    expect((await state()).choices).toEqual(choices);
    expect((await state()).running).toBe(false);
  });

  it("rejects incomplete, remote and scoped choices", async () => {
    await setup();
    const choices = Object.fromEntries(
      modelTasks.map((task) => [task, "qwen3:1.7b"]),
    );
    for (const body of [
      {},
      { choices: { extract: "qwen3:1.7b" } },
      { choices: { ...choices, letter: "unknown:latest" } },
      { choices: { ...choices, letter: "gpt-4o" } },
      { choices, profileId: "other" },
      { choices, tenantId: "other" },
      { choices, url: "https://example.com" },
      { choices: { ...choices, extra: "qwen3:1.7b" } },
    ])
      await invalid("/models", body);
  });

  it("rejects invalid previews before contacting any engine", async () => {
    await setup();
    const preview = {
      task: "extract",
      model: "qwen3:1.7b",
      text: "Example vacancy",
      language: "en",
    };
    for (const body of [
      { ...preview, task: "send" },
      { ...preview, model: "gpt-4o" },
      { ...preview, model: "https://example.com/model" },
      { ...preview, text: "" },
      { ...preview, text: "a".repeat(5001) },
      { ...preview, language: "de" },
      { ...preview, profileId: "other" },
      { ...preview, url: "https://example.com" },
      { ...preview, task: "letter" },
      { ...preview, task: "letter", facts: "" },
      { ...preview, task: "letter", facts: "a".repeat(1201) },
    ])
      await invalid("/models/preview", body);
    const paused = await request("", { action: "mode", mode: "paused" });
    expect(paused.status).toBe(200);
    const { status, json } = await request("/models/preview", preview);
    expect(status).toBe(409);
    expect(json).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });
});
