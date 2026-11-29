// Live-suite helpers: the REAL server (server/src/main.ts) with REAL Claude Code,
// on Owner's plan. Only `make live` runs this (never CI). QA, PLAN T3.2.
//
// Claude Code runs unmodified. CLAUDE_PATH points at a small recorder script
// that `exec`s the installed claude and copies its stdin and stdout to a temp
// folder, so the tests can see the real tool log (which searches ran, which
// pages were opened) without trusting the server's own parsing. The recordings
// stay in /tmp; never commit them (they are unscrubbed).
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { splitSentences } from "../../server/src/sentences.ts";

const REPO = join(import.meta.dir, "../..");
export const REAL_CLAUDE =
  process.env.FC_LIVE_CLAUDE_PATH || "/opt/isomux/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude";
export const CLAUDE_CONFIG_DIR = process.env.FC_LIVE_CLAUDE_CONFIG_DIR || "/home/isomux/.claude";

/** CLAUDE.md: at most 20 real checks per run. Each check may retry once (#32), so
 * the guard counts Claude Code processes, not checks. */
export const MAX_CLAUDE_RUNS = 20;

export type Verdict = "correct" | "incorrect" | "partly_correct" | "cant_verify_yet" | "not_checkable";
export type Claim = {
  summary: string;
  verdict: Verdict;
  confidence: string;
  reason: string;
  notCheckableType: string | null;
  sourceIds: string[];
};
export type Source = { id: string; url: string; siteName: string; title: string; publishedAt: string | null; stance: string };
export type Result = {
  overall: { verdict: Verdict; confidence: string; explanation: string };
  claimsFound: number;
  claims: Claim[];
  sources: Source[];
};
export type SseEvent = { event: string; data: any };

/** One recorded Claude Code process: what went in on stdin, what came out. */
export type Run = { pid: string; stdin: string; lines: any[] };

export type CheckOutcome = {
  name: string;
  status: number;
  events: SseEvent[];
  result?: Result;
  error?: { code: string; message: string };
  seconds: number;
  /** Server log lines for this check id. */
  log: string[];
  /** The Claude Code processes the server started for this check. */
  runs: Run[];
};

export type LiveServer = {
  url: string;
  check(name: string, body: Record<string, unknown>, match: (stdin: string) => boolean): Promise<CheckOutcome>;
  claudeRuns(): number;
  /** Stops the server, kills any Claude Code process still alive (and names it), and
   * deletes the unscrubbed recordings unless FC_LIVE_KEEP=1. */
  stop(): Promise<{ log: string; orphans: number[] }>;
};

