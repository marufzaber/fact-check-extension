// The REAL fact-check server (server/src/main.ts) for e2e, with the fake Claude
// (tests/fake-claude/claude) in place of Claude Code. QA, PLAN T3.1.
//
// Each check picks its fixture with "fake-fixture:<name>" in the selected text
// or the page title (both reach Claude's stdin). The fake's invocation log shows
// what the server really ran: argv, cwd, stdin, env var names, pids.
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../../../server/src/main.ts";

export const FAKE_CLAUDE = join(import.meta.dir, "../../fake-claude/claude");

export type FakeEvent = {
  event: "start" | "exit" | "signal" | "auth-status";
  pid: number;
  fixture?: string;
  argv?: string[];
  cwd?: string;
  stdin?: string;
  envNames?: string[];
  code?: number;
};

/**
 * The fake appends one JSON line per event while the test reads the file, so the
 * last line can be half-written. Use only lines that end in a newline.
 */
export function completeLines(text: string): string[] {
  const lines = text.split("\n");
  lines.pop(); // after the last "\n": "" or a line still being written
  return lines.filter(Boolean);
}

export type RealServer = {
  url: string;
  key: string;
  /** Everything the fake Claude logged so far. */
  fake(): FakeEvent[];
  /** Fake Claude runs (one per Claude Code process the server started). */
  runs(): FakeEvent[];
  /** Claude Code processes still alive. */
  livePids(): number[];
  /** Server slots in use (checks whose process hasn't exited yet). */
  running(): number;
  stop(): Promise<void>;
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export async function startRealServer(opts: { timeoutMs?: number; stepMs?: number } = {}): Promise<RealServer> {
  const dir = mkdtempSync(join(tmpdir(), "fc-e2e-server-"));
  const log = join(dir, "fake-claude.log");
  // A fresh random key per run: never a real one.
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const app = await start(
    {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: "0",
      FC_ACCESS_KEY: key,
      CLAUDE_PATH: FAKE_CLAUDE,
      FC_CLAUDE_CONFIG_DIR: join(dir, "claude-config"),
      FC_CHECK_TIMEOUT_MS: String(opts.timeoutMs ?? 120_000),
      FC_SELF_HOSTS: "", // no DNS lookups in CI
    },
    { claudeExtraEnv: { FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_STEP_MS: String(opts.stepMs ?? 60) } },
  );
  const fake = (): FakeEvent[] =>
    existsSync(log)
      ? completeLines(readFileSync(log, "utf8")).map((l) => JSON.parse(l) as FakeEvent)
      : [];
  return {
    url: `http://127.0.0.1:${app.server.port}`,
    key,
    fake,
    runs: () => fake().filter((e) => e.event === "start"),
    livePids: () => fake().filter((e) => e.event === "start").map((e) => e.pid).filter(alive),
    running: () => app.runner.runningCount,
    stop: () => app.stop(),
  };
}

/** Polls `cond` until it's true or `ms` pass. Returns how long it took. */
export async function waitUntil(cond: () => boolean | Promise<boolean>, ms: number, what: string): Promise<number> {
  const t0 = Date.now();
  while (!(await cond())) {
    if (Date.now() - t0 > ms) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
    await Bun.sleep(25);
  }
  return Date.now() - t0;
}
