import type { ServerConfig } from "./config.ts";

/**
 * Environment for every Claude Code process: the server's own environment plus
 * CLAUDE_CONFIG_DIR (Owner's sign-in), minus our access key, which Claude never needs.
 */
export function claudeEnv(config: Pick<ServerConfig, "claudeConfigDir">, base = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined && k !== "FC_ACCESS_KEY") env[k] = v;
  }
  env.CLAUDE_CONFIG_DIR = config.claudeConfigDir;
  return env;
}
