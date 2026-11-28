// Turns a pending check from the right-click menu into a POST /checks body
// (docs/API.md), or the message to show instead. Nothing is sent when a local
// check fails (SPEC #4–#6).

import { downloadImage } from "./image.js";
import { checkText, localIsoTime } from "./limits.js";
import { MESSAGES } from "./messages.js";
import { cleanPageTitle, cleanPageUrl } from "./page.js";

/**
 * @returns {Promise<{ok: true, body: object} | {ok: false, message: string}>}
 */
export async function buildCheckRequest(pending, opts = {}) {
  const context = {
    pageUrl: cleanPageUrl(pending.pageUrl),
    pageTitle: cleanPageTitle(pending.pageTitle),
    checkedAt: localIsoTime(opts.now ?? new Date()),
  };
  if (pending.kind === "text") {
    const t = checkText(pending.text);
    if (!t.ok) return t;
    return { ok: true, body: { kind: "text", text: t.text, ...context } };
  }
  if (pending.kind === "image") {
    try {
      const image = await downloadImage(pending.srcUrl, opts);
      return { ok: true, body: { kind: "image", image, ...context } };
    } catch {
      return { ok: false, message: MESSAGES.badImage };
    }
  }
  return { ok: false, message: MESSAGES.somethingWrong };
}
