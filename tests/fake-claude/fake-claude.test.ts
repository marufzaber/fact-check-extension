import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FAKE = join(import.meta.dir, "claude");
const FIXTURES = join(import.meta.dir, "fixtures");
const BASE_ARGS = ["-p", "--output-format", "stream-json", "--verbose"];
const tmp = mkdtempSync(join(tmpdir(), "fake-claude-test-"));

type Run = { code: number; lines: any[]; stdout: string; stderr: string };

async function run(args: string[], opts: { env?: Record<string, string>; stdin?: string; cwd?: string } = {}): Promise<Run> {
  const proc = Bun.spawn([FAKE, ...args], {
    env: { PATH: process.env.PATH ?? "", FAKE_CLAUDE_STEP_MS: "0", ...opts.env },
    stdin: opts.stdin === undefined ? "ignore" : new Blob([opts.stdin]),
    stdout: "pipe",
    stderr: "pipe",
    cwd: opts.cwd ?? tmp,
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  const lines = stdout.split("\n").filter((l) => l.trim()).map((l) => {
    try { return JSON.parse(l); } catch { return l; } // non-JSON lines stay strings; stream-json tests reject them
  });
  return { code, lines, stdout, stderr };
}

const fixture = (name: string, prompt = "Check: some claim to check here.", env: Record<string, string> = {}) =>
  run([...BASE_ARGS, prompt], { env: { FAKE_CLAUDE_FIXTURE: name, ...env } });

const fixtureNames = readdirSync(FIXTURES).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
const fixtureFile = (name: string) => JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));

// ---- docs/API.md Result shape (shape only; the server applies rules 1–6) ----
const VERDICTS = ["correct", "incorrect", "partly_correct", "cant_verify_yet", "not_checkable"];
const CONF = ["high", "medium", "low"];
const NCT = ["personal", "opinion", "satire", "prediction"];
const STANCE = ["supports", "contradicts", "context"];
function shapeErrors(r: any): string[] {
  const e: string[] = [];
  if (!r || typeof r !== "object") return ["not an object"];
  if (!VERDICTS.includes(r.overall?.verdict)) e.push("overall.verdict");
  if (!CONF.includes(r.overall?.confidence)) e.push("overall.confidence");
  if (typeof r.overall?.explanation !== "string") e.push("overall.explanation");
  if (!Number.isInteger(r.claimsFound)) e.push("claimsFound");
  if (!Array.isArray(r.claims)) e.push("claims");
  for (const [i, c] of (r.claims ?? []).entries()) {
    if (typeof c.summary !== "string") e.push(`claims[${i}].summary`);
    if (!VERDICTS.includes(c.verdict)) e.push(`claims[${i}].verdict`);
    if (!CONF.includes(c.confidence)) e.push(`claims[${i}].confidence`);
    if (typeof c.reason !== "string") e.push(`claims[${i}].reason`);
    if (c.verdict === "not_checkable" ? !NCT.includes(c.notCheckableType) : c.notCheckableType !== null) e.push(`claims[${i}].notCheckableType`);
    if (!Array.isArray(c.sourceIds)) e.push(`claims[${i}].sourceIds`);
  }
  if (!Array.isArray(r.sources)) e.push("sources");
  for (const [i, s] of (r.sources ?? []).entries()) {
    for (const k of ["id", "url", "siteName", "title"]) if (typeof s[k] !== "string") e.push(`sources[${i}].${k}`);
    if (!(s.publishedAt === null || /^\d{4}-\d{2}-\d{2}$/.test(s.publishedAt))) e.push(`sources[${i}].publishedAt`);
    if (!STANCE.includes(s.stance)) e.push(`sources[${i}].stance`);
  }
  return e;
}

// URLs the run's tool log holds: search result links and successfully fetched pages.
function toolLogUrls(lines: any[]): Set<string> {
  const urls = new Set<string>();
  for (const m of lines) {
    const r = m.type === "user" ? m.tool_use_result : undefined;
    if (!r || typeof r !== "object") continue;
    if (Array.isArray(r.results)) for (const block of r.results) if (typeof block === "object") for (const hit of block.content) urls.add(hit.url);
    if (typeof r.url === "string" && r.code < 400) urls.add(r.url);
  }
  return urls;
}

