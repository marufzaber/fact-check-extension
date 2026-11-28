// Server-Sent Events, read with fetch() and a stream reader (docs/API.md: not
// EventSource, which can't send the Authorization header).

/** Incremental parser: feed it text chunks, get complete events back. */
export function createSseParser() {
  let buffer = "";
  let event = "";
  let data = [];

  function line(l, out) {
    if (l === "") {
      if (data.length) out.push({ event: event || "message", data: data.join("\n") });
      event = "";
      data = [];
      return;
    }
    if (l.startsWith(":")) return; // comment, e.g. the ": ping" heartbeat
    const i = l.indexOf(":");
    const field = i === -1 ? l : l.slice(0, i);
    let value = i === -1 ? "" : l.slice(i + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
  }

  return {
    /** @returns {{event: string, data: string}[]} */
    feed(chunk) {
      buffer += chunk;
      const out = [];
      let m;
      while ((m = /\r\n|\r|\n/.exec(buffer))) {
        // A lone "\r" at the end may be the first half of "\r\n": wait for more.
        if (m[0] === "\r" && m.index === buffer.length - 1) break;
        line(buffer.slice(0, m.index), out);
        buffer = buffer.slice(m.index + m[0].length);
      }
      return out;
    },
  };
}

/**
 * Reads an SSE response body, calling onEvent for each event, until the body
 * ends, onEvent returns false, or signal aborts. Data is parsed as JSON; an
 * event whose data isn't JSON is passed with data null. With idleMs, a body
 * that sends no bytes at all (not even a ": ping") for that long is closed and
 * an IdleError is thrown.
 */
export class IdleError extends Error {
  constructor() {
    super("stream idle");
    this.name = "IdleError";
  }
}

export async function readSse(body, signal, opts, onEvent) {
  const reader = body.getReader();
  const stop = () => reader.cancel().catch(() => {});
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop);
  let idle = false;
  let idleTimer;
  const armIdle = () => {
    if (!opts?.idleMs) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idle = true;
      stop();
    }, opts.idleMs);
  };
  armIdle();
  const decoder = new TextDecoder();
  const parser = createSseParser();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (idle) throw new IdleError();
      armIdle();
      const text = done ? decoder.decode() + "\n\n" : decoder.decode(value, { stream: true });
      for (const e of parser.feed(text)) {
        let data = null;
        try {
          data = JSON.parse(e.data);
        } catch {}
        if (onEvent({ event: e.event, data }) === false) return;
      }
      if (done) return;
    }
  } finally {
    clearTimeout(idleTimer);
    signal?.removeEventListener("abort", stop);
    reader.cancel().catch(() => {}); // close the connection once the end event is in
  }
}
