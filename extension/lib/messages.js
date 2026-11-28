// User-facing wording. Strings marked SPEC are copied exactly from SPEC.md §4.

export const MESSAGES = Object.freeze({
  // SPEC #4
  tooShort: "Select a full sentence or claim to check",
  // SPEC #6
  badImage: "Can't read this image — try a screenshot",
  // SPEC #26
  setupNeeded: "Set up the server address and access key in Settings",
  // SPEC #29
  unreachable: "Can't reach your fact-check server",
  // SPEC #31
  signedOut: "The server's Claude sign-in needs renewing",
  // SPEC #32
  somethingWrong: "Something went wrong — try again",
  // SPEC #24 ("Connected" or a specific reason: wrong key / server unreachable)
  connected: "Connected",
  wrongKey: "Wrong access key",
  // On a check card (T2.4).
  wrongKeyCard: "Wrong access key — check it in Settings",
  // Not worded in SPEC; the API returns 429 rate_limited for 10 minutes (#41).
  rateLimited: "Too many wrong access keys — try again in 10 minutes",
  // Settings form validation (not worded in SPEC).
  invalidAddress: "Enter the server address, starting with https://",
  missingKey: "Enter the access key",
  // Always shown with an "Allow" button that asks Chrome again.
  permissionDenied: "Chrome needs your permission to reach this server",
  saved: "Saved",
  // Beside Save, which also asks for image-download access (decision A).
  imageAccessNote: "Needed only to download an image you right-click. The extension never reads pages.",
  // SPEC #23
  timeout: "This check took too long — try a shorter selection",
  // SPEC #30, when the server gives no reset time
  planLimitLater: "Your Claude plan limit is reached — try again later",
  // SPEC #33
  tooManyRunning: "3 checks are already running — wait for one to finish",
  // Card states.
  checking: "Checking…",
  // SPEC #21
  cancelled: "Cancelled",
  cancel: "Cancel",
  testing: "Testing…",
});

/** SPEC #5, with the real count. */
export function tooLongMessage(count) {
  return `Selection too long (${count.toLocaleString("en-US")} / 5,000 characters) — select a smaller part`;
}

/** SPEC #30, with the reset time already formatted for the user. */
export function planLimitMessage(time) {
  return `Your Claude plan limit is reached — resets at ${time}`;
}
