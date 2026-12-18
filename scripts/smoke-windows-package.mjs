import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

if (process.platform !== "win32" || !process.argv[2]) {
  throw new Error(
    "Usage on Windows: node scripts/smoke-windows-package.mjs <unpacked-directory>",
  );
}
const cwd = resolve(process.argv[2]);
const dataDir = await mkdtemp(join(tmpdir(), "jobops-release-smoke-"));
const socket = createServer();
await new Promise((ok, fail) =>
  socket.once("error", fail).listen(0, "127.0.0.1", ok),
);
const { port } = socket.address();
await new Promise((ok) => socket.close(ok));
const url = `http://127.0.0.1:${port}`;
const child = spawn(
  process.env.JOBOPS_SMOKE_PWSH || "pwsh.exe",
  [
    "-NoProfile",
    "-File",
    join(cwd, "scripts", "Start-JobOps.ps1"),
    "-Port",
    String(port),
    "-DataDir",
    dataDir,
    "-SkipModelDownload",
  ],
  { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
);
let tail = "";
let closed = false;
let startError;
child.once("error", (error) => {
  startError = error;
});
child.once("close", () => {
  closed = true;
});
for (const stream of [child.stdout, child.stderr]) {
  stream.on("data", (chunk) => {
    tail = (tail + chunk).slice(-6000);
  });
}
async function request(path, options = {}) {
  const res = await fetch(url + path, {
    signal: AbortSignal.timeout(3000),
    ...options,
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res;
}
try {
  const deadline = Date.now() + 240_000;
  let alive = false;
  while (!closed && !startError && Date.now() < deadline) {
    try {
      await request("/health");
      alive = true;
      break;
    } catch {
      await delay(800);
    }
  }
  if (startError) throw startError;
  if (!alive) throw new Error("Packaged application did not start.");
  const ui = await request("/onboarding");
  const bootstrap = await (await request("/api/auth/bootstrap-status")).json();
  if (
    !ui.headers.get("content-type")?.includes("text/html") ||
    !bootstrap.data?.setupRequired
  ) {
    throw new Error("Empty database onboarding was not available.");
  }
  const setup = await (
    await request("/api/auth/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: "release-smoke",
        password: randomUUID(),
      }),
    })
  ).json();
  if (!setup.data?.token) throw new Error("Cannot create a test account.");
  await request("/api/local-agents", {
    headers: { authorization: `Bearer ${setup.data.token}` },
  });
  console.log(
    "Windows ZIP: install, build, migration, onboarding and local agents OK.",
  );
} catch (error) {
  console.error(error.message);
  console.error(tail);
  process.exitCode = 1;
} finally {
  if (child.pid && !closed) {
    spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
  }
  await rm(dataDir, {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 200,
  });
}
