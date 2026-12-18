import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { installedModels } from "./model-engine";

it("discovers downloaded local models in a configured directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "jobops-models-"));
  vi.stubEnv("JOBOPS_OLLAMA_MODELS_DIR", root);
  try {
    const model = join(
      root,
      "manifests",
      "registry.ollama.ai",
      "library",
      "qwen3",
    );
    await mkdir(model, { recursive: true });
    await writeFile(join(model, "4b-instruct"), "{}");
    await writeFile(join(model, "4b-cloud"), "{}");
    expect(installedModels()).toEqual(["qwen3:4b-instruct"]);
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});
