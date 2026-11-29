// Runs checks: one Claude Code process per check (plus one retry), live progress,
// the 120 s budget, cancel, the 3-check limit, and the event history that every
// subscriber gets replayed (docs/API.md). Nothing is written to disk except the
// check's own temporary folder, which is removed when its process has exited.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeArgs, type ClaudeVariant } from "./claude-args.ts";
import { claudeEnv } from "./claude-env.ts";
import { errorResponse } from "./errors.ts";
import { checkMessage, IMAGE_FILE_EXT, SYSTEM_PROMPT } from "./prompt.ts";
import { processReply } from "./result.ts";
import { ClaudeStream, type Progress, type RunOutcome } from "./stream.ts";
import { RunTiming } from "./timing.ts";
import type { CheckInput } from "./validate.ts";

export type StreamErrorCode = "timeout" | "plan_limit" | "claude_signed_out" | "bad_model_output" | "cancelled" | "internal";

export const MESSAGES: Record<StreamErrorCode, string> = {
  timeout: "This check took too long — try a shorter selection",
  plan_limit: "Your Claude plan limit is reached — try again later",
  claude_signed_out: "The server's Claude sign-in needs renewing",
  bad_model_output: "Something went wrong — try again",
  cancelled: "Cancelled",
  internal: "Something went wrong on the server — try again",
};

/** SPEC #30, server side. The extension shows the time in the user's own zone from `resetsAt`. */
export function planLimitMessage(resetsAt: string): string {
  const d = new Date(resetsAt);
  const hhmm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  return `Your Claude plan limit is reached — resets at ${hhmm} UTC`;
}

/** `notes`: fixed, content-free markers the runner logs with the check id (never page text). */
export type ProcessResult = { ok: true; result: unknown; notes?: string[] } | { ok: false; reason: string };
/** Turns Claude's final text into a result (default: result.ts, the API.md rules). */
export type ResultProcessor = (text: string, toolLog: ReadonlySet<string>) => ProcessResult;

export interface CheckRunnerOptions {
  claudePath: string;
  claudeConfigDir: string;
  /** Egress proxy URL every Claude Code connection must use (#28). */
  proxyUrl?: string;
  timeoutMs?: number;
  maxRunning?: number;
  /** How long a finished check's events stay available for replay. */
  forgetMs?: number;
  /** A check nobody listens to within this time is cancelled. */
  noStreamMs?: number;
  /** SIGTERM first; SIGKILL if the process is still there after this. */
  killGraceMs?: number;
  /**
   * After a result sent early, how long Claude Code may take to exit by itself before it gets SIGTERM.
   * Its own shutdown may write state into the sign-in folder; cutting that short on every check could
   * sign the server out (SWE One, #72).
   */
  exitBackstopMs?: number;
  heartbeatMs?: number;
  /** Extra environment for Claude Code processes (tests choose fake-Claude fixtures this way). */
  extraEnv?: Record<string, string>;
  processResult?: ResultProcessor;
  log?: (line: string) => void;
  /** Called when a run finds Claude Code signed out (so /health stops caching "ready"). */
  onSignedOut?: () => void;
  /** Called when a run gets an answer from Claude, i.e. the sign-in works. */
  onSignedIn?: () => void;
  /** Clock, for judging reset times; tests only. */
  now?: () => number;
  /** Speed-benchmark knobs (config.variant). Default: today's command line and prompt. */
  variant?: ClaudeVariant;
}

interface StoredEvent {
  event: "progress" | "result" | "error";
  data: unknown;
}

interface Subscriber {
  send: (chunk: string) => void;
  close: () => void;
}

interface Check {
  id: string;
  input: CheckInput;
  dir: string;
  message: string;
  events: StoredEvent[];
  subscribers: Set<Subscriber>;
  everSubscribed: boolean;
  ended: boolean;
  proc: ReturnType<typeof Bun.spawn> | null;
  attempts: number;
  /** Slot and folder released (release() runs once). */
  released: boolean;
  toolLog: Set<string>;
  startedAt: number;
  timers: ReturnType<typeof setTimeout>[];
}

