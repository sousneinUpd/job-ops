import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResearchError, research } from "./interview-research";

const execFileMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    default: { ...actual, execFile: execFileMock },
    execFile: execFileMock,
  };
});

let prompt = "";
let cwd = "";
let args: string[] = [];
let childEnv: NodeJS.ProcessEnv = {};
let schema: unknown;

type Failure = Error & { code?: string | number; killed?: boolean };

function mockResult(answer: string, err: Failure | null = null, stderr = "") {
  execFileMock.mockImplementation(
    (
      _command: string,
      cliArgs: string[],
      options: { cwd: string; env: NodeJS.ProcessEnv },
      callback: (err: Failure | null, out: string, stderr: string) => void,
    ) => {
      cwd = options.cwd;
      args = cliArgs;
      childEnv = options.env;
      schema = JSON.parse(
        readFileSync(args[args.indexOf("--output-schema") + 1], "utf8"),
      );
      return {
        stdin: {
          on: () => ({
            end: (text: string) => {
              prompt = text;
              if (!err)
                writeFileSync(
                  args[args.indexOf("--output-last-message") + 1],
                  answer,
                );
              callback(err, "unexpected CLI stdout", stderr);
            },
          }),
        },
      };
    },
  );
}

describe("Codex CLI interview research", () => {
  beforeEach(() => {
    execFileMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses isolated structured output and only allows live search on request", async () => {
    vi.stubEnv("CODEX_APP_SERVER_BIN", "C:\\Program Files\\Codex\\codex.exe");
    vi.stubEnv("HTTPS_PROXY", "http://proxy.example:8080");
    vi.stubEnv("JOBOPS_GMAIL_SMTP_PASSWORD", "fixture-secret");
    mockResult('{"salary":" 100000 RUB "}');
    await expect(research(["salary"], "public company", true)).resolves.toEqual(
      { salary: "100000 RUB" },
    );
    expect(execFileMock.mock.calls[0][0]).toBe(
      "C:\\Program Files\\Codex\\codex.exe",
    );
    expect(args).toContain("--search");
    expect(args).toContain('web_search="live"');
    expect(args).toContain("--ignore-user-config");
    expect(args).toContain("--ephemeral");
    expect(args).toContain("--no-subagents");
    expect(args).toContain("read-only");
    expect(args).toEqual(
      expect.arrayContaining([
        "--disable",
        "shell_tool",
        "apps",
        "hooks",
        "plugins",
      ]),
    );
    expect(prompt).toContain("public company");
    expect(childEnv.HTTPS_PROXY).toBe("http://proxy.example:8080");
    expect(childEnv.JOBOPS_GMAIL_SMTP_PASSWORD).toBeUndefined();
    expect(schema).toEqual({
      type: "object",
      properties: { salary: { type: "string" } },
      required: ["salary"],
      additionalProperties: false,
    });
    expect(existsSync(cwd)).toBe(false);

    mockResult('{"salary":""}');
    await expect(research(["salary"], "public text", false)).resolves.toEqual({
      salary: "",
    });
    expect(args).not.toContain("--search");
    expect(args).toContain('web_search="disabled"');
  });

  it.each([
    [
      Object.assign(new Error("private path"), { code: "ENOENT" }),
      "",
      "unavailable",
    ],
    [Object.assign(new Error("private path"), { killed: true }), "", "timeout"],
    [
      new Error("private path"),
      "ERROR: 401 Unauthorized token=fixture-secret",
      "auth",
    ],
    [
      new Error("private path"),
      "unexpected status 403 Forbidden <html>fixture-secret</html>\nERROR: workspace routing discovery failed",
      "access",
    ],
    [
      new Error("private path"),
      "ERROR: 429 Too Many Requests fixture-secret",
      "rateLimit",
    ],
    [
      new Error("private path"),
      "ERROR: workspace routing discovery failed fixture-secret",
      "network",
    ],
    [new Error("private path"), "unknown fixture-secret", "failed"],
  ])("returns a safe error for %s (%s)", async (error, stderr, kind) => {
    mockResult("", error, stderr);
    const result = await research(["salary"], "public company", true).catch(
      (failure) => failure,
    );
    expect(result).toBeInstanceOf(ResearchError);
    expect(result.kind).toBe(kind);
    expect(result.message).not.toMatch(/fixture-secret|private path/);
    expect(existsSync(cwd)).toBe(false);
  });

  it.each([
    "",
    "not JSON",
    '{"salary":123}',
    '{"other":"unknown"}',
  ])("rejects malformed output %s", async (answer) => {
    mockResult(answer);
    await expect(
      research(["salary"], "public company", true),
    ).rejects.toMatchObject({ kind: "invalidResponse" });
    expect(existsSync(cwd)).toBe(false);
  });
});
