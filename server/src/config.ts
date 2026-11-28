import { homedir } from "node:os";
import { join } from "node:path";

export interface ServerConfig {
  port: number;
  /** The private access key. Arrives as the Isomux app secret FC_ACCESS_KEY. Never log it. */
  accessKey: string;
  /** Path of the `claude` executable. Tests point this at tests/fake-claude/claude. */
  claudePath: string;
  /** CLAUDE_CONFIG_DIR for Claude Code runs (holds Owner's sign-in). See docs/SPIKE-T0.1.md. */
  claudeConfigDir: string;
  /** Whole-check budget, retry included (#23). FC_CHECK_TIMEOUT_MS, for tests. */
  checkTimeoutMs: number;
  /** This box's own host names: Claude Code may not connect to their addresses. */
  selfHosts: string[];
}

export const MIN_ACCESS_KEY_LENGTH = 32;

/** Reads configuration from environment variables (Isomux app secrets arrive this way). */
export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const port = Number(env.PORT ?? "8787");
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer from 0 to 65535`);
  }
  const accessKey = env.FC_ACCESS_KEY ?? "";
  if (accessKey.length < MIN_ACCESS_KEY_LENGTH) {
    // Never echo the value.
    throw new Error(`FC_ACCESS_KEY must be set and at least ${MIN_ACCESS_KEY_LENGTH} characters long`);
  }
  return {
    port,
    accessKey,
    claudePath: env.CLAUDE_PATH || "claude",
    claudeConfigDir: env.FC_CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), ".claude"),
    checkTimeoutMs: positiveInt(env.FC_CHECK_TIMEOUT_MS, 120_000, "FC_CHECK_TIMEOUT_MS"),
    selfHosts: (env.FC_SELF_HOSTS ?? "ai-bangla-techno-song.isomux.app")
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean),
  };
}

function positiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
  return n;
}