const encoder = new TextEncoder();

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `c_${Buffer.from(bytes).toString("base64url")}`;
}

function sse(e: StoredEvent): string {
  return `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`;
}

export class CheckRunner {
  private checks = new Map<string, Check>();
  /** Checks holding one of the slots: until they end AND their process has exited (#33). */
  private active = new Set<string>();
  private o: Required<Omit<CheckRunnerOptions, "proxyUrl" | "extraEnv" | "onSignedOut" | "onSignedIn" | "variant">> &
    Pick<CheckRunnerOptions, "proxyUrl" | "extraEnv" | "onSignedOut" | "onSignedIn">;
  /** Built once: the same argv for every run. */
  private readonly args: string[];

  constructor(opts: CheckRunnerOptions) {
    this.o = {
      timeoutMs: 120_000,
      maxRunning: 3,
      forgetMs: 10 * 60_000,
      noStreamMs: 30_000,
      killGraceMs: 2_000,
      exitBackstopMs: 5_000,
      heartbeatMs: 15_000,
      processResult: processReply,
      log: (line) => console.log(line),
      now: Date.now,
      ...opts,
    };
    this.args = claudeArgs(SYSTEM_PROMPT, opts.variant);
  }

  get runningCount(): number {
    return this.active.size;
  }

  /** POST /checks after validation. */
  start = async (input: CheckInput): Promise<Response> => {
    if (this.active.size >= this.o.maxRunning) {
      return errorResponse(429, "too_many_running", "3 checks are already running — wait for one to finish");
    }
    const id = newId();
    const dir = mkdtempSync(join(tmpdir(), "fc-check-"));
    let imageFile: string | undefined;
    if (input.kind === "image") {
      imageFile = join(dir, `image.${IMAGE_FILE_EXT[input.image.mediaType]}`);
      writeFileSync(imageFile, input.image.bytes);
    }
    const check: Check = {
      id,
      input,
      dir,
      message: checkMessage(input, imageFile),
      events: [],
      subscribers: new Set(),
      everSubscribed: false,
      ended: false,
      proc: null,
      attempts: 0,
      released: false,
      toolLog: new Set(),
      startedAt: Date.now(),
      timers: [],
    };
    this.checks.set(id, check);
    this.active.add(id);
    this.o.log(`check=${id} start kind=${input.kind}`);
    this.emit(check, { event: "progress", data: { step: "finding_claims", detail: "Finding claims" } });
    check.timers.push(setTimeout(() => this.fail(check, "timeout"), this.o.timeoutMs));
    check.timers.push(
      setTimeout(() => {
        if (!check.everSubscribed) this.fail(check, "cancelled", "no stream connected");
      }, this.o.noStreamMs),
    );
    this.runAttempt(check);
    return Response.json({ checkId: id }, { status: 202 });
  };

  /** POST /checks/:id/cancel. False when the id is unknown. */
  cancel(id: string): boolean {
    const check = this.checks.get(id);
    if (!check) return false;
    this.fail(check, "cancelled", "cancelled by client");
    return true;
  }