const parseResultText = (text: string) => JSON.parse(text.replace(/^```json\n/, "").replace(/\n```$/, ""));
const finalMsg = (r: Run) => r.lines.at(-1);

describe("every fixture", () => {
  test("there are fixtures for every case PLAN T0.4 lists", () => {
    for (const n of ["success", "multi-claim", "not-checkable", "plan-limit", "signed-out", "invalid-output", "slow", "invented-source"])
      expect(fixtureNames).toContain(n);
  });

  for (const name of fixtureNames.filter((n) => n !== "slow")) {
    test(`${name}: valid stream-json, starts with init, exits as declared`, async () => {
      const r = await fixture(name);
      const f = fixtureFile(name);
      expect(typeof f.description).toBe("string");
      expect(r.code).toBe(f.exitCode ?? 0);
      for (const m of r.lines) expect(typeof m).toBe("object");
      expect(r.lines[0]).toMatchObject({ type: "system", subtype: "init", cwd: tmp });
      for (const m of r.lines) expect(typeof m.session_id).toBe("string");
      if (name !== "crash") expect(finalMsg(r).type).toBe("result");
    });
  }
});

describe("results", () => {
  const valid = ["success", "success-fenced", "multi-claim", "not-checkable", "mixed", "image", "fetch-error", "disagreement", "invented-source", "too-many-claims"];
  for (const name of valid) {
    test(`${name}: final result text is a Result in the docs/API.md shape`, async () => {
      const r = await fixture(name);
      const res = finalMsg(r);
      expect(res).toMatchObject({ type: "result", subtype: "success", is_error: false });
      expect(shapeErrors(parseResultText(res.result))).toEqual([]);
    });
  }

  for (const name of ["success", "success-fenced", "multi-claim", "not-checkable", "mixed", "image", "fetch-error", "disagreement"]) {
    test(`${name}: every cited URL is in the tool log`, async () => {
      const r = await fixture(name);
      const urls = toolLogUrls(r.lines);
      for (const s of parseResultText(finalMsg(r).result).sources) expect(urls.has(s.url)).toBe(true);
    });
  }

  test("invented-source cites exactly one URL that is not in the tool log", async () => {
    const r = await fixture("invented-source");
    const urls = toolLogUrls(r.lines);
    const missing = parseResultText(finalMsg(r).result).sources.filter((s: any) => !urls.has(s.url));
    expect(missing.map((s: any) => s.url)).toEqual(["https://invented-source.test/great-wall-facts"]);
  });

  test("fetch-error: the 403 page is not in the tool log", async () => {
    const urls = toolLogUrls((await fixture("fetch-error")).lines);
    expect(urls.has("https://blocked.test/page")).toBe(false);
  });

  test("multi-claim: 5 claims, claimsFound 8", async () => {
    const res = parseResultText(finalMsg(await fixture("multi-claim")).result);
    expect(res.claims.length).toBe(5);
    expect(res.claimsFound).toBe(8);
  });

  test("too-many-claims breaks API rule 1 (7 claims)", async () => {
    expect(parseResultText(finalMsg(await fixture("too-many-claims")).result).claims.length).toBe(7);
  });

  test("disagreement: a correct claim with both supports and contradicts (breaks API rule 4)", async () => {
    const res = parseResultText(finalMsg(await fixture("disagreement")).result);
    const stance = Object.fromEntries(res.sources.map((s: any) => [s.id, s.stance]));
    const c = res.claims[0];
    expect(c.verdict).toBe("correct");
    expect(new Set(c.sourceIds.map((id: string) => stance[id]))).toEqual(new Set(["supports", "contradicts"]));
  });

  test("not-checkable makes no tool calls", async () => {
    const r = await fixture("not-checkable");
    expect(r.lines.some((m) => m.type === "assistant" && m.message.content.some((b: any) => b.type === "tool_use"))).toBe(false);
  });

  test("success-fenced wraps the JSON in a ```json fence", async () => {
    expect(finalMsg(await fixture("success-fenced")).result.startsWith("```json\n")).toBe(true);
  });

  test("invalid-output: result text is not JSON", async () => {
    const text = finalMsg(await fixture("invalid-output")).result;
    expect(() => JSON.parse(text)).toThrow();
  });

  test("invalid-shape: JSON with an unknown verdict label", async () => {
    const res = JSON.parse(finalMsg(await fixture("invalid-shape")).result);
    expect(shapeErrors(res)).toContain("overall.verdict");
  });

  test("--json-schema adds structured_output to the result message", async () => {
    const r = await run([...BASE_ARGS, "--json-schema", "{}", "claim text"], { env: { FAKE_CLAUDE_FIXTURE: "success" } });
    expect(shapeErrors(finalMsg(r).structured_output)).toEqual([]);
    const plain = await fixture("success");
    expect(finalMsg(plain).structured_output).toBeUndefined();
  });
});

