import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createMockServer } from "../dev/mock-server.ts";
import { cancelCheck, CONNECT_TIMEOUT_MS, startCheck, streamCheck, uploadTimeoutMs } from "../lib/api.js";

const S = { serverUrl: "https://fc.example", accessKey: "k1" };
const body = { kind: "text", text: "Russia is the largest country by area", pageUrl: "", pageTitle: "", checkedAt: "2026-11-28T14:03:00+06:00" };
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
const sseBody = (text) => new Response(text, { status: 200, headers: { "Content-Type": "text/event-stream" } });
// Like a real fetch that never answers: rejects only when its signal aborts.
const hang = (_u, init) =>
  new Promise((_, rej) => {
    if (init.signal.aborted) rej(new Error("aborted"));
    init.signal.addEventListener("abort", () => rej(new Error("aborted")));
  });

describe("startCheck", () => {
  test("202 → checkId; sends the key, JSON, no cookies", async () => {
    let seen;
    const r = await startCheck(S, body, { fetch: async (url, init) => ((seen = { url, init }), json(202, { checkId: "c_1" })) });
    expect(r).toEqual({ ok: true, checkId: "c_1" });
    expect(seen.url).toBe("https://fc.example/checks");
    expect(seen.init).toMatchObject({ method: "POST", credentials: "omit" });
    expect(seen.init.headers).toMatchObject({ Authorization: "Bearer k1", "Content-Type": "application/json" });
    expect(JSON.parse(seen.init.body)).toEqual(body);
  });
  test("API errors keep their code, message and resetsAt", async () => {
    const r = await startCheck(S, body, { fetch: async () => json(429, { error: { code: "too_many_running", message: "m" } }) });
    expect(r).toEqual({ ok: false, error: { code: "too_many_running", status: 429, message: "m", resetsAt: undefined } });
  });
  test.each([
    [502, "unreachable"],
    [503, "unreachable"],
    [500, "internal"],
  ])("%p without an API error body → %p", async (status, code) => {
    const r = await startCheck(S, body, { fetch: async () => new Response("<html>", { status }) });
    expect(r.error.code).toBe(code);
  });
  test("202 without a checkId → internal", async () => {
    expect((await startCheck(S, body, { fetch: async () => json(202, {}) })).error.code).toBe("internal");
    expect((await startCheck(S, body, { fetch: async () => new Response("x", { status: 202 }) })).error.code).toBe("internal");
  });
  test("network error or no answer in time → unreachable (#29)", async () => {
    const boom = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect((await startCheck(S, body, { fetch: boom })).error.code).toBe("unreachable");
    expect((await startCheck(S, body, { fetch: hang, timeoutMs: 20 })).error.code).toBe("unreachable");
    expect((await startCheck(S, body, { fetch: () => new Promise(() => {}), timeoutMs: 20 })).error.code).toBe("unreachable");
  });
  test("the time limit grows with the upload size (QA #32 finding 1)", () => {
    expect(uploadTimeoutMs(300)).toBe(CONNECT_TIMEOUT_MS + 1000); // a text check: about 8 s (#29)
    const fiveMbImage = Math.ceil((5 * 1024 * 1024 * 4) / 3) + 200; // ~6.7 MB of JSON
    expect(uploadTimeoutMs(fiveMbImage)).toBe(CONNECT_TIMEOUT_MS + 54_000); // ~1 Mbit/s
  });

  test("cancelled by the caller → cancelled", async () => {
    const ctrl = new AbortController();
    const p = startCheck(S, body, { fetch: hang, signal: ctrl.signal });
    ctrl.abort();
    expect((await p).error.code).toBe("cancelled");
  });
});

