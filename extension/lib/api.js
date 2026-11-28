// Client for docs/API.md. Every request carries the access key; nothing else
// (no cookies). fetch is injected so this can be tested without a server.

import { readSse } from "./sse.js";

// SPEC #29: "Can't reach your fact-check server" within 10 seconds.
export const CONNECT_TIMEOUT_MS = 8_000;

const authHeaders = (settings, extra = {}) => ({ Authorization: "Bearer " + settings.accessKey, ...extra });

/** A failure as {code, message?, resetsAt?, status?}. */
function failure(code, extra = {}) {
  return { ok: false, error: { code, ...extra } };
}

async function errorFrom(res) {
  let body = null;
  try {
    body = await res.json();
  } catch {}
  const e = body?.error;
  if (e && typeof e.code === "string") {
    return failure(e.code, { status: res.status, message: e.message, resetsAt: e.resetsAt });
  }
  if ([502, 503, 504].includes(res.status)) return failure("unreachable", { status: res.status });
  return failure("internal", { status: res.status });
}

/**
 * Runs fetch with a time limit on the response headers. The outer signal stays
 * attached for the whole body, so aborting it later still closes a stream.
 */
async function fetchWithin(doFetch, url, init, timeoutMs, outerSignal) {
  const ctrl = new AbortController();
  if (outerSignal?.aborted) throw new DOMException("Aborted", "AbortError");
  const signal = outerSignal ? AbortSignal.any([outerSignal, ctrl.signal]) : ctrl.signal;
  let timer;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
      ctrl.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([doFetch(url, { ...init, signal }), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * POST /checks.
 * @returns {Promise<{ok: true, checkId: string} | {ok: false, error: object}>}
 */
export async function startCheck(settings, body, opts = {}) {
  const doFetch = opts.fetch ?? globalThis.fetch;
  let res;
  try {
    res = await fetchWithin(
      doFetch,
      settings.serverUrl + "/checks",
      {
        method: "POST",
        headers: authHeaders(settings, { "Content-Type": "application/json" }),
        body: JSON.stringify(body),
        credentials: "omit",
        cache: "no-store",
      },
      opts.timeoutMs ?? CONNECT_TIMEOUT_MS,
      opts.signal,
    );
  } catch {
    return opts.signal?.aborted ? failure("cancelled") : failure("unreachable");
  }
  if (!res) return failure("unreachable");
  if (res.status !== 202) return errorFrom(res);
  try {
    const { checkId } = await res.json();
    if (typeof checkId === "string" && checkId) return { ok: true, checkId };
  } catch {}
  return failure("internal");
}

/**
 * GET /checks/:id/events. Calls onProgress for each progress event and resolves
 * with the one result or error that ends the stream. Aborting `signal` closes
 * the stream, which also makes the server cancel the check (API.md).
 * @returns {Promise<{ok: true, result: object} | {ok: false, error: object}>}
 */
export async function streamCheck(settings, checkId, opts = {}) {
  const doFetch = opts.fetch ?? globalThis.fetch;
  const onProgress = opts.onProgress ?? (() => {});
  let res;
  try {
    res = await fetchWithin(
      doFetch,
      `${settings.serverUrl}/checks/${encodeURIComponent(checkId)}/events`,
      { headers: authHeaders(settings, { Accept: "text/event-stream" }), credentials: "omit", cache: "no-store" },
      opts.timeoutMs ?? CONNECT_TIMEOUT_MS,
      opts.signal,
    );
  } catch {
    return opts.signal?.aborted ? failure("cancelled") : failure("unreachable");
  }
  if (!res) return failure("unreachable");
  if (res.status !== 200 || !res.body) return errorFrom(res);

  let end = null;
  try {
    await readSse(res.body, opts.signal, ({ event, data }) => {
      if (event === "progress" && data && typeof data.step === "string") onProgress(data);
      else if (event === "result") end = { ok: true, result: data };
      else if (event === "error") end = failure(typeof data?.code === "string" ? data.code : "internal", data ?? {});
      return end === null;
    });
  } catch {
    if (opts.signal?.aborted) return failure("cancelled");
    return end ?? failure("unreachable");
  }
  if (opts.signal?.aborted && !end) return failure("cancelled");
  return end ?? failure("internal"); // the stream closed without a result or error
}

/** POST /checks/:id/cancel. Best effort: the result doesn't matter. */
export async function cancelCheck(settings, checkId, opts = {}) {
  const doFetch = opts.fetch ?? globalThis.fetch;
  try {
    await fetchWithin(
      doFetch,
      `${settings.serverUrl}/checks/${encodeURIComponent(checkId)}/cancel`,
      { method: "POST", headers: authHeaders(settings), credentials: "omit", cache: "no-store" },
      opts.timeoutMs ?? CONNECT_TIMEOUT_MS,
    );
  } catch {}
}
