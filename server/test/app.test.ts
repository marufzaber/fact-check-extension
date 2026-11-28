import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp, type Checks } from "../src/app.ts";
import { RateLimiter } from "../src/auth.ts";
import type { CheckInput } from "../src/validate.ts";
import { auth, TEST_KEY } from "./helpers/keys.ts";
import { stubClaude } from "./helpers/stub-claude.ts";

const config = { accessKey: TEST_KEY, claudePath: "/nonexistent/claude", claudeConfigDir: "/tmp" };
const ctx = { pageUrl: "https://example.com/p", pageTitle: "Example", checkedAt: "2026-11-28T14:03:00+06:00" };
const PNG = readFileSync(join(import.meta.dir, "fixtures/quote.png"));

function setup(opts: { claude?: "ready" | "signed_out" } = {}) {
  const started: CheckInput[] = [];
  const cancelled: string[] = [];
  const checks: Checks = {
    start: async (input) => {
      started.push(input);
      return Response.json({ checkId: "c_test" }, { status: 202 });
    },
    cancel: (id) => (cancelled.push(id), id === "c_test"),
    subscribe: (id) => (id === "c_test" ? new Response("event: progress\ndata: {}\n\n").body : null),
  };
  let statusCalls = 0;
  const app = createApp(config, {
    checks,
    claudeStatus: async () => (statusCalls++, opts.claude ?? "ready"),
  });
  return { app, started, cancelled, statusCalls: () => statusCalls };
}

const post = (body: unknown, headers: Record<string, string> = auth()) =>
  new Request("http://x/checks", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const get = (path: string, headers: Record<string, string> = auth()) => new Request(`http://x${path}`, { headers });

describe("access key (#25)", () => {
  test("no key or a wrong key gets 401 and starts nothing", async () => {
    const { app, started, statusCalls } = setup();
    const valid = { kind: "text", text: "Russia is the largest country by area.", ...ctx };
    for (const headers of [{}, auth("wrong"), auth(`${TEST_KEY}x`)]) {
      const res = await app(post(valid, headers), "1.2.3.4");
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: { code: "unauthorized", message: "Wrong or missing access key." } });
      const h = await app(get("/health", headers), "1.2.3.4");
      expect(h.status).toBe(401);
    }
    expect(started).toHaveLength(0);
    expect(statusCalls()).toBe(0);
  });

  test("unknown routes need the key too", async () => {
    const { app } = setup();
    expect((await app(get("/nope", {}), "1.2.3.4")).status).toBe(401);
    const res = await app(get("/nope"), "1.2.3.4");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "not_found", message: "Not found" } });
  });
});

describe("brute-force limit (#41)", () => {
  test("ten wrong keys from one address: 429 for everything from it, even the right key", async () => {
    let t = 0;
    const limiter = new RateLimiter(undefined, () => t);
    const app = createApp(config, { limiter, claudeStatus: async () => "ready" });
    for (let i = 0; i < 10; i++) expect((await app(get("/health", auth("wrong")), "6.6.6.6")).status).toBe(401);
    const blocked = await app(get("/health"), "6.6.6.6");
    expect(blocked.status).toBe(429);
    expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe("rate_limited");
    // Another address is unaffected.
    expect((await app(get("/health"), "7.7.7.7")).status).toBe(200);
    t = 10 * 60_000;
    expect((await app(get("/health"), "6.6.6.6")).status).toBe(200);
  });

  test("behind the local proxy, addresses come from X-Forwarded-For", async () => {
    const app = createApp(config, { claudeStatus: async () => "ready" });
    const wrong = { ...auth("wrong"), "x-forwarded-for": "6.6.6.6" };
    for (let i = 0; i < 10; i++) await app(get("/health", wrong), "127.0.0.1");
    expect((await app(get("/health", { ...auth(), "x-forwarded-for": "6.6.6.6" }), "127.0.0.1")).status).toBe(429);
    expect((await app(get("/health", { ...auth(), "x-forwarded-for": "8.8.8.8" }), "127.0.0.1")).status).toBe(200);
  });
});

