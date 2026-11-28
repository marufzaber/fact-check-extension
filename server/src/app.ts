import { hasValidKey, RateLimiter } from "./auth.ts";
import { clientIp } from "./client-ip.ts";
import type { ServerConfig } from "./config.ts";
import { errorResponse } from "./errors.ts";
import { cachedStatus, claudeAuthStatus, type ClaudeStatus } from "./health.ts";
import { validateCheck, type CheckInput } from "./validate.ts";

/** Starts a check and returns its id. The check runner (T1.2) provides this. */
export type StartCheck = (input: CheckInput) => Promise<Response>;

export interface AppDeps {
  limiter?: RateLimiter;
  claudeStatus?: () => Promise<ClaudeStatus>;
  startCheck?: StartCheck;
}

export type Handler = (req: Request, peer?: string | null) => Promise<Response>;

/** Largest body we accept: a 5 MB image as base64 plus the JSON around it. */
export const MAX_BODY_BYTES = 8 * 1024 * 1024;

const notYet: StartCheck = async () => errorResponse(503, "internal", "Checks aren't available yet.");

/**
 * The request handler, free of `Bun.serve` so tests can call it directly.
 * Order matters: a blocked address is refused before the key is even looked at,
 * and a wrong key is refused before any route runs, so it can never start Claude Code (#25, #41).
 */
export function createApp(config: Pick<ServerConfig, "accessKey" | "claudePath" | "claudeConfigDir">, deps: AppDeps = {}): Handler {
  const limiter = deps.limiter ?? new RateLimiter();
  const claudeStatus = deps.claudeStatus ?? cachedStatus(() => claudeAuthStatus(config));
  const startCheck = deps.startCheck ?? notYet;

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
      return startCheck(v.input);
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