describe("tool events", () => {
  test("WebSearch and WebFetch look like Claude Code's tool_use / tool_result pairs", async () => {
    const r = await fixture("success");
    const uses = r.lines.filter((m) => m.type === "assistant").flatMap((m) => m.message.content).filter((b: any) => b.type === "tool_use");
    expect(uses.map((u: any) => u.name)).toEqual(["WebSearch", "WebFetch"]);
    expect(uses[0].input).toEqual({ query: "largest country by area", mode: "standard" });
    expect(typeof uses[1].input.url).toBe("string");
    const results = r.lines.filter((m) => m.type === "user");
    expect(results.map((m) => m.message.content[0].tool_use_id)).toEqual(uses.map((u: any) => u.id));
    expect(results[0].message.content[0].content).toStartWith('Web search results for query: "largest country by area"');
    expect(results[1].tool_use_result).toMatchObject({ code: 200, url: uses[1].input.url });
  });

  test("image: Read is called on the image path found in the prompt", async () => {
    const r = await fixture("image", "Check the claims in the image at /tmp/fc-check-abc/image.png please");
    const read = r.lines.flatMap((m) => (m.type === "assistant" ? m.message.content : [])).find((b: any) => b.name === "Read");
    expect(read.input).toEqual({ file_path: "/tmp/fc-check-abc/image.png" });
  });

  test("--tools and --model show up in the init message", async () => {
    const r = await run([...BASE_ARGS, "--model", "sonnet", "--tools", "WebSearch,WebFetch,Read", "--", "claim"], { env: { FAKE_CLAUDE_FIXTURE: "success" } });
    expect(r.lines[0]).toMatchObject({ tools: ["WebSearch", "WebFetch", "Read"], model: "claude-sonnet-5-5" });
  });
});