export async function startLiveServer(): Promise<LiveServer> {
  const dir = mkdtempSync(join(tmpdir(), "fc-live-"));
  const rec = join(dir, "runs");
  mkdirSync(rec, { mode: 0o700 });
  const wrapper = join(dir, "claude-recorder");
  writeFileSync(
    wrapper,
    `#!/bin/bash
# Records one Claude Code run (stdin, stdout) and runs the installed claude unchanged.
# exec keeps claude as this PID, so the server's SIGTERM/SIGKILL reach it directly.
# Everything but \`claude auth status\` (the /health probe) is recorded, so the budget
# guard over-counts rather than misses a run if the server's argv ever changes.
case "$1" in auth) exec ${JSON.stringify(REAL_CLAUDE)} "$@" ;; esac
exec ${JSON.stringify(REAL_CLAUDE)} "$@" < <(/usr/bin/tee ${JSON.stringify(rec)}/$$.in) > >(/usr/bin/tee ${JSON.stringify(rec)}/$$.out)
`,
  );
  chmodSync(wrapper, 0o700);

  // A fresh random key per run: never the deployed one.
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: process.env.HOME ?? "/home/isomux",
    PORT: "0",
    FC_ACCESS_KEY: key,
    CLAUDE_PATH: wrapper,
    FC_CLAUDE_CONFIG_DIR: CLAUDE_CONFIG_DIR,
    // Speed-benchmark knobs (server/src/config.ts), for `make live` runs that compare variants.
    ...Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[0].startsWith("FC_BENCH_") && e[1] !== undefined)),
  };
  const proc = Bun.spawn(["bun", "server/src/main.ts"], { cwd: REPO, env, stdout: "pipe", stderr: "pipe" });
  const logLines: string[] = [];
  let port = 0;
  const ready = (async () => {
    const reader = proc.stdout.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        logLines.push(line);
        const m = /listening on port (\d+)/.exec(line);
        if (m) port = Number(m[1]);
      }
    }
  })();
  for (let i = 0; i < 100 && !port; i++) await Bun.sleep(100);
  if (!port) {
    proc.kill();
    throw new Error("live server didn't start: " + (await new Response(proc.stderr).text()));
  }
  const url = `http://127.0.0.1:${port}`;
  const H = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

  const readRuns = (): Run[] =>
    readdirSync(rec)
      .filter((f) => f.endsWith(".in"))
      .map((f) => {
        const pid = f.slice(0, -3);
        let out = "";
        try {
          out = readFileSync(join(rec, `${pid}.out`), "utf8");
        } catch {}
        const lines = out
          .split("\n")
          .filter(Boolean)
          .flatMap((l) => {
            try {
              return [JSON.parse(l)];
            } catch {
              return [];
            }
          });
        return { pid, stdin: readFileSync(join(rec, f), "utf8"), lines };
      });

  // The budget guard fails closed. Each check reserves its worst case (2 runs: one
  // retry, #32) synchronously before its POST, so concurrent checks can't all pass on
  // the same count; and a check that got 202 but whose run the recorder didn't see
  // halts the suite, because a blind guard would stop counting.
  let reserved = 0;
  let halted = "";

  return {
    url,
    claudeRuns: () => readRuns().length,
    async check(name, body, match) {
      if (halted) throw new Error(halted);
      if (readRuns().length + reserved + 2 > MAX_CLAUDE_RUNS) {
        halted = `live budget: another check could go over ${MAX_CLAUDE_RUNS} Claude Code runs`;
        throw new Error(halted);
      }
      reserved += 2;
      try {
        return await runCheck(name, body, match);
      } finally {
        reserved -= 2;
      }
    },
    async stop() {
      proc.kill();
      await proc.exited;
      await ready.catch(() => {});
      // The server has no SIGTERM handler, so a run still going is now an orphan
      // spending plan. Recordings are named by claude's pid (the recorder execs it).
      const orphans = readRuns()
        .map((r) => Number(r.pid))
        .filter((pid) => {
          try {
            process.kill(pid, 0);
          } catch {
            return false;
          }
          // Only if it's still our recorded claude (pids get reused).
          const cmd = Bun.spawnSync(["ps", "-o", "args=", "-p", String(pid)]).stdout.toString();
          if (!cmd.includes(REAL_CLAUDE)) return false;
          process.kill(pid, "SIGKILL");
          return true;
        });
      if (process.env.FC_LIVE_KEEP !== "1") rmSync(dir, { recursive: true, force: true });
      // The server never logs the key, but make sure before anything prints this.
      return { log: logLines.join("\n").split(key).join("[key]"), orphans };
    },
  };

  async function runCheck(
    name: string,
    body: Record<string, unknown>,
    match: (stdin: string) => boolean,
  ): Promise<CheckOutcome> {
    const t0 = Date.now();
    const res = await fetch(`${url}/checks`, { method: "POST", headers: H, body: JSON.stringify(body) });
    const json = (await res.json()) as any;
    if (res.status !== 202) {
      return { name, status: res.status, events: [], error: json.error, seconds: 0, log: [], runs: [] };
    }
    const id = json.checkId as string;
    const stream = await fetch(`${url}/checks/${id}/events`, { headers: H });
    const events = parseSse(await stream.text());
    const last = events.at(-1);
    // Let the recorder's tee flush after claude exits.
    await Bun.sleep(300);
    const runs = readRuns().filter((r) => match(r.stdin));
    if (runs.length === 0) {
      halted = `live budget guard is blind: ${name} got 202 but the recorder saw no Claude Code run for it`;
      throw new Error(halted);
    }
    return {
      name,
      status: res.status,
      events,
      result: last?.event === "result" ? last.data : undefined,
      error: last?.event === "error" ? last.data : undefined,
      seconds: (Date.now() - t0) / 1000,
      log: logLines.filter((l) => l.includes(`check=${id} `)),
      runs,
    };
  }
}

export function parseSse(text: string): SseEvent[] {
  const out: SseEvent[] = [];
  for (const block of text.split("\n\n")) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    if (data.length) out.push({ event, data: JSON.parse(data.join("\n")) });
  }
  return out;
}

/** Tool calls Claude made in a run, each with whether its result was an error. */
export function toolUses(run: Run): { name: string; input: any; isError: boolean }[] {
  const errors = new Map<string, boolean>();
  for (const l of run.lines) {
    if (l.type !== "user" || !Array.isArray(l.message?.content)) continue;
    for (const c of l.message.content) if (c?.type === "tool_result") errors.set(c.tool_use_id, c.is_error === true);
  }
  return run.lines
    .filter((l) => l.type === "assistant")
    .flatMap((l) => (l.message?.content ?? []).filter((c: any) => c.type === "tool_use"))
    .map((c: any) => ({ name: c.name, input: c.input, isError: errors.get(c.id) ?? false }));
}

