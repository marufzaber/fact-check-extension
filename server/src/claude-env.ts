import type { ServerConfig } from "./config.ts";

const PROXY_VARS = ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "ALL_PROXY", "all_proxy"];

/**
 * The only variables Claude Code inherits from the server. An allowlist, so a
 * secret added to the app later (the access key, anything else) never reaches it.
 */
export const INHERITED_VARS = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "LC_ALL", "LC_CTYPE", "TZ", "TMPDIR", "TERM"];

/**
 * Environment for every Claude Code process: a few basics, plus CLAUDE_CONFIG_DIR
 * (Owner's sign-in). With `proxyUrl`, every connection goes through the egress
 * proxy, with no bypass list.
 */
export function claudeEnv(
  config: Pick<ServerConfig, "claudeConfigDir">,
  base: Record<string, string | undefined> = process.env,
  proxyUrl?: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of INHERITED_VARS) {
    const v = base[k];
    if (v !== undefined) env[k] = v;
  }
  env.CLAUDE_CONFIG_DIR = config.claudeConfigDir;
  if (proxyUrl) for (const k of PROXY_VARS) env[k] = proxyUrl;
  return env;
}
