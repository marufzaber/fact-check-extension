// The mock must follow docs/API.md, or the extension is built against the wrong thing.
import { afterEach, describe, expect, test } from "bun:test";
import { base64DecodedSize, createMockServer, resultFor, SCENARIOS, validate } from "../dev/mock-server.ts";
import { overallFromClaims } from "../lib/view.js";

const KEY = "test-key";
let mock: ReturnType<typeof createMockServer>;
afterEach(async () => {
  await mock?.stop();
});

function start(opts = {}) {
  mock = createMockServer({ port: 0, key: KEY, stepMs: 5, ...opts });
  return mock;
}
const auth = (key = KEY) => ({ Authorization: `Bearer ${key}`, "Content-Type": "application/json" });
const textBody = (text: string, extra = {}) =>
  JSON.stringify({ kind: "text", text, pageUrl: "https://x.example", pageTitle: "X", checkedAt: "2026-11-28T14:03:00+06:00", ...extra });

async function post(path: string, body?: string, key = KEY) {
  return fetch(mock.url + path, { method: "POST", headers: auth(key), body });
}
async function startCheck(text: string) {
  const res = await post("/checks", textBody(text));
  expect(res.status).toBe(202);
  return ((await res.json()) as { checkId: string }).checkId;
}
async function readEvents(id: string) {
  const res = await fetch(`${mock.url}/checks/${id}/events`, { headers: auth() });
  expect(res.headers.get("content-type")).toBe("text/event-stream");
  const raw = await res.text();
  return raw
    .split("\n\n")
    .filter((b) => b.startsWith("event:"))
    .map((b) => {
      const [ev, data] = b.split("\n");
      return { event: ev!.slice(7), data: JSON.parse(data!.slice(6)) };
    });
}

// Every result the mock can send must be one the real server could send (API.md rules 1, 3–7).
test.each([...SCENARIOS])("[mock:%s] result follows the API.md rules", (scenario) => {
  const r = resultFor(scenario) as any;
  expect(r.claims.length).toBeGreaterThanOrEqual(1);
  expect(r.claims.length).toBeLessThanOrEqual(5);
  expect(r.claimsFound).toBeGreaterThanOrEqual(r.claims.length);
  const byId = new Map(r.sources.map((s: any) => [s.id, s]));
  for (const c of r.claims) {
    for (const id of c.sourceIds) expect(byId.has(id)).toBe(true); // rule 5
    const stances = new Set(c.sourceIds.map((id: string) => (byId.get(id) as any).stance));
    const decisive = c.verdict === "correct" || c.verdict === "incorrect";
    if (decisive) expect(c.sourceIds.length).toBeGreaterThan(0); // rule 3
    if (decisive) expect(stances.has("supports") && stances.has("contradicts")).toBe(false); // rule 4 (#17)
    if (c.verdict === "not_checkable") expect(c.sourceIds).toEqual([]); // rule 6
    expect(c.notCheckableType === null).toBe(c.verdict !== "not_checkable");
  }
  const used = new Set(r.claims.flatMap((c: any) => c.sourceIds));
  for (const s of r.sources) expect(used.has(s.id)).toBe(true); // rule 5: no unused sources
  expect(r.overall.verdict).toBe(overallFromClaims(r.claims.map((c: any) => c.verdict))); // rule 7
});

describe("auth", () => {
  test("health with the key", async () => {
    start();
    const res = await fetch(mock.url + "/health", { headers: auth() });
    expect(await res.json()).toEqual({ ok: true, claude: "ready" });
  });
  test("wrong or missing key → 401 unauthorized, no check started", async () => {
    start();
    const res = await post("/checks", textBody("A long enough claim here"), "bad");
    expect(res.status).toBe(401);
    expect(((await res.json()) as any).error.code).toBe("unauthorized");
    expect((await fetch(mock.url + "/health")).status).toBe(401);
  });
  test("10 wrong keys in a minute → 429 even with the right key (#41)", async () => {
    start();
    for (let i = 0; i < 10; i++) await fetch(mock.url + "/health", { headers: auth("bad") });
    const res = await fetch(mock.url + "/health", { headers: auth() });
    expect(res.status).toBe(429);
    expect(((await res.json()) as any).error.code).toBe("rate_limited");
  });
});