describe("aligned with the real recordings (tests/fixtures/real/)", () => {
  const REAL = join(import.meta.dir, "..", "fixtures", "real");
  const realLines = readdirSync(REAL).filter((f) => f.endsWith(".jsonl"))
    .flatMap((f) => readFileSync(join(REAL, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
  const kind = (m: any): string => {
    if (m.type === "system") return `system/${m.subtype}`;
    if (m.type === "assistant") return `assistant/${m.message.content[0]?.type}`;
    if (m.type === "user") {
      const r = m.tool_use_result;
      if (r && typeof r === "object") return `user/${r.type === "image" ? "image" : "query" in r ? "search" : "code" in r ? "fetch" : "other"}`;
      return "user/error";
    }
    return m.type;
  };
  const realKeys = new Map<string, Set<string>>();
  for (const m of realLines) {
    const k = kind(m);
    realKeys.set(k, new Set([...(realKeys.get(k) ?? []), ...Object.keys(m)]));
  }

  test("there are real recordings to compare with", () => {
    expect(realLines.length).toBeGreaterThan(10);
    for (const k of ["system/init", "assistant/tool_use", "assistant/text", "user/search", "user/fetch", "user/image", "result", "rate_limit_event"])
      expect(realKeys.has(k)).toBe(true);
  });

  test("every message the fake writes uses only top-level fields real Claude Code writes for that kind", async () => {
    const cwd = mkdtempSync(join(tmp, "parity-"));
    writeFileSync(join(cwd, "image.png"), PNG_1x1);
    const runs = await Promise.all(["success", "multi-claim", "mixed", "image", "fetch-error", "plan-limit", "signed-out"]
      .map((n) => run([...BASE_ARGS, "--restricted", "claim"], { env: { FAKE_CLAUDE_FIXTURE: n }, cwd })));
    const extra: string[] = [];
    for (const m of runs.flatMap((r) => r.lines)) {
      const known = realKeys.get(kind(m));
      if (!known) continue; // kinds no recording has yet (plan limit, signed out): best guesses, see README
      for (const key of Object.keys(m)) if (!known.has(key) && key !== "error") extra.push(`${kind(m)}.${key}`);
    }
    expect([...new Set(extra)]).toEqual([]);
  });

  test("real recordings replay through the fake unchanged", async () => {
    for (const f of readdirSync(REAL).filter((f) => f.endsWith(".jsonl"))) {
      const r = await run([...BASE_ARGS, "claim"], { env: { FAKE_CLAUDE_FIXTURE: join(REAL, f) } });
      const expected = readFileSync(join(REAL, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
      expect(r.lines).toEqual(expected);
    }
  });

  test("like the recordings: one rate_limit_event with status allowed in a normal run", async () => {
    for (const n of ["success", "not-checkable", "multi-claim"]) {
      const events = (await fixture(n)).lines.filter((m) => m.type === "rate_limit_event");
      expect(events.map((e) => e.rate_limit_info.status)).toEqual(["allowed"]);
    }
  });

  test("like the recordings: parallel searches send every tool_use first, answers come back out of order", async () => {
    const r = await fixture("multi-claim");
    const firstResult = r.lines.findIndex((m) => m.type === "user");
    const useIds = r.lines.slice(0, firstResult).filter((m) => m.type === "assistant" && m.message.content[0].type === "tool_use").map((m) => m.message.content[0].id);
    const resultIds = r.lines.filter((m) => m.type === "user").map((m) => m.message.content[0].tool_use_id);
    expect(useIds.length).toBe(5);
    expect(new Set(resultIds)).toEqual(new Set(useIds));
    expect(resultIds).not.toEqual(useIds);
  });

  test("like the recordings: thinking blocks appear", async () => {
    const r = await fixture("success");
    expect(r.lines.some((m) => m.type === "assistant" && m.message.content[0].type === "thinking")).toBe(true);
  });
});

// A valid 1×1 PNG.
const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

describe("Read of the check's image", () => {
  const readResult = (r: Run) => r.lines.find((m) => m.type === "user");

  test("reads the image in the working folder and returns it as base64, as real Claude Code does", async () => {
    const cwd = mkdtempSync(join(tmp, "img-"));
    writeFileSync(join(cwd, "image.png"), PNG_1x1);
    const r = await run([...BASE_ARGS, "--restricted", "Check the image ./image.png"], { env: { FAKE_CLAUDE_FIXTURE: "image" }, cwd });
    const res = readResult(r);
    expect(res.message.content[0].content[0]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/png", data: PNG_1x1.toString("base64") } });
    expect(res.tool_use_result.file).toMatchObject({ type: "image/png", originalSize: PNG_1x1.length, dimensions: { originalWidth: 1, originalHeight: 1 } });
  });

  test("finds the image in the working folder when the prompt names none", async () => {
    const cwd = mkdtempSync(join(tmp, "img-"));
    writeFileSync(join(cwd, "image.webp"), "not really webp");
    const r = await run([...BASE_ARGS, "claim"], { env: { FAKE_CLAUDE_FIXTURE: "image" }, cwd });
    expect(readResult(r).tool_use_result.file.type).toBe("image/webp");
  });

  test("a missing image gives a tool error", async () => {
    const r = await run([...BASE_ARGS, "claim"], { env: { FAKE_CLAUDE_FIXTURE: "image" }, cwd: mkdtempSync(join(tmp, "img-")) });
    expect(readResult(r).message.content[0]).toMatchObject({ is_error: true, content: "File does not exist." });
  });

  test("with --restricted, an image outside the working folder is refused (permission_denied)", async () => {
    const outside = mkdtempSync(join(tmp, "outside-"));
    writeFileSync(join(outside, "image.png"), PNG_1x1);
    const cwd = mkdtempSync(join(tmp, "img-"));
    const r = await run([...BASE_ARGS, "--restricted", `look at ${join(outside, "image.png")}`], { env: { FAKE_CLAUDE_FIXTURE: "image" }, cwd });
    expect(r.lines.find((m) => m.type === "system" && m.subtype === "permission_denied")).toMatchObject({ tool_name: "Read" });
    expect(readResult(r).message.content[0].content).toContain("--restricted confines the file tools");
    expect(r.lines.at(-1).permission_denials.length).toBe(1);
  });

  test("without --restricted the same read succeeds (so the server must pass --restricted)", async () => {
    const outside = mkdtempSync(join(tmp, "outside-"));
    writeFileSync(join(outside, "image.png"), PNG_1x1);
    const r = await run([...BASE_ARGS, `look at ${join(outside, "image.png")}`], { env: { FAKE_CLAUDE_FIXTURE: "image" }, cwd: mkdtempSync(join(tmp, "img-")) });
    expect(readResult(r).tool_use_result.type).toBe("image");
  });
});

describe("errors", () => {
  test("plan-limit: rate_limit_event with resetsAt, rate_limit assistant error, error result, exit 1", async () => {
    const r = await fixture("plan-limit");
    expect(r.code).toBe(1);
    expect(r.lines.find((m) => m.type === "rate_limit_event").rate_limit_info).toMatchObject({ status: "rejected", resetsAt: 1795874400 });
    expect(r.lines.find((m) => m.type === "assistant")).toMatchObject({ error: "rate_limit" });
    expect(finalMsg(r)).toMatchObject({ type: "result", is_error: true, api_error_status: 429 });
  });

  test("plan-limit-soon resets an hour from now (\"+3600\"), so it never goes stale", async () => {
    const r = await fixture("plan-limit-soon");
    expect(r.code).toBe(1);
    const info = r.lines.find((m) => m.type === "rate_limit_event").rate_limit_info;
    expect(info.status).toBe("rejected");
    expect(Math.abs(info.resetsAt - (Math.floor(Date.now() / 1000) + 3600))).toBeLessThan(10);
  });

  test("plan-limit-no-reset has no resetsAt", async () => {
    const r = await fixture("plan-limit-no-reset");
    expect(r.lines.find((m) => m.type === "rate_limit_event").rate_limit_info.resetsAt).toBeUndefined();
  });

  for (const name of ["signed-out", "signed-out-expired"]) {
    test(`${name}: authentication_failed, error result, exit 1`, async () => {
      const r = await fixture(name);
      expect(r.code).toBe(1);
      expect(r.lines.find((m) => m.type === "assistant")).toMatchObject({ error: "authentication_failed" });
      expect(finalMsg(r)).toMatchObject({ is_error: true, api_error_status: 401 });
    });
  }

  test("crash: stderr message, exit 1, no result", async () => {
    const r = await fixture("crash");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Error:");
    expect(r.lines.some((m) => m.type === "result")).toBe(false);
  });
});

describe("slow (hangs until killed)", () => {
  async function startSlow(env: Record<string, string> = {}) {
    const log = join(mkdtempSync(join(tmp, "slow-")), "log.jsonl");
    const proc = Bun.spawn([FAKE, ...BASE_ARGS, "slow claim"], {
      env: { PATH: process.env.PATH ?? "", FAKE_CLAUDE_STEP_MS: "0", FAKE_CLAUDE_FIXTURE: "slow", FAKE_CLAUDE_LOG: log, ...env },
      stdin: "ignore", stdout: "pipe", stderr: "pipe", cwd: tmp,
    });
    await Bun.sleep(400);
    return { proc, log };
  }

  test("is still running after its search, and exits on SIGTERM", async () => {
    const { proc, log } = await startSlow();
    expect(proc.exitCode).toBeNull();
    proc.kill("SIGTERM");
    expect(await proc.exited).toBe(143);
    const out = await new Response(proc.stdout).text();
    expect(out).toContain('"name":"WebSearch"');
    expect(out).not.toContain('"type":"result"');
    expect(readFileSync(log, "utf8")).toContain('"signal":"SIGTERM"');
  });

  test("with FAKE_CLAUDE_IGNORE_SIGTERM=1 survives SIGTERM; SIGKILL stops it", async () => {
    const { proc } = await startSlow({ FAKE_CLAUDE_IGNORE_SIGTERM: "1" });
    proc.kill("SIGTERM");
    await Bun.sleep(300);
    expect(proc.exitCode).toBeNull();
    proc.kill("SIGKILL");
    await proc.exited;
    expect(proc.signalCode).toBe("SIGKILL");
  });
});

describe("fixture choice, invocation log", () => {
  const logFile = () => join(mkdtempSync(join(tmp, "log-")), "log.jsonl");
  const starts = (log: string) => readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.event === "start");

  test("a comma list is a sequence by invocation; the last entry repeats (#32 retry)", async () => {
    const log = logFile();
    const env = { FAKE_CLAUDE_FIXTURE: "invalid-output,success", FAKE_CLAUDE_LOG: log };
    const kinds: boolean[] = [];
    for (let i = 0; i < 3; i++) kinds.push((await run([...BASE_ARGS, "claim"], { env })).lines.at(-1).result.startsWith("{"));
    expect(kinds).toEqual([false, true, true]);
    expect(starts(log).map((e) => [e.index, e.fixture])).toEqual([[0, "invalid-output"], [1, "success"], [2, "success"]]);
  });

  test("a sequence without a log or state dir fails clearly", async () => {
    const r = await run([...BASE_ARGS, "claim"], { env: { FAKE_CLAUDE_FIXTURE: "invalid-output,success" } });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("FAKE_CLAUDE_LOG");
  });

  test("concurrent invocations get distinct indexes", async () => {
    const log = logFile();
    await Promise.all([0, 1, 2, 3].map(() => fixture("success", "claim", { FAKE_CLAUDE_LOG: log })));
    expect(starts(log).map((e) => e.index).sort()).toEqual([0, 1, 2, 3]);
  });

  test("a fake-fixture:<name> marker in the prompt wins over FAKE_CLAUDE_FIXTURE", async () => {
    const r = await fixture("success", "I ate rice this morning fake-fixture:not-checkable");
    expect(parseResultText(finalMsg(r).result).overall.verdict).toBe("not_checkable");
  });

  test("an unknown fixture fails with exit 2", async () => {
    const r = await fixture("no-such-fixture");
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("no fixture 'no-such-fixture'");
  });

  test("the log records argv, cwd, prompt, stdin and env var names but never env values", async () => {
    const log = logFile();
    const secret = "fc_test_value_that_must_not_be_logged";
    const r = await run([...BASE_ARGS, "--tools", "WebSearch", "--", "the claim"], {
      env: { FAKE_CLAUDE_LOG: log, FC_ACCESS_KEY: secret }, stdin: "",
    });
    expect(r.code).toBe(0);
    const raw = readFileSync(log, "utf8");
    expect(raw).not.toContain(secret);
    const [s] = starts(log);
    expect(s).toMatchObject({ argv: [...BASE_ARGS, "--tools", "WebSearch", "--", "the claim"], cwd: tmp, promptArg: "the claim", fixture: "success" });
    expect(s.envNames).toContain("FC_ACCESS_KEY");
    expect(raw).toContain('"event":"exit"');
  });

  test("prompt on stdin is read to EOF and logged", async () => {
    const log = logFile();
    const r = await run(BASE_ARGS, { env: { FAKE_CLAUDE_LOG: log }, stdin: "claim from stdin" });
    expect(r.code).toBe(0);
    expect(starts(log)[0]).toMatchObject({ promptArg: null, stdin: "claim from stdin" });
  });

  test("--input-format stream-json reads the prompt from user messages", async () => {
    const msg = JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: "x fake-fixture:mixed" }] } });
    const r = await run([...BASE_ARGS, "--input-format", "stream-json"], { stdin: msg + "\n" });
    expect(parseResultText(finalMsg(r).result).claims.length).toBe(2);
  });

  test("raw .jsonl recordings replay line by line", async () => {
    const rec = join(mkdtempSync(join(tmp, "rec-")), "rec.jsonl");
    writeFileSync(rec, '{"type":"system","subtype":"init","session_id":"s"}\n{"type":"result","subtype":"success","is_error":false,"result":"hi","session_id":"s"}\n');
    const r = await fixture(rec);
    expect(r.lines.map((m) => m.type)).toEqual(["system", "result"]);
  });
});

