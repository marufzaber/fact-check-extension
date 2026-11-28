import { lookup } from "node:dns/promises";
import { createApp, MAX_BODY_BYTES } from "./app.ts";
import { CheckRunner } from "./checks.ts";
import { loadConfig } from "./config.ts";
import { EgressProxy } from "./egress-proxy.ts";
import { cachedStatus, claudeAuthStatus } from "./health.ts";

async function addressesOf(hosts: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const h of hosts) {
    try {
      out.push(...(await lookup(h, { all: true })).map((a) => a.address));
    } catch {
      // a name that doesn't resolve has nothing to block
    }
  }
  return out;
}

/** Starts the egress proxy and the HTTP server. `PORT=0` picks a free port (tests use this). */
export async function start(env: Record<string, string | undefined> = process.env) {
  const config = loadConfig(env);
  const proxy = new EgressProxy({
    extraBlocked: await addressesOf(config.selfHosts),
    onConnect: (host, allowed, reason) => {
      if (!allowed) console.log(`egress refused host=${host} reason=${JSON.stringify(reason)}`);
    },
  });
  await proxy.listen();
  const claudeStatus = cachedStatus(() => claudeAuthStatus(config));
  const runner = new CheckRunner({
    onSignedOut: () => claudeStatus.invalidate(),
    claudePath: config.claudePath,
    claudeConfigDir: config.claudeConfigDir,
    proxyUrl: proxy.url,
    timeoutMs: config.checkTimeoutMs,
  });
  const app = createApp(config, { checks: runner, claudeStatus });
  const server = Bun.serve({
    port: config.port,
    // Isomux passes the bind host; without it, stay on localhost behind the proxy.
    hostname: env.ISOMUX_APP_HOST || "127.0.0.1",
    maxRequestBodySize: MAX_BODY_BYTES,
    // Longer than the 15 s heartbeat, so an event stream isn't cut while a check runs.
    idleTimeout: 60,
    fetch: (req, srv) => app(req, srv.requestIP(req)?.address),
  });
  console.log(`fact-check server listening on port ${server.port}`);
  return {
    server,
    runner,
    proxy,
    async stop() {
      await runner.shutdown();
      await server.stop(true);
      await proxy.close();
    },
  };
}

if (import.meta.main) {
  start().catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
}
