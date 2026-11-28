// Local checks done before anything is sent (SPEC #4, #5, #6). The server checks
// the same limits again.

import { MESSAGES, tooLongMessage } from "./messages.js";

export const MIN_CHARS = 15;
export const MAX_CHARS = 5000;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Characters as people count them (code points), after trimming. */
export function charCount(text) {
  return [...String(text ?? "").trim()].length;
}

/** @returns {{ok: true, text: string} | {ok: false, message: string}} */
export function checkText(text) {
  const trimmed = String(text ?? "").trim();
  const n = charCount(trimmed);
  if (n < MIN_CHARS) return { ok: false, message: MESSAGES.tooShort };
  if (n > MAX_CHARS) return { ok: false, message: tooLongMessage(n) };
  return { ok: true, text: trimmed };
}

/** The user's local time as ISO 8601 with its UTC offset, e.g. 2026-11-28T14:03:00+06:00. */
export function localIsoTime(date = new Date()) {
  const pad = (n) => String(Math.trunc(Math.abs(n))).padStart(2, "0");
  const off = -date.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(off / 60)}:${pad(off % 60)}`
  );
}
