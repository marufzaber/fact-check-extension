import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";
import { createApp, MAX_BODY_BYTES } from "./app.ts";
import { CheckRunner } from "./checks.ts";
import { describeVariant, loadConfig, signInHint } from "./config.ts";
import { EgressProxy } from "./egress-proxy.ts";
import { join } from "node:path";
import { cachedStatus, claudeAuthStatus, SignInWatch, type ClaudeStatus } from "./health.ts";

/**
 * Everything that is this box: every interface address, the whole /64 of each
 * global IPv6 address (the provider routes the full prefix here), and what our
 * own host names resolve to.
 */
export async function selfBlockList(
  hosts: string[],
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
): Promise<string[]> {
  const out = new Set<string>(await addressesOf(hosts));
  for (const list of Object.values(interfaces)) {
    for (const a of list ?? []) {
      out.add(a.address.split("%")[0] as string);
      if (a.family === "IPv6" && !a.internal && !/^fe80:/i.test(a.address)) out.add(`${prefix64(a.address)}/64`);
    }
  }
  for (const a of [...out]) if (a.includes(":") && !a.includes("/") && !/^fe80:/i.test(a) && a !== "::1") out.add(`${prefix64(a)}/64`);
  return [...out];
}

/** The first 64 bits of an IPv6 address, as an address ("2a02:c207:2374:1720::"). */
export function prefix64(ip: string): string {
  const [head = "", tail] = ip.split("%")[0]!.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined && tail !== "" ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  return `${groups.slice(0, 4).map((g) => g || "0").join(":")}::`;
}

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
export interface StartOptions {
  /** Extra environment for Claude Code processes. Tests only (fake-Claude fixtures); never set from env vars. */
  claudeExtraEnv?: Record<string, string>;
}

export async function start(env: Record<string, string | undefined> = process.env, opts: StartOptions = {}) {
  const config = loadConfig(env);
  const proxy = new EgressProxy({
    extraBlocked: await selfBlockList(config.selfHosts),
    onConnect: (host, allowed, reason) => {
      if (!allowed) console.log(`egress refused host=${host} reason=${JSON.stringify(reason)}`);
    },
    onTimeout: (host, kind) => console.log(`egress timeout host=${host} kind=${kind}`),
  });
  await proxy.listen();
  const authStatus = cachedStatus(() => claudeAuthStatus(config, opts.claudeExtraEnv));
  const signIn = new SignInWatch(join(config.claudeConfigDir, ".credentials.json"));
  const claudeStatus = async (): Promise<ClaudeStatus> => (signIn.stillSignedOut() ? "signed_out" : authStatus());
  const runner = new CheckRunner({
    onSignedOut: () => {
      signIn.signedOut();
      authStatus.invalidate();
    },
    onSignedIn: () => signIn.working(),
    claudePath: config.claudePath,
    claudeConfigDir: config.claudeConfigDir,
    proxyUrl: proxy.url,
    timeoutMs: config.checkTimeoutMs,
    extraEnv: opts.claudeExtraEnv,
    variant: config.variant,
    warmIdleMs: config.warmIdleMs,
    credentialsFile: join(config.claudeConfigDir, ".credentials.json"),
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
  console.log(`claude variant ${describeVariant(config.variant)}`);
  console.log(`fact-check server listening on port ${server.port} (access key from ${config.accessKeySource})`);
  console.log(`egress self-block: hosts=${config.selfHosts.join(",") || "(none)"} plus every interface address and IPv6 /64`);
  const hint = signInHint(config.claudeConfigDir);
  if (hint) console.log(`warning: ${hint}`);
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
  start()
    .then((app) => {
      // A restart or redeploy stops every Claude Code process this server started, the waiting warm one
      // included, instead of leaving them to the init process.
      let stopping = false;
      const stop = (signal: string) => {
        if (stopping) return;
        stopping = true;
        console.log(`stopping on ${signal}`);
        void app.stop().finally(() => process.exit(0));
      };
      process.on("SIGTERM", () => stop("SIGTERM"));
      process.on("SIGINT", () => stop("SIGINT"));
    })
    .catch((e: Error) => {
      console.error(e.message);
      process.exit(1);
    });
}
