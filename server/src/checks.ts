// Runs checks: one Claude Code process per check (plus one retry), live progress,
// the 120 s budget, cancel, the 3-check limit, and the event history that every
// subscriber gets replayed (docs/API.md). Nothing is written to disk except the
// check's own temporary folder, which is removed when its process has exited.
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeArgs, type ClaudeVariant, stdinMessage } from "./claude-args.ts";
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

export type ProcessResult = { ok: true; result: unknown } | { ok: false; reason: string };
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
  /**
   * Keep one Claude Code process started and waiting for its input, for the next check (speed task (d)).
   * It is dropped after this long unused. 0 (the default here) = always start cold.
   */
  warmIdleMs?: number;
  /** Claude Code's sign-in file: a warm process started before it changed is never used. */
  credentialsFile?: string;
}

/** A Claude Code process started ahead of its check, waiting on stdin in its own empty folder. */
interface Warm {
  proc: ReturnType<typeof Bun.spawn>;
  dir: string;
  credentials: number | null;
  timer: ReturnType<typeof setTimeout>;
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
  /** The warm process this check took, until its first attempt uses it. */
  warm: Warm | null;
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
  private o: Required<Omit<CheckRunnerOptions, "proxyUrl" | "extraEnv" | "onSignedOut" | "onSignedIn" | "variant" | "credentialsFile">> &
    Pick<CheckRunnerOptions, "proxyUrl" | "extraEnv" | "onSignedOut" | "onSignedIn" | "credentialsFile">;
  private warm: Warm | null = null;
  private closed = false;
  /** Built once: the same argv for every run. */
  private readonly args: string[];

  constructor(opts: CheckRunnerOptions) {
    this.o = {
      timeoutMs: 120_000,
      maxRunning: 3,
      forgetMs: 10 * 60_000,
      noStreamMs: 30_000,
      killGraceMs: 2_000,
      heartbeatMs: 15_000,
      warmIdleMs: 0,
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
    const warm = this.takeWarm();
    const dir = warm?.dir ?? mkdtempSync(join(tmpdir(), "fc-check-"));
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
      warm,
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
    this.startWarm(); // for the next check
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
    const warm = check.warm;
    check.warm = null;
    let proc: ReturnType<typeof Bun.spawn> | null = warm ? this.feedWarm(warm, check.message) : null;
    if (proc) timing.start = "warm";
    try {
      proc ??= Bun.spawn([this.o.claudePath, ...this.args], {
        cwd: check.dir,
        env: this.env(),
        stdin: new Blob([stdinMessage(check.message)]),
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

  private env(): Record<string, string> {
    return { ...claudeEnv({ claudeConfigDir: this.o.claudeConfigDir }, process.env, this.o.proxyUrl), ...this.o.extraEnv };
  }

  private credentialsStamp(): number | null {
    if (!this.o.credentialsFile) return null;
    try {
      return statSync(this.o.credentialsFile).mtimeMs;
    } catch {
      return -1; // missing: a later sign-in changes the stamp
    }
  }

  /** Starts the one warm process, unless there is one already (or warm processes are off). */
  private startWarm(): void {
    if (!this.o.warmIdleMs || this.warm || this.closed) return;
    let dir: string | undefined;
    try {
      dir = mkdtempSync(join(tmpdir(), "fc-check-"));
      const proc = Bun.spawn([this.o.claudePath, ...this.args], { cwd: dir, env: this.env(), stdin: "pipe", stdout: "pipe", stderr: "ignore" });
      const w: Warm = { proc, dir, credentials: this.credentialsStamp(), timer: setTimeout(() => this.dropWarm(w, "idle"), this.o.warmIdleMs) };
      this.warm = w;
      void proc.exited.then(() => {
        if (this.warm === w) this.dropWarm(w, "exited");
      });
    } catch {
      this.o.log("warm spawn failed");
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  }

  /** Hands the warm process to a check, if it is still usable: alive, and started after the latest sign-in. */
  private takeWarm(): Warm | null {
    const w = this.warm;
    if (!w) return null;
    this.warm = null;
    clearTimeout(w.timer);
    if (w.proc.exitCode !== null || w.proc.signalCode !== null) return this.dropWarm(w, "exited");
    if (w.credentials !== this.credentialsStamp()) return this.dropWarm(w, "sign-in changed");
    return w;
  }

  /** Ends a warm process nobody will use, and removes its folder once it has gone. */
  private dropWarm(w: Warm, why: string): null {
    if (this.warm === w) this.warm = null;
    clearTimeout(w.timer);
    this.o.log(`warm dropped reason=${why}`);
    w.proc.kill("SIGTERM");
    const t = setTimeout(() => w.proc.kill("SIGKILL"), this.o.killGraceMs);
    void w.proc.exited.then(() => {
      clearTimeout(t);
      rmSync(w.dir, { recursive: true, force: true });
    });
    return null;
  }

  /** Gives a warm process its check's message. Null if it can't take it (it then just goes away). */
  private feedWarm(w: Warm, message: string): ReturnType<typeof Bun.spawn> | null {
    try {
      const sink = w.proc.stdin as import("bun").FileSink;
      sink.write(stdinMessage(message));
      void sink.end();
      return w.proc;
    } catch {
      w.proc.kill("SIGKILL");
      return null;
    }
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
   * end() then stops the process; the folder is removed when it has gone. Anything else (an error,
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
    this.end(check, { event: "result", data: r.result }, "result");
    // Its work is done and end() is stopping it (SIGKILL after the grace), so the slot is free now: a
    // check started right after this result must not get "3 checks are already running". Cancel,
    // timeout and failures keep their slot until the process has gone (#33). The folder still waits.
    this.active.delete(check.id);
    return true;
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
        if (this.warm) this.dropWarm(this.warm, "signed out"); // started from the same sign-in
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

  private end(check: Check, final: StoredEvent, outcome: string): void {
    if (check.ended) return;
    check.ended = true;
    for (const t of check.timers) clearTimeout(t);
    check.timers = [];
    this.emit(check, final);
    for (const s of check.subscribers) s.close();
    check.subscribers.clear();
    this.o.log(`check=${check.id} end outcome=${outcome} attempts=${check.attempts} ms=${Date.now() - check.startedAt}`);
    const proc = check.proc;
    if (proc) {
      proc.kill("SIGTERM");
      const t = setTimeout(() => {
        if (check.proc === proc) proc.kill("SIGKILL");
      }, this.o.killGraceMs);
      void proc.exited.then(() => clearTimeout(t));
    }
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
    this.closed = true;
    const procs: Promise<number>[] = [];
    if (this.warm) {
      procs.push(this.warm.proc.exited);
      this.dropWarm(this.warm, "shutdown");
    }
    for (const c of this.checks.values()) {
      const p = c.proc;
      if (p) procs.push(p.exited);
      this.fail(c, "cancelled", "server shutting down");
    }
    await Promise.all(procs);
  }
}
