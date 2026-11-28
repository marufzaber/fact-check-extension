// One check from start to finish: POST /checks, then the event stream, then a
// final outcome for the card. The panel page owns the AbortController, so
// closing the panel drops the stream and the server cancels the check (#22).

import { cancelCheck, startCheck, streamCheck } from "./api.js";
import { errorView } from "./errors.js";
import { MESSAGES } from "./messages.js";
import { resultView } from "./view.js";

/**
 * @param {{settings: object, body: object, signal: AbortSignal,
 *          onProgress?: (p: object) => void, api?: object}} args
 * @returns {Promise<{state: "done", view: object} | {state: "error", message: string, settingsLink?: boolean} | {state: "cancelled", message: string}>}
 */
export async function runCheck({ settings, body, signal, onProgress, api = {}, now, timeZone }) {
  const start = api.startCheck ?? startCheck;
  const stream = api.streamCheck ?? streamCheck;
  const cancel = api.cancelCheck ?? cancelCheck;

  const cancelled = () => ({ state: "cancelled", message: MESSAGES.cancelled });
  const failed = (error) => ({ state: "error", ...errorView(error, { body, now, timeZone }) });

  const started = await start(settings, body, { signal });
  if (signal.aborted) {
    if (started.ok) cancel(settings, started.checkId);
    return cancelled();
  }
  if (!started.ok) return failed(started.error);

  // Cancel tells the server explicitly too, not only by dropping the stream.
  const onAbort = () => cancel(settings, started.checkId);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    const end = await stream(settings, started.checkId, { signal, onProgress });
    if (signal.aborted) return cancelled();
    if (!end.ok) return failed(end.error);
    const v = resultView(end.result);
    return v.ok ? { state: "done", view: v.view } : { state: "error", message: MESSAGES.somethingWrong }; // #32
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
