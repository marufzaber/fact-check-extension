import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { loadOrCreateKeyFile } from "./access-key.ts";
import { type ClaudeVariant, EFFORTS, type Effort } from "./claude-args.ts";
import { PROMPT_TWEAKS, type PromptTweak } from "./prompt.ts";
import { join } from "node:path";

export interface ServerConfig {
  port: number;
  /** The private access key: FC_ACCESS_KEY, or the key file the server made. Never log it. */
  accessKey: string;
  /** Where the key came from, for the start-up log (never the key itself). */
  accessKeySource: string;
  /** Path of the `claude` executable. Tests point this at tests/fake-claude/claude. */
  claudePath: string;
  /** CLAUDE_CONFIG_DIR for Claude Code runs (holds Owner's sign-in). See docs/SPIKE-T0.1.md. */
  claudeConfigDir: string;
  /** Whole-check budget, retry included (#23). FC_CHECK_TIMEOUT_MS, for tests. */
  checkTimeoutMs: number;
  /** This box's own host names: Claude Code may not connect to their addresses. */
  selfHosts: string[];
  /** Speed-benchmark knobs (FC_BENCH_*). Unset = today's behaviour; the deployed app sets none. */
  variant: ClaudeVariant & { promptTweaks: PromptTweak[] };
}

export const BENCH_MODELS = ["sonnet", "haiku"];

export const MIN_ACCESS_KEY_LENGTH = 32;

/** Reads configuration from environment variables (Isomux app secrets arrive this way). */
export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const port = Number(env.PORT ?? "8787");
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer from 0 to 65535`);
  }
  let accessKey = env.FC_ACCESS_KEY ?? "";
  let accessKeySource = "FC_ACCESS_KEY";
  const keyFile = env.FC_ACCESS_KEY_FILE || (env.ISOMUX_APP_DATA_DIR ? join(env.ISOMUX_APP_DATA_DIR, "access-key") : "");
  if (!accessKey && keyFile) {
    const { key, created } = loadOrCreateKeyFile(keyFile);
    accessKey = key;
    accessKeySource = `${created ? "new key file" : "key file"} ${keyFile}`;
  }
  if (accessKey.length < MIN_ACCESS_KEY_LENGTH) {
    // Never echo the value.
    throw new Error(
      `FC_ACCESS_KEY (or the key file) must hold a key of at least ${MIN_ACCESS_KEY_LENGTH} characters; set FC_ACCESS_KEY, FC_ACCESS_KEY_FILE or ISOMUX_APP_DATA_DIR`,
    );
  }
  return {
    port,
    accessKey,
    accessKeySource,
    claudePath: env.CLAUDE_PATH || "claude",
    claudeConfigDir: env.FC_CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), ".claude"),
    checkTimeoutMs: positiveInt(env.FC_CHECK_TIMEOUT_MS, 120_000, "FC_CHECK_TIMEOUT_MS"),
    selfHosts: env.FC_SELF_HOSTS !== undefined ? list(env.FC_SELF_HOSTS) : defaultSelfHosts(env),
    variant: benchVariant(env),
  };
}

const list = (s: string) =>
  s
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);

/**
 * This box's own names, blocked for Claude Code on top of every interface address and
 * IPv6 /64 (main.ts). An Isomux app's address is `https://<app>.<office host>`, so it
 * gives both the app's name and the office's. FC_OFFICE_HOST overrides the office host.
 */
export function defaultSelfHosts(env: Record<string, string | undefined>): string[] {
  const hosts: string[] = [];
  let appHost = "";
  try {
    appHost = env.ISOMUX_APP_URL ? new URL(env.ISOMUX_APP_URL).hostname.toLowerCase() : "";
  } catch {
    // not a URL: nothing to learn from it
  }
  if (appHost) hosts.push(appHost);
  const office = env.FC_OFFICE_HOST?.trim().toLowerCase() || officeHostOf(appHost);
  if (office) hosts.push(office);
  return [...new Set(hosts)];
}

/** "fact-check.office.isomux.app" → "office.isomux.app"; anything shorter than 3 labels → "". */
export function officeHostOf(appHost: string): string {
  const labels = appHost.split(".").filter(Boolean);
  return labels.length >= 3 ? labels.slice(1).join(".") : "";
}

function benchVariant(env: Record<string, string | undefined>): ServerConfig["variant"] {
  const oneOf = <T extends string>(name: string, allowed: readonly T[]): T | undefined => {
    const v = env[name];
    if (v === undefined || v === "") return undefined;
    if (!allowed.includes(v as T)) throw new Error(`${name} must be one of: ${allowed.join(", ")}`);
    return v as T;
  };
  const tweaks = (env.FC_BENCH_PROMPT ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  for (const t of tweaks) {
    if (!PROMPT_TWEAKS.includes(t as PromptTweak)) throw new Error(`FC_BENCH_PROMPT items must be: ${PROMPT_TWEAKS.join(", ")}`);
  }
  const sp = oneOf("FC_BENCH_SYSTEM_PROMPT", ["append", "replace"] as const);
  const effort: Effort | undefined = oneOf("FC_BENCH_EFFORT", EFFORTS);
  return {
    model: oneOf("FC_BENCH_MODEL", BENCH_MODELS) ?? "sonnet",
    ...(effort ? { effort } : {}),
    replaceSystemPrompt: sp === "replace",
    promptTweaks: tweaks as PromptTweak[],
  };
}

/** The start-up log's one-line description of the variant (no secrets in it). */
export function describeVariant(v: ServerConfig["variant"]): string {
  return `model=${v.model} effort=${v.effort ?? "default"} system_prompt=${v.replaceSystemPrompt ? "replace" : "append"} prompt=${v.promptTweaks.join(",") || "base"}`;
}

function positiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
  return n;
}

/**
 * A start-up hint when Claude Code has no sign-in where the server looks. On Hosted
 * Isomux, the Office-wide Claude sign-in (Integrations → Model providers) lives in
 * ~/.claude; a Personal sign-in lives in a per-member home the server doesn't use, on
 * purpose (it would share a live token with that member's agents). Null when signed in.
 */
export function signInHint(claudeConfigDir: string, exists: (p: string) => boolean = existsSync): string | null {
  if (exists(join(claudeConfigDir, ".credentials.json"))) return null;
  return (
    `no Claude sign-in in ${claudeConfigDir}: /health will say signed_out. Sign in on the Office-wide card of ` +
    "Isomux Integrations → Model providers (it uses ~/.claude), or set FC_CLAUDE_CONFIG_DIR to the folder that has the sign-in"
  );
}

