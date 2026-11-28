import { createApp, MAX_BODY_BYTES } from "./app.ts";
import { loadConfig } from "./config.ts";

/** Starts the HTTP server. `PORT=0` picks a free port (tests use this). */
export function start(env: Record<string, string | undefined> = process.env) {
  const config = loadConfig(env);
  const app = createApp(config);
  const server = Bun.serve({
    port: config.port,
    // Isomux passes the bind host; without it, stay on localhost behind the proxy.
    hostname: env.ISOMUX_APP_HOST || "127.0.0.1",
    maxRequestBodySize: MAX_BODY_BYTES,
    fetch: (req, srv) => app(req, srv.requestIP(req)?.address),
  });
  console.log(`fact-check server listening on port ${server.port}`);
  return server;
}

if (import.meta.main) start();