describe("POST /checks validation", () => {
  test.each([
    ["short", textBody("too short"), "text_too_short"],
    ["long", textBody("x".repeat(5001)), "text_too_long"],
    ["not json", "{", "invalid_input"],
    ["no context", JSON.stringify({ kind: "text", text: "A long enough claim here" }), "invalid_input"],
    ["bad kind", textBody("A long enough claim here", { kind: "video" }), "invalid_input"],
    ["no image", textBody("", { kind: "image" }), "invalid_input"],
    ["text not string", textBody("", { text: 5 }), "invalid_input"],
    ["bad media type", textBody("", { kind: "image", image: { mediaType: "image/bmp", dataBase64: "AA==" } }), "image_unsupported"],
  ])("%s → 400 %s", async (_name, body, code) => {
    start();
    const res = await post("/checks", body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.code).toBe(code);
  });

  // Checked on the validator, not over a socket: a ~7 MB POST to Bun.serve
  // freezes GitHub's ubuntu-24.04 runner (found with throwaway PR #24), though
  // it takes ~30 ms on the server box.
  test("image over 5 MB decoded → 400 image_too_large; exactly 5 MB is fine", async () => {
    const img = (bytes: number) => ({
      kind: "image",
      image: { mediaType: "image/png", dataBase64: Buffer.alloc(bytes).toString("base64") },
      pageUrl: "",
      pageTitle: "",
      checkedAt: "2026-11-28T14:03:00+06:00",
    });
    const res = validate(img(5 * 1024 * 1024 + 1))!;
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.code).toBe("image_too_large");
    expect(validate(img(5 * 1024 * 1024))).toBeNull();
  });

  test("base64DecodedSize matches the real decoded size, without decoding", () => {
    for (const n of [0, 1, 2, 3, 4, 5, 1000, 5 * 1024 * 1024 + 1]) {
      expect(base64DecodedSize(Buffer.alloc(n).toString("base64"))).toBe(n);
    }
  });

  test("text_too_long message has the real count with a thousands separator", async () => {
    start();
    const res = await post("/checks", textBody("x".repeat(5231)));
    expect(((await res.json()) as any).error.message).toBe("Selection too long (5,231 / 5,000 characters) — select a smaller part");
  });

  test("an image check is accepted", async () => {
    start();
    const res = await post("/checks", textBody("", { kind: "image", image: { mediaType: "image/png", dataBase64: "iVBORw0K" } }));
    expect(res.status).toBe(202);
  });

  test("a 4th running check → 429 too_many_running (#33)", async () => {
    start();
    for (let i = 0; i < 3; i++) await startCheck("A long enough claim here [mock:slow]");
    const res = await post("/checks", textBody("A long enough claim here"));
    expect(res.status).toBe(429);
    expect(((await res.json()) as any).error.code).toBe("too_many_running");
  });
});