  /** GET /checks/:id/events, or null when the id is unknown or forgotten. */
  subscribe(id: string): ReadableStream<Uint8Array> | null {
    const check = this.checks.get(id);
    if (!check) return null;
    let sub: Subscriber | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
    };
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        for (const e of check.events) controller.enqueue(encoder.encode(sse(e)));
        if (check.ended) {
          controller.close();
          return;
        }
        check.everSubscribed = true;
        sub = {
          send: (chunk) => controller.enqueue(encoder.encode(chunk)),
          close: () => {
            stop();
            controller.close();
          },
        };
        check.subscribers.add(sub);
        heartbeat = setInterval(() => sub?.send(": ping\n\n"), this.o.heartbeatMs);
      },
      cancel: () => {
        // The client went away. If nobody else is listening, stop the check (#22).
        stop();
        if (sub) check.subscribers.delete(sub);
        if (!check.ended && check.subscribers.size === 0) this.fail(check, "cancelled", "stream closed");
      },
    });
  }

  private emit(check: Check, e: StoredEvent): void {
    check.events.push(e);
    const chunk = sse(e);
    for (const s of check.subscribers) s.send(chunk);
  }

  private runAttempt(check: Check): void {
    check.attempts += 1;
    const stream = new ClaudeStream();
    const timing = new RunTiming(performance.now());
    let proc: ReturnType<typeof Bun.spawn>;
    try {
      proc = Bun.spawn([this.o.claudePath, ...this.args], {
        cwd: check.dir,
        env: { ...claudeEnv({ claudeConfigDir: this.o.claudeConfigDir }, process.env, this.o.proxyUrl), ...this.o.extraEnv },
        stdin: new Blob([check.message]),
        stdout: "pipe",
        stderr: "ignore",
      });
    } catch {
      this.o.log(`check=${check.id} spawn failed`);
      this.fail(check, "internal", "spawn failed");
      this.release(check);
      return;
    }
    check.proc = proc;
    void this.pump(check, proc, stream, timing);
  }

  private async pump(check: Check, proc: ReturnType<typeof Bun.spawn>, stream: ClaudeStream, timing: RunTiming): Promise<void> {
    const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let logged = 0;
    let finishedEarly = false;
    const handleLine = (line: string) => {
      if (!line.trim()) return;
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        return; // not a stream message; never logged (it could hold page content)
      }
      timing.push(msg);
      const steps: Progress[] = stream.push(msg);
      for (; logged < stream.toolCalls.length; logged++) {
        const c = stream.toolCalls[logged];
        if (!c) continue;
        this.o.log(`check=${check.id} tool=${c.tool}${c.host ? ` host=${c.host}` : ""}`);
      }
      if (!check.ended) for (const p of steps) this.emit(check, { event: "progress", data: p });
      if (!check.ended && (msg as { type?: unknown }).type === "result") finishedEarly = this.earlyResult(check, stream, timing);
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) !== -1) {
          handleLine(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
        }
      }
      handleLine(buf);
    } catch {
      // the process was killed mid-read
    }
    const code = await proc.exited;
    if (check.proc === proc) check.proc = null;
    for (const url of stream.toolLog) check.toolLog.add(url);
    if (check.ended) {
      if (!finishedEarly) this.logTiming(check, timing);
      this.release(check);
      return;
    }
    this.finishAttempt(check, stream.outcome(code, this.o.now()), timing);
  }

  /**
   * Acts on a valid result as soon as Claude Code sends it, instead of waiting ~0.5 s for it to exit.
   * The process then exits by itself (SIGTERM only after exitBackstopMs); the folder is removed when it has gone. Anything else (an error,
   * a plan limit, output to retry) still waits for the exit, as before.
   */
  private earlyResult(check: Check, stream: ClaudeStream, timing: RunTiming): boolean {
    const outcome = stream.outcome(null, this.o.now());
    if (outcome.kind !== "ok") return false;
    for (const url of stream.toolLog) check.toolLog.add(url);
    const t0 = performance.now();
    let r: ProcessResult;
    try {
      r = this.o.processResult(outcome.text, check.toolLog);
    } catch {
      return false;
    }
    if (!r.ok) return false;
    this.o.onSignedIn?.();
    this.logTiming(check, timing, performance.now() - t0);
    this.logNotes(check, r.notes);
    this.end(check, { event: "result", data: r.result }, "result", true);
    // Its work is done and it exits by itself (end() stops it only after the backstop), so the slot is free now: a
    // check started right after this result must not get "3 checks are already running". Cancel,
    // timeout and failures keep their slot until the process has gone (#33). The folder still waits.
    this.active.delete(check.id);
    return true;
  }

  /** A processor's notes (#8 trim: explanation_trimmed=1). Only key=number markers, so no page text reaches the log. */
  private logNotes(check: Check, notes: string[] | undefined): void {
    const ok = (notes ?? []).filter((n) => /^[a-z_]+=\d+$/.test(n));
    if (ok.length) this.o.log(`check=${check.id} result ${ok.join(" ")}`);
  }

  private logTiming(check: Check, timing: RunTiming, validateMs?: number): void {
    this.o.log(`check=${check.id} timing attempt=${check.attempts} ${timing.fields(validateMs)}`);
  }

  private finishAttempt(check: Check, outcome: RunOutcome, timing: RunTiming): void {
    if (outcome.kind !== "ok") this.logTiming(check, timing);
    const retry = (reason: string) => {
      if (check.attempts < 2) {
        this.o.log(`check=${check.id} retry reason=${JSON.stringify(reason)}`);
        this.runAttempt(check);
      } else {
        this.fail(check, "bad_model_output", reason);
        this.release(check);
      }
    };
    switch (outcome.kind) {
      case "ok": {
        this.o.onSignedIn?.();
        let r: ProcessResult;
        const t0 = performance.now();
        try {
          r = this.o.processResult(outcome.text, check.toolLog);
        } catch {
          this.logTiming(check, timing);
          this.fail(check, "internal", "result processing failed");
          this.release(check);
          return;
        }
        this.logTiming(check, timing, performance.now() - t0);
        if (r.ok) {
          this.logNotes(check, r.notes);
          this.end(check, { event: "result", data: r.result }, "result");
          this.release(check);
        } else retry(r.reason);
        return;
      }
      case "plan_limit":
        this.fail(check, "plan_limit", undefined, outcome.resetsAt);
        this.release(check);
        return;
      case "signed_out":
        this.o.onSignedOut?.();
        this.fail(check, "claude_signed_out");
        this.release(check);
        return;
      case "failed":
        retry(outcome.reason);
        return;
    }
  }

  private fail(check: Check, code: StreamErrorCode, why?: string, resetsAt?: string): void {
    const message = code === "plan_limit" && resetsAt ? planLimitMessage(resetsAt) : MESSAGES[code];
    const data = { code, message, ...(resetsAt ? { resetsAt } : {}) };
    this.end(check, { event: "error", data }, why ? `${code} (${why})` : code);
  }

  /** SIGTERM now, SIGKILL after the grace if it is still there. */
  private stop(check: Check, proc: ReturnType<typeof Bun.spawn>): void {
    proc.kill("SIGTERM");
    const t = setTimeout(() => {
      if (check.proc === proc) proc.kill("SIGKILL");
    }, this.o.killGraceMs);
    void proc.exited.then(() => clearTimeout(t));
  }

  /** `letExit`: the process has sent its result; give it exitBackstopMs to exit by itself first. */
  private end(check: Check, final: StoredEvent, outcome: string, letExit = false): void {
    if (check.ended) return;
    check.ended = true;
    for (const t of check.timers) clearTimeout(t);
    check.timers = [];
    this.emit(check, final);
    for (const s of check.subscribers) s.close();
    check.subscribers.clear();
    this.o.log(`check=${check.id} end outcome=${outcome} attempts=${check.attempts} ms=${Date.now() - check.startedAt}`);
    const proc = check.proc;
    if (proc && letExit) {
      const t = setTimeout(() => {
        if (check.proc === proc) this.stop(check, proc);
      }, this.o.exitBackstopMs);
      t.unref?.(); // never keeps the server alive on its own; cleared when the process exits
      void proc.exited.then(() => clearTimeout(t));
    } else if (proc) this.stop(check, proc);
    setTimeout(() => this.checks.delete(check.id), this.o.forgetMs).unref?.();
  }

  /** Frees the slot and removes the check's folder, once its process is gone. */
  private release(check: Check): void {
    if (check.proc) return; // pump() calls again when the process exits
    if (check.released) return;
    check.released = true;
    this.active.delete(check.id);
    rmSync(check.dir, { recursive: true, force: true });
  }

  /** Stops everything (server shutdown, tests). */
  async shutdown(): Promise<void> {
    const procs: Promise<number>[] = [];
    for (const c of this.checks.values()) {
      const p = c.proc;
      if (p) procs.push(p.exited);
      if (c.ended && p) this.stop(c, p); // finished early, still exiting: don't wait for the backstop
      this.fail(c, "cancelled", "server shutting down");
    }
    await Promise.all(procs);
  }
}
