import type { AppConfig } from "./app.ts";

export interface ServerConfig extends AppConfig {
  port: number;
}

/** Reads configuration from environment variables (Isomux app secrets arrive this way). */
export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const port = Number(env.PORT ?? "8787");
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer from 0 to 65535`);
  }
  return {
    port,
    claudePath: env.CLAUDE_PATH || "claude",
  };
}
