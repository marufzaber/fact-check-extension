import { hasValidKey, RateLimiter } from "./auth.ts";
import { clientIp } from "./client-ip.ts";
import type { ServerConfig } from "./config.ts";
import { errorResponse } from "./errors.ts";
import { cachedStatus, claudeAuthStatus, type ClaudeStatus } from "./health.ts";
import { validateCheck, type CheckInput } from "./validate.ts";

/** What the routes need from the check runner (checks.ts). */
export interface Checks {
  start: (input: CheckInput) => Promise<Response>;
  cancel: (id: string) => boolean;
  subscribe: (id: string) => ReadableStream<Uint8Array> | null;
}

export interface AppDeps {
  limiter?: RateLimiter;
  claudeStatus?: () => Promise<ClaudeStatus>;
  checks?: Checks;
}

export type Handler = (req: Request, peer?: string | null) => Promise<Response>;

/** Largest body we accept: a 5 MB image as base64 plus the JSON around it. */
export const MAX_BODY_BYTES = 8 * 1024 * 1024;

const noChecks: Checks = {
  start: async () => errorResponse(503, "internal", "Checks aren't available on this server."),
  cancel: () => false,
  subscribe: () => null,
};

const CHECK_ROUTE = /^\/checks\/(c_[A-Za-z0-9_-]{1,64})\/(events|cancel)$/;

/**
 * The request handler, free of `Bun.serve` so tests can call it directly.
 * Order matters: a blocked address is refused before the key is even looked at,
 * and a wrong key is refused before any route runs, so it can never start Claude Code (#25, #41).
 */
export function createApp(config: Pick<ServerConfig, "accessKey" | "claudePath" | "claudeConfigDir">, deps: AppDeps = {}): Handler {
  const limiter = deps.limiter ?? new RateLimiter();
  const claudeStatus = deps.claudeStatus ?? cachedStatus(() => claudeAuthStatus(config));
  const checks = deps.checks ?? noChecks;

  return async (req, peer) => {
    const ip = clientIp(req, peer);
    if (limiter.isBlocked(ip)) {
      return errorResponse(429, "rate_limited", "Too many wrong access keys from this address. Try again in 10 minutes.");
    }
    if (!hasValidKey(req, config.accessKey)) {
      limiter.recordFailure(ip);
      return errorResponse(401, "unauthorized", "Wrong or missing access key.");
    }

    const { pathname } = new URL(req.url);
    if (pathname === "/health" && req.method === "GET") {
      return Response.json({ ok: true, claude: await claudeStatus() });
    }
    if (pathname === "/checks" && req.method === "POST") {
      const body = await readJson(req);
      if (body === undefined) return errorResponse(400, "invalid_input", "The request body must be JSON.");
      const v = validateCheck(body);
      if (!v.ok) return errorResponse(400, v.code, v.message);
      return checks.start(v.input);
    }
    const m = pathname.match(CHECK_ROUTE);
    if (m?.[1] && m[2] === "events" && req.method === "GET") {
      const stream = checks.subscribe(m[1]);
      if (!stream) return errorResponse(404, "not_found", "No such check (it may have ended more than 10 minutes ago).");
      return new Response(stream, {
        headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
      });
    }
    if (m?.[1] && m[2] === "cancel" && req.method === "POST") {
      if (!checks.cancel(m[1])) return errorResponse(404, "not_found", "No such check.");
      return new Response(null, { status: 204 });
    }
    return errorResponse(404, "not_found", "Not found");
  };
}

async function readJson(req: Request): Promise<unknown> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) return undefined;
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}
