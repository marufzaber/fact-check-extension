import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createMockServer } from "../dev/mock-server.ts";
import { interpretHealth, testConnection } from "../lib/health.js";
import { MESSAGES } from "../lib/messages.js";

describe("interpretHealth", () => {
  test.each([
    [200, { ok: true, claude: "ready" }, true, MESSAGES.connected],
    [200, { ok: true, claude: "signed_out" }, false, MESSAGES.signedOut],
    [200, { ok: true, claude: "weird" }, false, MESSAGES.somethingWrong],
    [200, null, false, MESSAGES.somethingWrong],
    [200, { ok: false }, false, MESSAGES.somethingWrong],
    [401, { error: { code: "unauthorized" } }, false, MESSAGES.wrongKey],
    [429, { error: { code: "rate_limited" } }, false, MESSAGES.rateLimited],
    [500, null, false, MESSAGES.somethingWrong],
    [502, null, false, MESSAGES.unreachable],
    [503, null, false, MESSAGES.unreachable],
    [504, null, false, MESSAGES.unreachable],
  ])("%p %p", (status, body, ok, message) => {
    expect(interpretHealth(status, body)).toEqual({ ok, message });
  });
});

describe("testConnection with a fake fetch", () => {
  test("sends the key as a Bearer header to /health", async () => {
    let seen;
    const fetch = async (url, init) => {
      seen = { url, init };
      return new Response(JSON.stringify({ ok: true, claude: "ready" }), { status: 200 });
    };
    const r = await testConnection({ serverUrl: "https://a.example", accessKey: "k1" }, { fetch });
    expect(r).toEqual({ ok: true, message: MESSAGES.connected });
    expect(seen.url).toBe("https://a.example/health");
    expect(seen.init.headers.Authorization).toBe("Bearer k1");
    expect(seen.init.credentials).toBe("omit");
  });

  test("network failure → unreachable", async () => {
    const fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await testConnection({ serverUrl: "https://a", accessKey: "k" }, { fetch })).toEqual({
      ok: false,
      message: MESSAGES.unreachable,
    });
  });

  test("no answer within the timeout → unreachable (#29)", async () => {
    const fetch = (_url, init) =>
      new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
    const started = Date.now();
    const r = await testConnection({ serverUrl: "https://a", accessKey: "k" }, { fetch, timeoutMs: 50 });
    expect(r).toEqual({ ok: false, message: MESSAGES.unreachable });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  test("headers arrive, then the body stalls → unreachable within the timeout (QA #6 finding 1)", async () => {
    // A body that sends half a JSON object and then nothing, like a stuck server.
    const fetch = async (_url, init) => {
      const body = new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('{"ok":tr'));
          init.signal.addEventListener("abort", () => c.error(new Error("aborted")));
        },
      });
      return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const started = Date.now();
    const r = await testConnection({ serverUrl: "https://a.example", accessKey: "k" }, { fetch, timeoutMs: 100 });
    expect(r).toEqual({ ok: false, message: MESSAGES.unreachable });
    expect(Date.now() - started).toBeLessThan(1500);
  });

  test("a fetch that ignores the abort signal still times out", async () => {
    const fetch = () => new Promise(() => {});
    expect(await testConnection({ serverUrl: "https://a", accessKey: "k" }, { fetch, timeoutMs: 30 })).toEqual({
      ok: false,
      message: MESSAGES.unreachable,
    });
  });

  test("non-JSON body → something went wrong", async () => {
    const fetch = async () => new Response("<html>", { status: 200 });
    expect((await testConnection({ serverUrl: "https://a", accessKey: "k" }, { fetch })).message).toBe(MESSAGES.somethingWrong);
  });
});

describe("testConnection against the mock server", () => {
  let mock;
  let signedOut;
  beforeAll(() => {
    mock = createMockServer({ port: 0, key: "test-key" });
    signedOut = createMockServer({ port: 0, key: "test-key", claude: "signed_out" });
  });
  afterAll(async () => {
    await mock.stop();
    await signedOut.stop();
  });

  test("right key → Connected", async () => {
    expect(await testConnection({ serverUrl: mock.url, accessKey: "test-key" })).toEqual({ ok: true, message: MESSAGES.connected });
  });
  test("wrong key → wrong-key message", async () => {
    expect(await testConnection({ serverUrl: mock.url, accessKey: "nope" })).toEqual({ ok: false, message: MESSAGES.wrongKey });
  });
  test("signed out → renew message", async () => {
    expect((await testConnection({ serverUrl: signedOut.url, accessKey: "test-key" })).message).toBe(MESSAGES.signedOut);
  });
  test("closed port → unreachable", async () => {
    const gone = createMockServer({ port: 0 });
    const url = gone.url;
    await gone.stop();
    expect((await testConnection({ serverUrl: url, accessKey: "k" })).message).toBe(MESSAGES.unreachable);
  });
});