/**
 * Every URL the run saw from its tools: WebSearch result links and WebFetch
 * pages (the address asked for and the one finally fetched). Read independently
 * of the server's own parser.
 */
export function toolLogUrls(run: Run): Set<string> {
  const urls = new Set<string>();
  for (const t of toolUses(run)) if (t.name === "WebFetch" && typeof t.input?.url === "string") urls.add(norm(t.input.url));
  for (const l of run.lines) {
    const r = l.type === "user" ? l.tool_use_result : undefined;
    if (!r || typeof r !== "object") continue;
    if (typeof r.url === "string") urls.add(norm(r.url));
    for (const block of Array.isArray(r.results) ? r.results : []) {
      for (const c of Array.isArray(block?.content) ? block.content : []) if (typeof c?.url === "string") urls.add(norm(c.url));
    }
  }
  return urls;
}

/** Lenient URL match: lower-case scheme and host, no fragment, no trailing slash. */
export function norm(u: string): string {
  try {
    const x = new URL(u);
    x.hash = "";
    return x.href.replace(/\/$/, "");
  } catch {
    return u;
  }
}

/** All user-facing text in a result (SPEC #11): explanation, claim summaries and reasons. */
export function userText(r: Result): string[] {
  return [r.overall.explanation, ...r.claims.flatMap((c) => [c.summary, c.reason])];
}

/**
 * Text outside quotation marks. A summary may quote the original words
 * ("the post says “…”"); the English rule is about everything else.
 */
export function unquoted(s: string): string {
  return s.replace(/“[^”]*”|"[^"]*"|‘[^’]*’|«[^»]*»/g, " ");
}

/** Letters from a non-Latin script (Bangla, Arabic, CJK…) outside quotes. */
export function nonLatinLetters(s: string): string[] {
  return [...unquoted(s)].filter((ch) => /\p{L}/u.test(ch) && !/\p{Script=Latin}/u.test(ch));
}

/** #8's sentence count: the same splitter the server trims with (server/src/sentences.ts). */
export function sentences(s: string): number {
  return splitSentences(s).length;
}

/**
 * #8, checked independently of server/src/sentences.ts: since the server trims with that splitter,
 * the 2–4 count can't catch a splitter that cuts mid-sentence. A trimmed (or any) explanation must
 * end at real sentence-final punctuation, not on an abbreviation or an initial. Reasons, or null.
 * Written from scratch here, not copied from the server's list: words that can't end a sentence
 * (titles, "c. 1500", "p. 12"…). Left out because they can end one: "No.", "Inc."/"Ltd."/"Co.",
 * "Jr."/"Sr.", "St." (Main St.), "ft.", "etc.", capital single letters ("vitamin C."), months.
 */
const NOT_A_SENTENCE_END = new Set(
  "mr mrs ms dr prof mt gen lt col sgt capt gov sen rep vs approx ca cf est incl excl esp fl al fig figs vol pp".split(" "),
);
export function brokenEnding(explanation: string): string | null {
  const s = explanation.trim();
  if (!/[.!?…।]["”’)\]]*$/.test(s)) return "doesn't end with . ! ? or …";
  const last = (s.replace(/["”’)\]]+$/, "").split(/\s+/).pop() ?? "").replace(/^["“‘(\[]+/, "");
  if (!/^[A-Za-z]+\.$/.test(last)) return null; // "…km².", "…U.S.", "…?!" and the like are fine
  const word = last.slice(0, -1);
  if (/^[a-z]$/.test(word) || NOT_A_SENTENCE_END.has(word.toLowerCase())) return `ends on the abbreviation "${last}"`;
  return null;
}

/**
 * API.md rule 7 (#42): the overall verdict from the claims, first matching row wins.
 * Written from the table, not copied from the server.
 */
export function expectedOverall(claims: Verdict[]): Verdict {
  const v = claims.filter((x) => x !== "not_checkable");
  if (v.length === 0) return "not_checkable";
  if (v.includes("partly_correct") || (v.includes("correct") && v.includes("incorrect"))) return "partly_correct";
  if (v.includes("incorrect")) return "incorrect";
  if (v.every((x) => x === "correct")) return "correct";
  return "cant_verify_yet";
}

export const VERDICTS: Verdict[] = ["correct", "incorrect", "partly_correct", "cant_verify_yet", "not_checkable"];

export function sourcesOf(r: Result, c: Claim): Source[] {
  return c.sourceIds.map((id) => r.sources.find((s) => s.id === id)).filter((s): s is Source => !!s);
}

export function textBody(text: string, pageUrl = "https://example.org/post", pageTitle = "A post"): Record<string, unknown> {
  return { kind: "text", text, pageUrl, pageTitle, checkedAt: new Date().toISOString() };
}