describe("streamCheck", () => {
  test("progress events, then the result; key and Accept header", async () => {
    let seen;
    const steps = [];
    const r = await streamCheck(S, "c 1", {
      fetch: async (url, init) => (
        (seen = { url, init }),
        sseBody('event: progress\ndata: {"step":"searching","detail":"x"}\n\n: ping\n\nevent: progress\ndata: {"nostep":1}\n\nevent: result\ndata: {"r":1}\n\n')
      ),
      onProgress: (p) => steps.push(p),
    });
    expect(r).toEqual({ ok: true, result: { r: 1 } });
    expect(steps).toEqual([{ step: "searching", detail: "x" }]);
    expect(seen.url).toBe("https://fc.example/checks/c%201/events");
    expect(seen.init.headers).toMatchObject({ Authorization: "Bearer k1", Accept: "text/event-stream" });
  });
  test("an error event ends it with its code", async () => {
    const r = await streamCheck(S, "c", { fetch: async () => sseBody('event: error\ndata: {"code":"plan_limit","message":"m","resetsAt":"2026-11-28T18:00:00Z"}\n\n') });
    expect(r).toEqual({ ok: false, error: { code: "plan_limit", message: "m", resetsAt: "2026-11-28T18:00:00Z" } });
  });
  test("an error event without a code → internal; a stream that just ends → internal", async () => {
    expect((await streamCheck(S, "c", { fetch: async () => sseBody("event: error\ndata: oops\n\n") })).error.code).toBe("internal");
    expect((await streamCheck(S, "c", { fetch: async () => sseBody('event: progress\ndata: {"step":"writing"}\n\n') })).error.code).toBe("internal");
  });
  test("404 not_found and 401 keep their codes", async () => {
    expect((await streamCheck(S, "c", { fetch: async () => json(404, { error: { code: "not_found" } }) })).error.code).toBe("not_found");
    expect((await streamCheck(S, "c", { fetch: async () => json(401, { error: { code: "unauthorized" } }) })).error.code).toBe("unauthorized");
  });
  test("can't connect → unreachable; connection drops mid-stream → unreachable", async () => {
    expect((await streamCheck(S, "c", { fetch: hang, timeoutMs: 20 })).error.code).toBe("unreachable");
    const broken = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('event: progress\ndata: {"step":"reading"}\n\n'));
        setTimeout(() => c.error(new Error("reset")), 5);
      },
    });
    expect((await streamCheck(S, "c", { fetch: async () => new Response(broken, { status: 200 }) })).error.code).toBe("unreachable");
  });
  test("a stream that goes silent (no ping) ends as unreachable (QA #32 finding 2)", async () => {
    const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: progress\ndata: {"step":"reading"}\n\n')); } });
    const steps = [];
    const r = await streamCheck(S, "c", { fetch: async () => new Response(body, { status: 200 }), idleMs: 50, onProgress: (p) => steps.push(p.step) });
    expect(r.error.code).toBe("unreachable");
    expect(steps).toEqual(["reading"]);
  });

  test("aborting closes the stream and reports cancelled", async () => {
    const ctrl = new AbortController();
    const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: progress\ndata: {"step":"reading"}\n\n')); } });
    const p = streamCheck(S, "c", { fetch: async () => new Response(body, { status: 200 }), signal: ctrl.signal });
    await Bun.sleep(10);
    ctrl.abort();
    expect((await p).error.code).toBe("cancelled");
    const p2 = streamCheck(S, "c", { fetch: hang, signal: ctrl.signal });
    expect((await p2).error.code).toBe("cancelled");
  });
});

test("cancelCheck POSTs with the key and never throws", async () => {
  let seen;
  await cancelCheck(S, "c_1", { fetch: async (url, init) => ((seen = { url, init }), new Response(null, { status: 204 })) });
  expect(seen.url).toBe("https://fc.example/checks/c_1/cancel");
  expect(seen.init).toMatchObject({ method: "POST", headers: { Authorization: "Bearer k1" } });
  await cancelCheck(S, "c_1", {
    fetch: async () => {
      throw new Error("down");
    },
  });
});

describe("against the mock server", () => {
  let mock;
  let settings;
  beforeAll(() => {
    mock = createMockServer({ port: 0, key: "test-key", stepMs: 5 });
    settings = { serverUrl: mock.url, accessKey: "test-key" };
  });
  afterAll(async () => {
    await mock.stop();
  });

  test("a whole check: steps in order, then the result", async () => {
    const start = await startCheck(settings, body);
    expect(start.ok).toBe(true);
    const steps = [];
    const r = await streamCheck(settings, start.checkId, { onProgress: (p) => steps.push(p.step) });
    expect(steps).toEqual(["finding_claims", "searching", "reading", "writing"]);
    expect(r.ok && r.result.overall.verdict).toBe("correct");
  });
  test("cancel ends the stream with cancelled (#21)", async () => {
    const start = await startCheck(settings, { ...body, text: body.text + " [mock:slow]" });
    const streamed = streamCheck(settings, start.checkId);
    await Bun.sleep(20);
    await cancelCheck(settings, start.checkId);
    expect((await streamed).error.code).toBe("cancelled");
  });
  test("wrong key → unauthorized", async () => {
    expect((await startCheck({ ...settings, accessKey: "nope" }, body)).error.code).toBe("unauthorized");
  });
});
