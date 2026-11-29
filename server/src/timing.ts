import { logToolName } from "./stream.ts";

// Per-run timing breakdown for the server log (speed task 1f0c6395). Reads the same
// stream-json messages as stream.ts and records only times, tool names and counts:
// never a query, a URL, selected text or any model output.

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export interface ToolTime {
  tool: string;
  /** From the assistant message that asked for the tool to its tool_result. */
  ms: number;
}

export class RunTiming {
  /** Times are ms since spawn. */
  init?: number;
  firstOutput?: number;
  lastToolResult?: number;
  result?: number;
  readonly tools: ToolTime[] = [];
  private started = new Map<string, { tool: string; at: number }>();
  /** Assistant message ids that asked for at least one tool: one per model turn. */
  private toolRounds = new Set<string>();
  private usage: Json = {};
  private numTurns?: number;
  private apiMs?: number;
  /** Claude Code's own API retries (`system`/`api_retry`): how many, how long it waited, which statuses. */
  private retries = 0;
  private retryWaitMs = 0;
  private retryStatuses: string[] = [];
  private models: string[] = [];
  private thinking?: number;

  constructor(
    private readonly spawnedAt: number,
    private readonly now: () => number = () => performance.now(),
  ) {}

  push(msg: unknown): void {
    if (!isObj(msg)) return;
    const t = this.now() - this.spawnedAt;
    if (msg.type === "system" && msg.subtype === "init") this.init ??= t;
    else if (msg.type === "system" && msg.subtype === "api_retry") {
      this.retries += 1;
      this.retryWaitMs += num(msg.retry_delay_ms) ?? 0;
      const st = num(msg.error_status);
      // At most 10 listed (Claude Code retries about 10 times); `retries=` still counts them all.
      if (this.retryStatuses.length < 10) this.retryStatuses.push(st === undefined ? "none" : String(Math.round(st)));
    }
    else if (msg.type === "assistant") {
      this.firstOutput ??= t;
      const message = isObj(msg.message) ? msg.message : {};
      const content = Array.isArray(message.content) ? message.content : [];
      // One key per model message (parallel calls share it), computed before its blocks are counted.
      const round = typeof message.id === "string" ? message.id : `turn-${this.toolRounds.size}`;
      for (const b of content) {
        if (!isObj(b) || b.type !== "tool_use" || typeof b.id !== "string" || !b.id) continue;
        this.started.set(b.id, { tool: logToolName(b.name), at: t });
        this.toolRounds.add(round);
      }
    } else if (msg.type === "user") {
      const message = isObj(msg.message) ? msg.message : {};
      const content = Array.isArray(message.content) ? message.content : [];
      for (const b of content) {
        if (!isObj(b) || b.type !== "tool_result") continue;
        const id = typeof b.tool_use_id === "string" ? b.tool_use_id : "";
        const s = this.started.get(id);
        if (!s) continue;
        this.started.delete(id);
        this.tools.push({ tool: s.tool, ms: Math.round(t - s.at) });
        this.lastToolResult = t;
      }
    } else if (msg.type === "result") {
      this.result ??= t;
      this.usage = isObj(msg.usage) ? msg.usage : {};
      this.numTurns = num(msg.num_turns);
      this.apiMs = num(msg.duration_api_ms);
      const details = isObj(this.usage.output_tokens_details) ? this.usage.output_tokens_details : {};
      this.thinking = num(details.thinking_tokens);
      // Model ids only (keys of modelUsage), and only if they look like one: never free text.
      this.models = isObj(msg.modelUsage) ? Object.keys(msg.modelUsage).map((m) => (/^[a-z0-9.-]{1,64}$/.test(m) ? m : "other")) : [];
    }
  }

  get rounds(): number {
    return this.toolRounds.size;
  }

  /** One log line's worth of key=value pairs. `validateMs` is the result check after the run. */
  fields(validateMs?: number): string {
    const r = (v: number | undefined) => (v === undefined ? "-" : String(Math.round(v)));
    const u = this.usage;
    const parts = [
      `init=${r(this.init)}`,
      `first_output=${r(this.firstOutput)}`,
      `tools=${this.tools.map((x) => `${x.tool}:${x.ms}`).join(",") || "none"}`,
      `rounds=${this.rounds}`,
      `last_tool=${r(this.lastToolResult)}`,
      // Writing the answer: from the last tool result (or the first output, with no tools) to the result.
      `writing=${r(this.result === undefined ? undefined : this.result - (this.lastToolResult ?? this.firstOutput ?? this.result))}`,
      `result=${r(this.result)}`,
      `validate=${r(validateMs)}`,
      `turns=${r(this.numTurns)}`,
      `api_ms=${r(this.apiMs)}`,
      `in=${r(num(u.input_tokens))}`,
      `out=${r(num(u.output_tokens))}`,
      `cache_read=${r(num(u.cache_read_input_tokens))}`,
      `cache_write=${r(num(u.cache_creation_input_tokens))}`,
      `thinking=${r(this.thinking)}`,
      `retries=${this.retries}`,
      `retry_wait=${Math.round(this.retryWaitMs)}`,
      `retry_status=${this.retryStatuses.join(",") || "-"}`,
      `models=${this.models.join(",") || "-"}`,
    ];
    return parts.join(" ");
  }
}