describe("event stream", () => {
  test("success: progress steps then one result", async () => {
    start();
    const events = await readEvents(await startCheck("The Padma Bridge is 6.15 km long"));
    expect(events.map((e) => e.event)).toEqual(["progress", "progress", "progress", "progress", "result"]);
    expect(events.slice(0, 4).map((e) => e.data.step)).toEqual(["finding_claims", "searching", "reading", "writing"]);
    expect(events[4]!.data.overall.verdict).toBe("correct");
  });

  test("defaultScenario applies to checks without a marker", async () => {
    start({ defaultScenario: "demo" });
    const events = await readEvents(await startCheck("Just learned the Eiffel Tower is 330 m tall"));
    expect(events.at(-1)!.data.claims).toHaveLength(3);
  });

  test("multi: 5 claims of 8 found", async () => {
    start();
    const events = await readEvents(await startCheck("Many claims in one post [mock:multi]"));
    const result = events.at(-1)!.data;
    expect(result.claims).toHaveLength(5);
    expect(result.claimsFound).toBe(8);
  });

  test("not checkable: no searching step", async () => {
    start();
    const events = await readEvents(await startCheck("I ate rice this morning [mock:not_checkable]"));
    expect(events.some((e) => e.data.step === "searching")).toBe(false);
    expect(events.at(-1)!.data.claims[0].notCheckableType).toBe("personal");
  });

  test.each([
    ["plan_limit", "plan_limit"],
    ["plan_limit_no_time", "plan_limit"],
    ["signed_out", "claude_signed_out"],
    ["bad_model_output", "bad_model_output"],
    ["internal", "internal"],
    ["timeout", "timeout"],
  ])("[mock:%s] ends with error %s", async (scenario, code) => {
    start();
    const events = await readEvents(await startCheck(`A long enough claim here [mock:${scenario}]`));
    const last = events.at(-1)!;
    expect(last.event).toBe("error");
    expect(last.data.code).toBe(code);
    expect("resetsAt" in last.data).toBe(scenario === "plan_limit");
  });

  test("timeout ends with error timeout", async () => {
    start({ timeoutMs: 30 });
    const events = await readEvents(await startCheck("A long enough claim here [mock:slow]"));
    expect(events.at(-1)!.data.code).toBe("timeout");
  });

  test("heartbeat comments are sent", async () => {
    start({ heartbeatMs: 10, timeoutMs: 60 });
    const id = await startCheck("A long enough claim here [mock:slow]");
    const raw = await (await fetch(`${mock.url}/checks/${id}/events`, { headers: auth() })).text();
    expect(raw).toContain(": ping\n\n");
  });

  test("cancel → 204, stream ends with cancelled; cancelling again is 204", async () => {
    start();
    const id = await startCheck("A long enough claim here [mock:slow]");
    const streamed = readEvents(id);
    await Bun.sleep(20);
    expect((await post(`/checks/${id}/cancel`)).status).toBe(204);
    expect((await streamed).at(-1)!.data.code).toBe("cancelled");
    expect((await post(`/checks/${id}/cancel`)).status).toBe(204);
  });

  test("the last subscriber disconnecting cancels the check (API.md, #22)", async () => {
    start();
    const id = await startCheck("A long enough claim here [mock:slow]");
    const ctrl = new AbortController();
    const res = await fetch(`${mock.url}/checks/${id}/events`, { headers: auth(), signal: ctrl.signal });
    const reader = res.body!.getReader();
    await reader.read(); // the first progress event
    ctrl.abort();
    await reader.cancel().catch(() => {});
    await Bun.sleep(50);
    const state = (await (await fetch(`${mock.url}/__mock/checks`, { headers: auth() })).json()) as any;
    expect(state.checks.find((c: any) => c.id === id)).toMatchObject({ ended: true, endedWith: "cancelled", subscribers: 0 });
  });

  test("a check whose stream never connects is cancelled", async () => {
    start({ noStreamMs: 20 });
    const id = await startCheck("A long enough claim here [mock:slow]");
    await Bun.sleep(60);
    const events = await readEvents(id);
    expect(events.at(-1)!.data.code).toBe("cancelled");
  });

  test("the dev log records requests with status and client disconnects, in order", async () => {
    start();
    const id = await startCheck("A long enough claim here [mock:slow]");
    const ctrl = new AbortController();
    const res = await fetch(`${mock.url}/checks/${id}/events`, { headers: auth(), signal: ctrl.signal });
    const reader = res.body!.getReader();
    await reader.read();
    ctrl.abort();
    await reader.cancel().catch(() => {});
    await Bun.sleep(50);
    await post(`/checks/${id}/cancel`);
    const { log } = (await (await fetch(`${mock.url}/__mock/log`, { headers: auth() })).json()) as any;
    expect(log.map((e: any) => [e.type, e.method ?? "", e.path, e.status ?? ""])).toEqual([
      ["request", "POST", "/checks", 202],
      ["request", "GET", `/checks/${id}/events`, 200],
      ["disconnect", "", `/checks/${id}/events`, ""],
      ["request", "POST", `/checks/${id}/cancel`, 204],
    ]);
  });

  test("a finished check records how it ended", async () => {
    start();
    const id = await startCheck("The Padma Bridge is 6.15 km long");
    await readEvents(id);
    const state = (await (await fetch(`${mock.url}/__mock/checks`, { headers: auth() })).json()) as any;
    expect(state.checks.find((c: any) => c.id === id)).toMatchObject({ scenario: "success", endedWith: "result" });
  });

  test("unknown id → 404 not_found; unknown route → 404", async () => {
    start();
    const res = await fetch(`${mock.url}/checks/c_nope/events`, { headers: auth() });
    expect(res.status).toBe(404);
    expect(((await res.json()) as any).error.code).toBe("not_found");
    expect((await fetch(`${mock.url}/nope`, { headers: auth() })).status).toBe(404);
  });

  test("a check is forgotten after it ends", async () => {
    start({ forgetMs: 10 });
    const id = await startCheck("The Padma Bridge is 6.15 km long");
    await readEvents(id);
    await Bun.sleep(40);
    expect((await fetch(`${mock.url}/checks/${id}/events`, { headers: auth() })).status).toBe(404);
  });
});
