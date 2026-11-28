import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";

/** Starts the HTTP server. `PORT=0` picks a free port (tests use this). */
export function start(env: Record<string, string | undefined> = process.env) {
  const config = loadConfig(env);
  const server = Bun.serve({ port: config.port, fetch: createApp(config) });
  console.log(`fact-check server listening on port ${server.port}`);
  return server;
}

if (import.meta.main) start();
