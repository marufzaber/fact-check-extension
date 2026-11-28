import type { ServerConfig } from "./config.ts";

const PROXY_VARS = ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "ALL_PROXY", "all_proxy"];
const DROPPED = new Set(["FC_ACCESS_KEY", "NO_PROXY", "no_proxy", ...PROXY_VARS]);

/**
 * Environment for every Claude Code process: the server's own environment plus
 * CLAUDE_CONFIG_DIR (Owner's sign-in), minus our access key, which Claude never needs.
 * With `proxyUrl`, every connection goes through the egress proxy, with no bypass list.
 */
export function claudeEnv(
  config: Pick<ServerConfig, "claudeConfigDir">,
  base: Record<string, string | undefined> = process.env,
  proxyUrl?: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined && !DROPPED.has(k)) env[k] = v;
  }
  env.CLAUDE_CONFIG_DIR = config.claudeConfigDir;
  if (proxyUrl) for (const k of PROXY_VARS) env[k] = proxyUrl;
  return env;
}
