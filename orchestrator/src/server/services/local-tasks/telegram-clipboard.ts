import { execFile } from "node:child_process";
import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { conflict, forbidden } from "@infra/errors";
import { validPdfName } from "./cv-filename";

const run = promisify(execFile);
const script = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$files = New-Object System.Collections.Specialized.StringCollection
[void]$files.Add($env:JOBOPS_ATTACHMENT)
[System.Windows.Forms.Clipboard]::SetFileDropList($files)
if (-not [System.Windows.Forms.Clipboard]::GetFileDropList().Contains($env:JOBOPS_ATTACHMENT)) {throw 'Clipboard unavailable'}`;

export function localClipboardAllowed(
  peer: string | undefined,
  origin: string | undefined,
  port: number | undefined,
) {
  return (
    process.platform === "win32" &&
    process.env.JOBOPS_BIND_HOST === "127.0.0.1" &&
    (peer === "127.0.0.1" || peer === "::ffff:127.0.0.1") &&
    !!port &&
    (origin === "http://127.0.0.1:" + port ||
      origin === "http://localhost:" + port)
  );
}
let copying = false;
export async function copyResumeFile(pdf: Buffer, name: string) {
  if (!validPdfName(name)) throw forbidden();
  if (process.platform !== "win32" || !process.env.SystemRoot)
    throw forbidden();
  if (copying) throw conflict("Буфер обмена занят. Повторите копирование.");
  copying = true;
  try {
    const folder = await mkdtemp(join(tmpdir(), "jobops-telegram-"));
    const file = join(folder, name);
    const clean = async () => {
      await unlink(file).catch(() => {});
      await rmdir(folder).catch(() => {});
    };
    try {
      await writeFile(file, pdf, { flag: "wx", mode: 0o600 });
      const shell = join(
        process.env.SystemRoot,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      );
      await run(
        shell,
        ["-NoProfile", "-NonInteractive", "-STA", "-Command", script],
        {
          windowsHide: true,
          timeout: 8000,
          env: {
            SystemRoot: process.env.SystemRoot,
            TEMP: tmpdir(),
            TMP: tmpdir(),
            JOBOPS_ATTACHMENT: file,
          },
        },
      );
      setTimeout(() => void clean(), 15 * 60 * 1000).unref();
    } catch {
      await clean();
      throw conflict(
        "Не удалось скопировать PDF. Скачайте его и прикрепите вручную.",
      );
    }
  } finally {
    copying = false;
  }
}
