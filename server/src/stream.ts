// Reads Claude Code's stream-json output (shapes: tests/fixtures/real/) and
// turns it into progress steps, the check's tool log, and how the run ended.
// Tool results are paired by tool_use_id: Claude makes parallel calls and the
// answers come back in any order.

export type Step = "finding_claims" | "searching" | "reading" | "writing";
export interface Progress {
  step: Step;
  detail: string;
}

/** One tool call, for the server log (QA Q6). Only the tool name and, for WebFetch, the host:
 * never selected text, search words or results (Connoisseur, 2026-11-29). */
export interface ToolCall {
  tool: string;
  host?: string;
}

export type RunOutcome =
  | { kind: "ok"; text: string }
  | { kind: "plan_limit"; resetsAt?: string }
  | { kind: "signed_out" }
  | { kind: "failed"; reason: string };

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const MAX_DETAIL = 120;
export const MAX_RESET_AHEAD_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The tool name for logs: one of the three a check can run, else "other". A tool_use name comes from the
 * model, and an injected post could ask for a "tool" named after its own text (QA, #59).
 */
export function logToolName(name: unknown): string {
  return name === "WebSearch" || name === "WebFetch" || name === "Read" ? name : "other";
}

export function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

export class ClaudeStream {
  /** URLs Claude got back from a search or actually opened in this run (#16). */
  readonly toolLog = new Set<string>();
  readonly toolCalls: ToolCall[] = [];
  private pending = new Map<string, { name: string; url?: string }>();
  private result: Json | null = null;
  private rejectedResetsAt: number | null | undefined = undefined; // undefined = no rejection seen
  private assistantError: string | undefined;
  private wroteVerdict = false;

  /** Feeds one parsed line. Returns progress steps to show, if any. */
  push(msg: unknown): Progress[] {
    if (!isObj(msg)) return [];
    switch (msg.type) {
      case "assistant":
        return this.onAssistant(msg);
      case "user":
        this.onUser(msg);
        return [];
      case "rate_limit_event": {
        const info = isObj(msg.rate_limit_info) ? msg.rate_limit_info : {};
        if (info.status === "rejected") {
          this.rejectedResetsAt = typeof info.resetsAt === "number" ? info.resetsAt : null;
        }
        return [];
      }
      case "result":
        this.result = msg;
        return [];
      default:
        return [];
    }
  }

  private onAssistant(msg: Json): Progress[] {
    const err = str(msg.error);
    if (err) this.assistantError = err;
    const message = isObj(msg.message) ? msg.message : {};
    const content = Array.isArray(message.content) ? message.content : [];
    const out: Progress[] = [];
    // "writing" starts with the answer itself: text that opens like the JSON reply
    // ("{" or a ``` fence). Also with no tools at all (a personal claim, #7). A preamble
    // such as "Let me search…" before the tool calls doesn't count.
    const hasToolUse = content.some((b) => isObj(b) && b.type === "tool_use");
    const looksLikeAnswer = (t: unknown) => typeof t === "string" && /^\s*(\{|```)/.test(t);
    for (const block of content) {
      if (!isObj(block)) continue;
      if (block.type === "tool_use") {
        const id = str(block.id) ?? "";
        const name = str(block.name) ?? "unknown";
        const input = isObj(block.input) ? block.input : {};
        if (name === "WebSearch") {
          const query = (str(input.query) ?? "").slice(0, MAX_DETAIL);
          this.pending.set(id, { name });
          this.toolCalls.push({ tool: name });
          out.push({ step: "searching", detail: query });
        } else if (name === "WebFetch") {
          const url = str(input.url) ?? "";
          const host = hostOf(url) ?? "a web page";
          this.pending.set(id, { name, url });
          this.toolCalls.push({ tool: name, host });
          out.push({ step: "reading", detail: host });
        } else {
          this.pending.set(id, { name });
          this.toolCalls.push({ tool: logToolName(name) });
          if (name === "Read") out.push({ step: "reading", detail: "the image" });
        }
      } else if (block.type === "text" && !err && !this.wroteVerdict && !hasToolUse && looksLikeAnswer(block.text)) {
        this.wroteVerdict = true;
        out.push({ step: "writing", detail: "Writing verdict" });
      }
    }
    return out;
  }

  private onUser(msg: Json): void {
    const message = isObj(msg.message) ? msg.message : {};
    const content = Array.isArray(message.content) ? message.content : [];
    const meta = msg.tool_use_result;
    for (const block of content) {
      if (!isObj(block) || block.type !== "tool_result") continue;
      const call = this.pending.get(str(block.tool_use_id) ?? "");
      if (!call || block.is_error === true) continue;
      if (call.name === "WebSearch" && isObj(meta) && Array.isArray(meta.results)) {
        for (const r of meta.results) {
          const items = isObj(r) && Array.isArray(r.content) ? r.content : [];
          for (const item of items) {
            const url = isObj(item) ? str(item.url) : undefined;
            if (url) this.toolLog.add(url);
          }
        }
      } else if (call.name === "WebFetch" && call.url) {
        const code = isObj(meta) && typeof meta.code === "number" ? meta.code : 200;
        if (code < 400) {
          this.toolLog.add(call.url);
          // A redirect lands on another address; the page opened is that one too.
          const finalUrl = isObj(meta) ? str(meta.url) : undefined;
          if (finalUrl) this.toolLog.add(finalUrl);
        }
      }
    }
  }

  /** How the run ended, once the process has exited. */
  outcome(exitCode: number | null, now = Date.now()): RunOutcome {
    if (this.rejectedResetsAt !== undefined || this.assistantError === "rate_limit" || this.result?.api_error_status === 429) {
      const t = this.rejectedResetsAt ? this.rejectedResetsAt * 1000 : 0;
      // Only a reset time in the next 7 days is believable; otherwise say "try again later".
      const plausible = t > now && t <= now + MAX_RESET_AHEAD_MS;
      return { kind: "plan_limit", ...(plausible ? { resetsAt: new Date(t).toISOString() } : {}) };
    }
    if (this.assistantError === "authentication_failed" || this.result?.api_error_status === 401) {
      return { kind: "signed_out" };
    }
    const r = this.result;
    if (!r) return { kind: "failed", reason: `no result (exit ${exitCode})` };
    if (r.is_error === true || r.subtype !== "success") {
      return { kind: "failed", reason: `error result (${str(r.subtype) ?? "?"}, exit ${exitCode})` };
    }
    return { kind: "ok", text: str(r.result) ?? "" };
  }
}
