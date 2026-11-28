// Downloading a right-clicked image and turning it into the API's image field
// (SPEC #6). Only the menu click's srcUrl, only http(s), GET without cookies,
// 5 MB enforced while streaming, and only PNG, JPEG, WebP or GIF. The media type comes from the file's own bytes, not the server's
// Content-Type header, which is often missing or wrong.

import { MAX_IMAGE_BYTES } from "./limits.js";

// 15 s to get an answer, then 15 s of silence while the body downloads: a slow
// but steady connection can fetch the full 5 MB, and a stalled one fails within
// 15 s. A 60 s total backstop stops a host that drips bytes forever (5 MB in
// 60 s needs ~0.7 Mbit/s). Cancel on the card ends it at once (opts.signal).
export const IMAGE_TIMEOUT_MS = 15_000;
export const IMAGE_TOTAL_MS = 60_000;

export class ImageError extends Error {
  // reason: "too_large" | "unsupported" | "unreachable" | "cancelled"
  constructor(reason) {
    super(reason);
    this.name = "ImageError";
    this.reason = reason;
  }
}

function isHttp(href) {
  try {
    const p = new URL(href).protocol;
    return p === "https:" || p === "http:";
  } catch {
    return false;
  }
}

/** @param {Uint8Array} b */
export function sniffMediaType(b) {
  const at = (i, ...xs) => xs.every((x, j) => b[i + j] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

/** @param {Uint8Array} bytes */
export function toBase64(bytes) {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/**
 * Reads a response body, stopping as soon as it passes the limit. Calls onBytes
 * each time data arrives, and gives up (unreachable) if signal aborts.
 */
async function readCapped(res, limit, signal, onBytes) {
  const declared = Number(res.headers.get("Content-Length"));
  if (declared > limit) throw new ImageError("too_large");
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const stop = () => reader.cancel().catch(() => {});
  signal.addEventListener("abort", stop);
  const parts = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new ImageError("unreachable"); // stalled: never a cut-off image
      if (done) break;
      onBytes();
      size += value.length;
      if (size > limit) {
        stop();
        throw new ImageError("too_large");
      }
      parts.push(value);
    }
  } finally {
    signal.removeEventListener("abort", stop);
  }
  const out = new Uint8Array(size);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/**
 * Downloads the image at srcUrl. Throws ImageError("too_large" | "unsupported" |
 * "unreachable") when it can't be sent; every reason shows the same SPEC message.
 * @returns {Promise<{mediaType: string, dataBase64: string}>}
 */
export async function downloadImage(srcUrl, opts = {}) {
  if (opts.signal?.aborted) throw new ImageError("cancelled");
  const doFetch = opts.fetch ?? globalThis.fetch;
  const limit = opts.maxBytes ?? MAX_IMAGE_BYTES;
  const ctrl = new AbortController();
  const stallMs = opts.timeoutMs ?? IMAGE_TIMEOUT_MS;
  let timer;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ctrl.abort(), stallMs);
  };
  arm();
  const total = setTimeout(() => ctrl.abort(), opts.totalMs ?? IMAGE_TOTAL_MS);
  const cancel = () => ctrl.abort();
  opts.signal?.addEventListener("abort", cancel);
  const cancelled = () => opts.signal?.aborted === true;
  try {
    let url;
    try {
      url = new URL(srcUrl);
    } catch {
      throw new ImageError("unreachable");
    }
    if (!isHttp(url.href)) throw new ImageError("unreachable");
    let res;
    try {
      res = await doFetch(url.href, {
        method: "GET",
        credentials: "omit", // never send the site's cookies
        redirect: "follow",
        cache: "force-cache",
        signal: ctrl.signal,
      });
    } catch {
      throw new ImageError(cancelled() ? "cancelled" : "unreachable");
    }
    if (!res.ok || (res.url && !isHttp(res.url))) throw new ImageError("unreachable");
    let bytes;
    try {
      bytes = await readCapped(res, limit, ctrl.signal, arm);
    } catch (e) {
      if (cancelled()) throw new ImageError("cancelled");
      throw e instanceof ImageError ? e : new ImageError("unreachable");
    }
    const mediaType = sniffMediaType(bytes);
    if (!mediaType) throw new ImageError("unsupported");
    return { mediaType, dataBase64: toBase64(bytes) };
  } finally {
    clearTimeout(timer);
    clearTimeout(total);
    opts.signal?.removeEventListener("abort", cancel);
  }
}
