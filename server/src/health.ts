import { statSync } from "node:fs";
import type { ServerConfig } from "./config.ts";
import { claudeEnv } from "./claude-env.ts";

export type ClaudeStatus = "ready" | "signed_out";

const TIMEOUT_MS = 10_000;

/**
 * Asks Claude Code itself whether it is signed in (`claude auth status --json`).
 * Uses no plan quota and never reads the token. Anything other than a clear
 * "logged in" counts as signed out, so /health never claims more than it knows.
 */
export async function claudeAuthStatus(
  config: Pick<ServerConfig, "claudePath" | "claudeConfigDir">,
  extraEnv: Record<string, string> = {},
): Promise<ClaudeStatus> {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn([config.claudePath, "auth", "status", "--json"], {
      env: { ...claudeEnv(config), ...extraEnv },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
  } catch {
    return "signed_out";
  }
  const timer = setTimeout(() => proc.kill("SIGKILL"), TIMEOUT_MS);
  try {
    const [out, code] = await Promise.all([new Response(proc.stdout as ReadableStream).text(), proc.exited]);
    if (code !== 0) return "signed_out";
    const status = JSON.parse(out) as { loggedIn?: unknown };
    return status.loggedIn === true ? "ready" : "signed_out";
  } catch {
    return "signed_out";
  } finally {
    clearTimeout(timer);
  }
}

export interface StatusCache {
  (): Promise<ClaudeStatus>;
  /** Forget the cached answer, e.g. after a check found Claude Code signed out. */
  invalidate(): void;
}

/** Caches the status briefly so repeated /health calls don't each start a process. */
export function cachedStatus(
  fetchStatus: () => Promise<ClaudeStatus>,
  ttlMs = 15_000,
  now: () => number = Date.now,
): StatusCache {
  let cached: { at: number; value: Promise<ClaudeStatus> } | null = null;
  const get = () => {
    const t = now();
    if (!cached || t - cached.at >= ttlMs) cached = { at: t, value: fetchStatus() };
    return cached.value;
  };
  return Object.assign(get, { invalidate: () => (cached = null) });
}

/**
 * Remembers a sign-out that a check ran into. `claude auth status` can still say
 * "logged in" when the stored sign-in is no longer accepted, so /health keeps
 * saying signed_out until Claude Code's credentials file changes (a renewal) or
 * a later check works.
 */
export class SignInWatch {
  private mark: { mtime: number | null } | null = null;

  constructor(private credentialsFile: string) {}

  private mtime(): number | null {
    try {
      return statSync(this.credentialsFile).mtimeMs;
    } catch {
      return null;
    }
  }

  signedOut(): void {
    this.mark = { mtime: this.mtime() };
  }

  working(): void {
    this.mark = null;
  }

  stillSignedOut(): boolean {
    if (!this.mark) return false;
    if (this.mtime() !== this.mark.mtime) {
      this.mark = null;
      return false;
    }
    return true;
  }
}
