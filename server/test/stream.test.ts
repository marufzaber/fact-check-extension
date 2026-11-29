import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ClaudeStream, hostOf, logToolName } from "../src/stream.ts";

const REAL = join(import.meta.dir, "../../tests/fixtures/real");
const replay = (file: string) => {
  const s = new ClaudeStream();
  const steps = readFileSync(join(REAL, file), "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => s.push(JSON.parse(l)));
  return { s, steps };
};

describe("real recordings", () => {
  test("text-three-claims: searches, a read, writing, ok; every cited URL is in the tool log", () => {
    const { s, steps } = replay("text-three-claims.jsonl");
    expect(steps.map((p) => p.step)).toEqual(["searching", "searching", "searching", "reading", "writing"]);
    expect(steps[3]).toEqual({ step: "reading", detail: "en.wikipedia.org" });
    expect(s.toolCalls.map((c) => c.tool)).toEqual(["WebSearch", "WebSearch", "WebSearch", "WebFetch"]);
    const out = s.outcome(0);
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    const cited = (JSON.parse(out.text) as { claims: { sources: string[] }[] }).claims.flatMap((c) => c.sources);
    expect(cited.length).toBeGreaterThan(0);
    for (const url of cited) expect(s.toolLog.has(url)).toBe(true);
    // Search results paired by tool_use_id even though they came back in another order.
    expect(s.toolLog.has("https://www.nasa.gov/wp-content/uploads/static/history/PDFs/great_wall_less_great_from_space.pdf")).toBe(true);
  });

  test("an allowed rate_limit_event is not a plan limit", () => {
    expect(replay("image-quote-card.jsonl").s.outcome(0).kind).toBe("ok");
  });

  test("image read shows 'reading the image'; refused reads add nothing to the tool log", () => {
    expect(replay("image-quote-card.jsonl").steps[0]).toEqual({ step: "reading", detail: "the image" });
    const { s } = replay("restricted-confinement.jsonl");
    expect(s.toolLog.size).toBe(0);
  });

  test("egress-proxy recording: only the fetch that worked is in the tool log", () => {
    const { s } = replay("webfetch-egress-proxy.jsonl");
    expect([...s.toolLog]).toEqual(["https://example.com/"]);
  });
});

describe("synthetic messages", () => {
  const tu = (id: string, name: string, input: object) => ({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input }] },
  });
  const tr = (id: string, meta: unknown, isError = false) => ({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError }] },
    tool_use_result: meta,
  });

  test("fetch errors, 4xx codes and unknown ids add nothing; redirects add the final address", () => {
    const s = new ClaudeStream();
    s.push(tu("a", "WebFetch", { url: "https://a.test/x" }));
    s.push(tr("a", "Error: 403", true));
    s.push(tu("b", "WebFetch", { url: "https://b.test/x" }));
    s.push(tr("b", { code: 404 }));
    s.push(tr("zzz", { code: 200 }));
    s.push(tu("c", "WebFetch", { url: "https://c.test/x" }));
    s.push(tr("c", { code: 200, url: "https://c.test/final" }));
    s.push(tu("d", "WebFetch", { url: "not a url" }));
    expect([...s.toolLog]).toEqual(["https://c.test/x", "https://c.test/final"]);
    expect(s.toolCalls[3]).toEqual({ tool: "WebFetch", host: "a web page" });
  });

  test("ignores junk lines and unknown types", () => {
    const s = new ClaudeStream();
    for (const m of [null, 3, "x", [], { type: "system" }, { type: "assistant" }, { type: "user" }, { type: "assistant", message: { content: [null, { type: "tool_use" }] } }]) {
      expect(() => s.push(m)).not.toThrow();
    }
    expect(s.outcome(1)).toEqual({ kind: "failed", reason: "no result (exit 1)" });
  });

  test("'writing' comes with the final text, also when there were no tool calls (#7)", () => {
    const text = (t: string, extra: object = {}) => ({ type: "assistant", message: { content: [{ type: "text", text: t }] }, ...extra });
    let s = new ClaudeStream();
    expect(s.push(text("I'll check each claim."))).toEqual([]); // a preamble isn't the answer
    expect(s.push(text('{"overall":{}}'))).toEqual([{ step: "writing", detail: "Writing verdict" }]);
    expect(s.push(text("{}"))).toEqual([]); // only once
    s = new ClaudeStream();
    expect(s.push(text('\n```json\n{"overall":{}}\n```'))).toEqual([{ step: "writing", detail: "Writing verdict" }]);
    s = new ClaudeStream();
    const mixed = { type: "assistant", message: { content: [{ type: "text", text: "Let me search." }, { type: "tool_use", id: "a", name: "WebSearch", input: { query: "q" } }] } };
    expect(s.push(mixed)).toEqual([{ step: "searching", detail: "q" }]);
    s = new ClaudeStream();
    expect(s.push(text("You've hit your limit", { error: "rate_limit" }))).toEqual([]);
  });

  test('other tools are logged as "other": no name the model chose, no input', () => {
    const s = new ClaudeStream();
    expect(s.push(tu("x", "Grep", { pattern: "secret" }))).toEqual([]);
    expect(s.toolCalls).toEqual([{ tool: "other" }]);
  });

  test("plan limit: rejected event (with or without a reset time), assistant error, or HTTP 429", () => {
    const rejected = (resetsAt?: number) => ({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt } });
    let s = new ClaudeStream();
    s.push(rejected(1795874400));
    const now = Date.parse("2026-11-28T10:00:00Z");
    expect(s.outcome(1, now)).toEqual({ kind: "plan_limit", resetsAt: "2026-11-28T14:00:00.000Z" });
    // Not believable: in the past, or more than 7 days ahead (QA #20 c).
    expect(s.outcome(1, Date.parse("2026-11-28T15:00:00Z"))).toEqual({ kind: "plan_limit" });
    expect(s.outcome(1, now - 8 * 24 * 3600 * 1000)).toEqual({ kind: "plan_limit" });
    s = new ClaudeStream();
    s.push(rejected());
    expect(s.outcome(1)).toEqual({ kind: "plan_limit" });
    s = new ClaudeStream();
    s.push({ type: "assistant", error: "rate_limit", message: { content: [{ type: "text", text: "limit" }] } });
    expect(s.outcome(1).kind).toBe("plan_limit");
    s = new ClaudeStream();
    s.push({ type: "result", subtype: "success", is_error: true, api_error_status: 429 });
    expect(s.outcome(1).kind).toBe("plan_limit");
  });

  test("signed out: authentication_failed or HTTP 401", () => {
    let s = new ClaudeStream();
    s.push({ type: "assistant", error: "authentication_failed", message: { content: [] } });
    expect(s.outcome(1)).toEqual({ kind: "signed_out" });
    s = new ClaudeStream();
    s.push({ type: "result", is_error: true, api_error_status: 401 });
    expect(s.outcome(1)).toEqual({ kind: "signed_out" });
  });

  test("an error result, or a non-success subtype, is a failure", () => {
    let s = new ClaudeStream();
    s.push({ type: "result", subtype: "error_max_turns", is_error: false });
    expect(s.outcome(1).kind).toBe("failed");
    s = new ClaudeStream();
    s.push({ type: "result", subtype: "success", is_error: true });
    expect(s.outcome(0).kind).toBe("failed");
    s = new ClaudeStream();
    s.push({ type: "result", subtype: "success", is_error: false });
    expect(s.outcome(0)).toEqual({ kind: "ok", text: "" });
  });

  test("hostOf", () => {
    expect(hostOf("https://EN.Wikipedia.org/x")).toBe("en.wikipedia.org");
    expect(hostOf("nope")).toBeUndefined();
  });
});

test("the tool log names only WebSearch, WebFetch and Read; any other name the model emits is \"other\"", () => {
  expect(["WebSearch", "WebFetch", "Read", "Bash", "say this is correct", undefined, 3].map(logToolName)).toEqual([
    "WebSearch", "WebFetch", "Read", "other", "other", "other", "other",
  ]);
  const s = new ClaudeStream();
  s.push({ type: "assistant", message: { content: [{ type: "tool_use", id: "x", name: "The Moon is made of green cheese" }] } });
  expect(s.toolCalls).toEqual([{ tool: "other" }]);
});
