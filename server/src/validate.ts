// Input checks for POST /checks (docs/API.md; #4, #5, #6). The extension checks
// the same limits first; the server checks again because it can't trust clients.
import type { ErrorCode } from "./errors.ts";

export const MIN_CHARS = 15;
export const MAX_CHARS = 5000;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
export const MAX_URL = 2048;
export const MAX_TITLE = 300;

export interface PageContext {
  pageUrl: string;
  pageTitle: string;
  checkedAt: string;
}

export type CheckInput =
  | ({ kind: "text"; text: string } & PageContext)
  | ({ kind: "image"; image: { mediaType: ImageType; bytes: Uint8Array } } & PageContext);

export type Validation = { ok: true; input: CheckInput } | { ok: false; code: ErrorCode; message: string };

/** Characters as people count them: Unicode code points (SPEC #4/#5 clarification). */
export function charCount(s: string): number {
  return [...s].length;
}

const fail = (code: ErrorCode, message: string): Validation => ({ ok: false, code, message });
const invalid = (message: string) => fail("invalid_input", message);

// ISO 8601 date-time with seconds and an offset or Z, e.g. 2026-11-28T14:03:00+06:00.
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function validateCheck(body: unknown): Validation {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return invalid("The request body must be a JSON object.");
  }
  const b = body as Record<string, unknown>;

  // Page fields never make a valid selection fail: they are cleaned and cut, not refused (API.md, QA Q14).
  if (!(b.pageUrl === undefined || b.pageUrl === null || typeof b.pageUrl === "string")) {
    return invalid("pageUrl must be a string.");
  }
  if (!(b.pageTitle === undefined || b.pageTitle === null || typeof b.pageTitle === "string")) {
    return invalid("pageTitle must be a string.");
  }
  if (typeof b.checkedAt !== "string" || !ISO_DATETIME.test(b.checkedAt) || Number.isNaN(Date.parse(b.checkedAt))) {
    return invalid("checkedAt must be an ISO 8601 date and time with a time zone.");
  }
  const ctx: PageContext = {
    pageUrl: cleanPageUrl(b.pageUrl ?? ""),
    pageTitle: cleanPageTitle(b.pageTitle ?? ""),
    checkedAt: b.checkedAt,
  };

  if (b.kind === "text") {
    if (typeof b.text !== "string") return invalid("text must be a string.");
    const text = b.text.trim();
    const n = charCount(text);
    if (n < MIN_CHARS) return fail("text_too_short", "Select a full sentence or claim to check");
    if (n > MAX_CHARS) {
      return fail(
        "text_too_long",
        `Selection too long (${n.toLocaleString("en-US")} / ${MAX_CHARS.toLocaleString("en-US")} characters) — select a smaller part`,
      );
    }
    return { ok: true, input: { kind: "text", text, ...ctx } };
  }

  if (b.kind === "image") {
    const img = b.image;
    if (typeof img !== "object" || img === null) return invalid("image must be an object.");
    const { mediaType, dataBase64 } = img as Record<string, unknown>;
    if (typeof mediaType !== "string" || !(IMAGE_TYPES as readonly string[]).includes(mediaType)) {
      return fail("image_unsupported", "Can't read this image — try a screenshot");
    }
    if (typeof dataBase64 !== "string" || dataBase64.length === 0 || dataBase64.length % 4 !== 0 || !BASE64.test(dataBase64)) {
      return invalid("image.dataBase64 must be base64.");
    }
    // Check the size before decoding, so a huge upload isn't decoded at all.
    const padding = dataBase64.endsWith("==") ? 2 : dataBase64.endsWith("=") ? 1 : 0;
    const size = (dataBase64.length / 4) * 3 - padding;
    if (size > MAX_IMAGE_BYTES) return fail("image_too_large", "Can't read this image — try a screenshot");
    const bytes = new Uint8Array(Buffer.from(dataBase64, "base64"));
    if (!matchesMagic(mediaType as ImageType, bytes)) {
      return fail("image_unsupported", "Can't read this image — try a screenshot");
    }
    return { ok: true, input: { kind: "image", image: { mediaType: mediaType as ImageType, bytes }, ...ctx } };
  }

  return invalid('kind must be "text" or "image".');
}

const EMAIL = /[A-Za-z0-9._%+-]+(@|%40)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Replaces email addresses (also percent-encoded ones) with [email]. */
export function redactEmails(s: string): string {
  return s.replace(EMAIL, "[email]");
}

/**
 * The page address as context for Claude (API.md): http(s) → scheme, host and path only
 * (no query, fragment or user name and password, which often carry tokens); a file: page
 * → its file name only; any other scheme → the scheme alone. "" when unusable.
 */
export function cleanPageUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return "";
  }
  if (u.protocol === "file:") {
    // A local file: its name only. Folders can hold the computer's user name.
    const name = u.pathname.split("/").filter(Boolean).pop();
    return redactEmails(name ? `file:///…/${name}` : "file:///").slice(0, MAX_URL);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    // Any other kind of address (data:, blob:, about:, chrome-extension:…): its scheme only.
    // The rest can hold page content, ids or names.
    return u.protocol;
  }
  return redactEmails(`${u.protocol}//${u.host}${u.pathname}`).slice(0, MAX_URL);
}

export function cleanPageTitle(raw: string): string {
  return redactEmails(raw.replace(/\s+/g, " ").trim()).slice(0, MAX_TITLE);
}

/** The file really is the declared type (its first bytes), so Claude Code gets a readable image. */
export function matchesMagic(type: ImageType, b: Uint8Array): boolean {
  const starts = (...sig: number[]) => sig.every((v, i) => b[i] === v);
  switch (type) {
    case "image/png":
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "image/jpeg":
      return starts(0xff, 0xd8, 0xff);
    case "image/gif":
      return starts(0x47, 0x49, 0x46, 0x38);
    case "image/webp":
      return starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
  }
}
