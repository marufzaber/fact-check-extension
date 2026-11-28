// Live-suite helpers: the REAL server (server/src/main.ts) with REAL Claude Code,
// on Owner's plan. Only `make live` runs this (never CI). QA, PLAN T3.2.
//
// Claude Code runs unmodified. CLAUDE_PATH points at a small recorder script
// that `exec`s the installed claude and copies its stdin and stdout to a temp
// folder, so the tests can see the real tool log (which searches ran, which
// pages were opened) without trusting the server's own parsing. The recordings
// stay in /tmp; never commit them (they are unscrubbed).
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
  stop(): Promise<string>;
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
case "$1" in -p) ;; *) exec ${JSON.stringify(REAL_CLAUDE)} "$@" ;; esac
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

  return {
    url,
    claudeRuns: () => readRuns().length,
    async check(name, body, match) {
      // Worst case this check starts 2 runs (one retry). Refuse before going over.
      if (readRuns().length + 2 > MAX_CLAUDE_RUNS) throw new Error(`live budget: over ${MAX_CLAUDE_RUNS} Claude Code runs`);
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
      return {
        name,
        status: res.status,
        events,
        result: last?.event === "result" ? last.data : undefined,
        error: last?.event === "error" ? last.data : undefined,
        seconds: (Date.now() - t0) / 1000,
        log: logLines.filter((l) => l.includes(`check=${id} `)),
        runs: readRuns().filter((r) => match(r.stdin)),
      };
    },
    async stop() {
      proc.kill();
      await proc.exited;
      await ready.catch(() => {});
      // The server never logs the key, but make sure before anything prints this.
      return logLines.join("\n").split(key).join("[key]");
    },
  };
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

export function sentences(s: string): number {
  // "6.15 km", "U.S." and "e.g." don't end a sentence: a stop needs a space and a capital or digit after it.
  return s.trim().split(/(?<=[.!?])\s+(?=[A-Z0-9“"(])/).filter((x) => x.trim()).length;
}

export const VERDICTS: Verdict[] = ["correct", "incorrect", "partly_correct", "cant_verify_yet", "not_checkable"];

export function sourcesOf(r: Result, c: Claim): Source[] {
  return c.sourceIds.map((id) => r.sources.find((s) => s.id === id)).filter((s): s is Source => !!s);
}

export function textBody(text: string, pageUrl = "https://example.org/post", pageTitle = "A post"): Record<string, unknown> {
  return { kind: "text", text, pageUrl, pageTitle, checkedAt: new Date().toISOString() };
}