describe("GET /health (#24, #31)", () => {
  test("ready and signed_out", async () => {
    expect(await (await setup().app(get("/health"))).json()).toEqual({ ok: true, claude: "ready" });
    expect(await (await setup({ claude: "signed_out" }).app(get("/health"))).json()).toEqual({
      ok: true,
      claude: "signed_out",
    });
  });

  test("by default asks Claude Code itself", async () => {
    const path = stubClaude(`echo '{"loggedIn":true}'`);
    const app = createApp({ ...config, claudePath: path });
    expect(await (await app(get("/health"))).json()).toEqual({ ok: true, claude: "ready" });
  });
});

describe("POST /checks input checks (#4, #5, #6)", () => {
  const cases: [string, unknown, string][] = [
    ["too short", { kind: "text", text: "  too short  ", ...ctx }, "text_too_short"],
    ["too long", { kind: "text", text: "a".repeat(5001), ...ctx }, "text_too_long"],
    ["image too large", { kind: "image", image: { mediaType: "image/png", dataBase64: "A".repeat(7_000_000) }, ...ctx }, "image_too_large"],
    ["image unsupported", { kind: "image", image: { mediaType: "image/tiff", dataBase64: "AAAA" }, ...ctx }, "image_unsupported"],
    ["bad shape", { kind: "text", ...ctx }, "invalid_input"],
  ];
  for (const [name, body, code] of cases) {
    test(`${name} → 400 ${code}, nothing started`, async () => {
      const { app, started } = setup();
      const res = await app(post(body));
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(code);
      expect(started).toHaveLength(0);
    });
  }

  test("a body that isn't JSON, or isn't labelled JSON, is invalid_input", async () => {
    const { app } = setup();
    expect((await app(post("{nope"))).status).toBe(400);
    const plain = new Request("http://x/checks", { method: "POST", headers: { ...auth(), "content-type": "text/plain" }, body: "{}" });
    expect(((await (await app(plain)).json()) as { error: { code: string } }).error.code).toBe("invalid_input");
  });

  test("valid text and image checks reach the runner", async () => {
    const { app, started } = setup();
    const res = await app(post({ kind: "text", text: "  Russia is the largest country by area.  ", ...ctx }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ checkId: "c_test" });
    expect(started[0]).toEqual({ kind: "text", text: "Russia is the largest country by area.", ...ctx });
    await app(post({ kind: "image", image: { mediaType: "image/png", dataBase64: PNG.toString("base64") }, ...ctx }));
    expect(started[1]?.kind).toBe("image");
  });

  test("without a runner, a valid check gets 503", async () => {
    const app = createApp(config, { claudeStatus: async () => "ready" });
    const res = await app(post({ kind: "text", text: "Russia is the largest country by area.", ...ctx }));
    expect(res.status).toBe(503);
  });
});

describe("check routes", () => {
  test("GET /checks/:id/events streams text/event-stream; unknown ids 404", async () => {
    const { app } = setup();
    const res = await app(get("/checks/c_test/events"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe("event: progress\ndata: {}\n\n");
    const missing = await app(get("/checks/c_nope/events"));
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe("not_found");
  });

  test("POST /checks/:id/cancel → 204, unknown → 404; both need the key", async () => {
    const { app, cancelled } = setup();
    const cancel = (id: string, headers: Record<string, string> = auth()) => app(new Request(`http://x/checks/${id}/cancel`, { method: "POST", headers }));
    expect((await cancel("c_test")).status).toBe(204);
    expect((await cancel("c_nope")).status).toBe(404);
    expect((await cancel("c_test", {})).status).toBe(401);
    expect(cancelled).toEqual(["c_test", "c_nope"]);
  });

  test("wrong methods and malformed ids are 404", async () => {
    const { app } = setup();
    expect((await app(new Request("http://x/checks/c_test/events", { method: "POST", headers: auth() }))).status).toBe(404);
    expect((await app(get("/checks/c_test/cancel"))).status).toBe(404);
    expect((await app(get("/checks/../etc/events"))).status).toBe(404);
    expect((await app(get("/checks/x_test/events"))).status).toBe(404);
  });

  test("without a runner, events and cancel are 404", async () => {
    const app = createApp(config, { claudeStatus: async () => "ready" });
    expect((await app(get("/checks/c_test/events"))).status).toBe(404);
    expect((await app(new Request("http://x/checks/c_test/cancel", { method: "POST", headers: auth() }))).status).toBe(404);
  });
});