describe("command line, like the real claude", () => {
  // The exact flags from docs/SPIKE-T0.1.md ("Exact flags (for T1.2)"), prompt on stdin.
  const SPIKE_FLAGS = [
    "-p", "--output-format", "stream-json", "--verbose", "--model", "sonnet", "--restricted", "--safe-mode",
    "--tools", "WebSearch,WebFetch,Read", "--allowedTools", "WebSearch,WebFetch,Read", "--strict-mcp-config",
    "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence", "--no-chrome",
    "--permission-mode", "dontAsk", "--permission-prompts", "none",
  ];

  test("accepts the spike's exact production flags with the prompt on stdin", async () => {
    const r = await run(SPIKE_FLAGS, { env: { FAKE_CLAUDE_FIXTURE: "success" }, stdin: "Russia is the largest country by area." });
    expect(r.code).toBe(0);
    expect(r.lines[0]).toMatchObject({ tools: ["WebSearch", "WebFetch", "Read"], permissionMode: "dontAsk", model: "claude-sonnet-5-5" });
  });

  test("stream-json without --verbose fails like real Claude Code", async () => {
    const r = await run(["-p", "--output-format", "stream-json", "claim"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("requires --verbose");
  });

  test("an unknown option fails", async () => {
    const r = await run([...BASE_ARGS, "--no-such-flag", "claim"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("unknown option '--no-such-flag'");
  });

  test("a prompt argument starting with '-' is read as an option (why the prompt belongs on stdin, Q9)", async () => {
    const r = await run([...BASE_ARGS, "--dangerously-skip-permissions-please"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("unknown option");
  });

  test("a variadic --tools swallows a following prompt argument", async () => {
    const r = await run([...BASE_ARGS, "--tools", "WebSearch", "the claim"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Input must be provided");
  });

  test("no prompt at all fails", async () => {
    const r = await run(BASE_ARGS, { stdin: "" });
    expect(r.code).toBe(1);
  });

  test("only -p with stream-json output is supported", async () => {
    expect((await run(["claim"])).code).toBe(2);
    expect((await run(["-p", "--output-format", "json", "claim"])).code).toBe(2);
  });

  test("--version", async () => {
    expect((await run(["--version"])).stdout).toMatch(/^\d+\.\d+\.\d+ \(Claude Code\)\n$/);
  });

  test("auth status: signed in by default, signed out with FAKE_CLAUDE_AUTH=signed_out", async () => {
    const ok = await run(["auth", "status", "--json"]);
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.stdout).loggedIn).toBe(true);
    const out = await run(["auth", "status"], { env: { FAKE_CLAUDE_AUTH: "signed_out" } });
    expect(out.code).toBe(0); // like the real one: the answer is in loggedIn, not the exit code
    expect(JSON.parse(out.stdout).loggedIn).toBe(false);
  });
});
