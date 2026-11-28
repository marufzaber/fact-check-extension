import { describe, expect, test } from "bun:test";
import { resultFor } from "../dev/mock-server.ts";
import { MESSAGES } from "../lib/messages.js";
import { runCheck } from "../lib/run.js";

const settings = { serverUrl: "https://fc.example", accessKey: "k" };
const body = { kind: "text", text: "x".repeat(20) };

function fakeApi({ start = { ok: true, checkId: "c1" }, end = { ok: true, result: resultFor("success") }, steps = [], streamWait } = {}) {
  const calls = { cancel: [], stream: 0 };
  return {
    calls,
    api: {
      startCheck: async () => (typeof start === "function" ? start() : start),
      streamCheck: async (_s, _id, { onProgress, signal }) => {
        calls.stream += 1;
        for (const s of steps) onProgress(s);
        if (streamWait) await streamWait(signal);
        return signal.aborted ? { ok: false, error: { code: "cancelled" } } : end;
      },
      cancelCheck: async (_s, id) => calls.cancel.push(id),
    },
  };
}

describe("runCheck", () => {
  test("progress, then a done card with the view", async () => {
    const { api } = fakeApi({ steps: [{ step: "searching", detail: "q" }] });
    const seen = [];
    const out = await runCheck({ settings, body, signal: new AbortController().signal, onProgress: (p) => seen.push(p), api });
    expect(seen).toEqual([{ step: "searching", detail: "q" }]);
    expect(out.state).toBe("done");
    expect(out.view.overall.label).toBe("Correct");
  });

  test("start fails → error card, no stream", async () => {
    const { api, calls } = fakeApi({ start: { ok: false, error: { code: "too_many_running" } } });
    expect(await runCheck({ settings, body, signal: new AbortController().signal, api })).toEqual({ state: "error", message: MESSAGES.tooManyRunning });
    expect(calls.stream).toBe(0);
  });

  test("stream ends in an error → error card", async () => {
    const { api } = fakeApi({ end: { ok: false, error: { code: "plan_limit", resetsAt: "2026-11-28T18:00:00Z" } } });
    const out = await runCheck({ settings, body, signal: new AbortController().signal, api, now: new Date("2026-11-28T12:00:00Z"), timeZone: "Asia/Dhaka" });
    expect(out).toEqual({ state: "error", message: "Your Claude plan limit is reached — resets at Sun 12:00 AM" });
  });

  test("an invalid result → Something went wrong, never a partial card (#32)", async () => {
    const { api } = fakeApi({ end: { ok: true, result: { overall: {} } } });
    expect(await runCheck({ settings, body, signal: new AbortController().signal, api })).toEqual({ state: "error", message: MESSAGES.somethingWrong });
  });

  test("Cancel while streaming → cancelled, and the server is told (#21)", async () => {
    const ctrl = new AbortController();
    const { api, calls } = fakeApi({ streamWait: (signal) => new Promise((r) => signal.addEventListener("abort", r)) });
    const p = runCheck({ settings, body, signal: ctrl.signal, api });
    await Bun.sleep(5);
    ctrl.abort();
    expect(await p).toEqual({ state: "cancelled", message: MESSAGES.cancelled });
    expect(calls.cancel).toEqual(["c1"]);
  });

  test("Cancel while starting → cancelled, and a check that did start is cancelled", async () => {
    const ctrl = new AbortController();
    const { api, calls } = fakeApi({ start: () => (ctrl.abort(), { ok: true, checkId: "c2" }) });
    expect(await runCheck({ settings, body, signal: ctrl.signal, api })).toEqual({ state: "cancelled", message: MESSAGES.cancelled });
    expect(calls.cancel).toEqual(["c2"]);
    expect(calls.stream).toBe(0);
  });

  test("a wrong key → the card message with a Settings link", async () => {
    const { api } = fakeApi({ start: { ok: false, error: { code: "unauthorized" } } });
    expect(await runCheck({ settings, body, signal: new AbortController().signal, api })).toEqual({
      state: "error",
      message: "Wrong access key — check it in Settings",
      settingsLink: true,
    });
  });

  test("a start that reports cancelled → cancelled", async () => {
    const { api } = fakeApi({ start: { ok: false, error: { code: "cancelled" } } });
    expect(await runCheck({ settings, body, signal: new AbortController().signal, api })).toEqual({ state: "cancelled", message: MESSAGES.cancelled });
  });

  test("a stream that ends as cancelled by the server → cancelled", async () => {
    const { api } = fakeApi({ end: { ok: false, error: { code: "cancelled" } } });
    expect(await runCheck({ settings, body, signal: new AbortController().signal, api })).toEqual({ state: "cancelled", message: MESSAGES.cancelled });
  });

  test("a stream that returns after the abort → cancelled", async () => {
    const ctrl = new AbortController();
    const { api } = fakeApi({ streamWait: async () => ctrl.abort() });
    expect(await runCheck({ settings, body, signal: ctrl.signal, api })).toEqual({ state: "cancelled", message: MESSAGES.cancelled });
  });
});
