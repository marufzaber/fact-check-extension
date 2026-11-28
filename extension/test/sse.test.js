import { describe, expect, test } from "bun:test";
import { createSseParser, IdleError, readSse } from "../lib/sse.js";

const streamOf = (...chunks) =>
  new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(typeof ch === "string" ? new TextEncoder().encode(ch) : ch);
      c.close();
    },
  });

describe("createSseParser", () => {
  test("events, comments and the default event name", () => {
    const p = createSseParser();
    expect(p.feed(": ping\n\nevent: progress\ndata: {\"a\":1}\n\ndata: x\n\n")).toEqual([
      { event: "progress", data: '{"a":1}' },
      { event: "message", data: "x" },
    ]);
  });
  test("chunks split anywhere, including inside \\r\\n", () => {
    const p = createSseParser();
    const all = [];
    for (const ch of ["ev", "ent: result\r", "\ndata: 1", "\r\n", "\r\n"]) all.push(...p.feed(ch));
    expect(all).toEqual([{ event: "result", data: "1" }]);
  });
  test("multi-line data, a field with no colon, no space after the colon, unknown fields", () => {
    const p = createSseParser();
    expect(p.feed("data:a\ndata: b\nid: 7\nretry: 5\ndata\n\n")).toEqual([{ event: "message", data: "a\nb\n" }]);
  });
  test("a blank line with no data dispatches nothing; lone \\r ends a line", () => {
    const p = createSseParser();
    expect(p.feed("event: x\n\n")).toEqual([]);
    expect(p.feed("data: y\r\r")).toEqual([]); // the last \r may be half of \r\n
    expect(p.feed("z")).toEqual([{ event: "message", data: "y" }]);
  });
});

describe("readSse", () => {
  test("parses JSON data; non-JSON data comes as null; a missing final blank line still dispatches", async () => {
    const seen = [];
    await readSse(streamOf('event: progress\ndata: {"step":"reading"}\n\n', "event: weird\ndata: not json\n\n", "event: result\ndata: {}"), null, {}, (e) => {
      seen.push(e);
    });
    expect(seen).toEqual([
      { event: "progress", data: { step: "reading" } },
      { event: "weird", data: null },
      { event: "result", data: {} },
    ]);
  });
  test("multi-byte UTF-8 split across chunks", async () => {
    const bytes = new TextEncoder().encode('data: {"d":"পদ্মা"}\n\n');
    const seen = [];
    await readSse(streamOf(bytes.slice(0, 13), bytes.slice(13)), null, {}, (e) => seen.push(e.data));
    expect(seen).toEqual([{ d: "পদ্মা" }]);
  });
  test("stops when onEvent returns false", async () => {
    const seen = [];
    await readSse(streamOf("data: 1\n\ndata: 2\n\n"), null, {}, (e) => (seen.push(e.data), false));
    expect(seen).toEqual([1]);
  });
  test("aborting the signal ends the read", async () => {
    const ctrl = new AbortController();
    const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("data: 1\n\n")); } });
    const seen = [];
    const done = readSse(body, ctrl.signal, {}, (e) => seen.push(e.data));
    await Bun.sleep(10);
    ctrl.abort();
    await done;
    expect(seen).toEqual([1]);
  });
  test("a body that goes silent past idleMs is closed with IdleError; pings keep it alive", async () => {
    const enc = new TextEncoder();
    let ctl;
    const body = new ReadableStream({ start(c) { ctl = c; } });
    const seen = [];
    const done = readSse(body, null, { idleMs: 60 }, (e) => seen.push(e.data));
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(30);
      ctl.enqueue(enc.encode(": ping\n\n")); // keeps it alive past 60 ms in total
    }
    ctl.enqueue(enc.encode("data: 1\n\n"));
    const t0 = Date.now();
    await expect(done).rejects.toBeInstanceOf(IdleError);
    expect(Date.now() - t0).toBeLessThan(500);
    expect(seen).toEqual([1]);
  });

  test("an already-aborted signal reads nothing", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const seen = [];
    await readSse(streamOf("data: 1\n\n"), ctrl.signal, {}, (e) => seen.push(e));
    expect(seen).toEqual([]);
  });
});
