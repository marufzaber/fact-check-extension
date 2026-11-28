// "Test connection" (SPEC #24): GET /health with the access key.

import { MESSAGES } from "./messages.js";

// SPEC #29: "unreachable" within 10 seconds, so give up a little before that.
export const HEALTH_TIMEOUT_MS = 8_000;

/**
 * @param {{serverUrl: string, accessKey: string}} settings
 * @param {{fetch?: typeof fetch, timeoutMs?: number}} [opts]
 * @returns {Promise<{ok: boolean, message: string}>}
 */
export async function testConnection(settings, opts = {}) {
  const doFetch = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? HEALTH_TIMEOUT_MS;
  const unreachable = { ok: false, message: MESSAGES.unreachable };
  const ctrl = new AbortController();
  let timer;
  // The time limit covers the whole exchange, body included, so a server that
  // sends headers and then stalls still ends in "unreachable" (#29).
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve(unreachable);
      ctrl.abort();
    }, timeoutMs);
  });
  const exchange = (async () => {
    let res;
    try {
      res = await doFetch(settings.serverUrl + "/health", {
        method: "GET",
        headers: { Authorization: "Bearer " + settings.accessKey },
        credentials: "omit", // like every other request: only the key, never cookies
        signal: ctrl.signal,
        cache: "no-store",
      });
    } catch {
      return unreachable;
    }
    return interpretHealth(res.status, await safeJson(res));
  })();
  try {
    return await Promise.race([exchange, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

// A proxy in front of a stopped or crashed server answers 502/503/504 (#29).
const GATEWAY_DOWN = new Set([502, 503, 504]);

export function interpretHealth(status, body) {
  if (status === 401) return { ok: false, message: MESSAGES.wrongKey };
  if (status === 429) return { ok: false, message: MESSAGES.rateLimited };
  if (GATEWAY_DOWN.has(status)) return { ok: false, message: MESSAGES.unreachable };
  if (status !== 200 || !body || body.ok !== true) {
    return { ok: false, message: MESSAGES.somethingWrong };
  }
  if (body.claude === "ready") return { ok: true, message: MESSAGES.connected };
  if (body.claude === "signed_out") return { ok: false, message: MESSAGES.signedOut };
  return { ok: false, message: MESSAGES.somethingWrong };
}

async function safeJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}
