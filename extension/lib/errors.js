// The card message for each error code from docs/API.md, in SPEC §4 wording
// (#4–#6, #21, #23, #29–#33, #41).

import { charCount } from "./limits.js";
import { MESSAGES, planLimitMessage, tooLongMessage } from "./messages.js";

/**
 * "6:00 PM" when the reset is later today, "Sat 6:00 PM" on another day, in the
 * user's time zone. English, whatever the browser's language (SPEC §3).
 */
export function formatResetTime(iso, { now = new Date(), timeZone } = {}) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const day = (d) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const sameDay = day(at) === day(now);
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    ...(sameDay ? {} : { weekday: "short" }),
  })
    .format(at)
    .replace(/[\u202f\u00a0]/g, " ")
    .replace(",", "");
}

/**
 * @param {{code: string, resetsAt?: string}} error
 * @param {{body?: object, now?: Date, timeZone?: string}} [ctx] the request
 *   that failed, for the real character count in #5
 * @returns {{message: string, settingsLink?: boolean, state?: string}}
 */
export function errorView(error, ctx = {}) {
  switch (error?.code) {
    case "cancelled": // #21
      return { state: "cancelled", message: MESSAGES.cancelled };
    case "unauthorized": // wrong key, shown on a card with a way to fix it
      return { message: MESSAGES.wrongKeyCard, settingsLink: true };
    case "rate_limited": // #41
      return { message: MESSAGES.rateLimited };
    case "unreachable": // #29
      return { message: MESSAGES.unreachable };
    case "timeout": // #23
      return { message: MESSAGES.timeout };
    case "plan_limit": { // #30
      const time = error.resetsAt ? formatResetTime(error.resetsAt, ctx) : null;
      return { message: time ? planLimitMessage(time) : MESSAGES.planLimitLater };
    }
    case "claude_signed_out": // #31
      return { message: MESSAGES.signedOut };
    case "too_many_running": // #33
      return { message: MESSAGES.tooManyRunning };
    // The server re-checks the local limits (#4–#6); same wording either way.
    case "text_too_short":
      return { message: MESSAGES.tooShort };
    case "text_too_long": {
      const n = charCount(ctx.body?.text);
      return { message: n > 0 ? tooLongMessage(n) : MESSAGES.somethingWrong };
    }
    case "image_too_large":
    case "image_unsupported":
      return { message: MESSAGES.badImage };
    // bad_model_output (#32), internal, invalid_input, not_found, anything new
    default:
      return { message: MESSAGES.somethingWrong };
  }
}
