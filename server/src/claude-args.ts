// The exact Claude Code command line for a check (docs/SPIKE-T0.1.md). Only our
// own fixed text goes in argv; the selected text goes on stdin (QA Q9), as one
// stream-json user message (stdinMessage): in that mode Claude Code waits for its
// input, so a process can be started before its check (speed (d)). With plain text
// input it gives up after 3 s ("no stdin data received in 3s").
// Network reach is limited by the egress proxy (egress-proxy.ts), not by flags.

export const ALLOWED_TOOLS = ["WebSearch", "WebFetch", "Read"];

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

/** Speed-task knobs (1f0c6395). The defaults are today's behaviour. */
export interface ClaudeVariant {
  model?: string;
  /** Claude Code's own --effort; unset leaves it at Claude Code's default. */
  effort?: Effort;
  /** Use our prompt instead of Claude Code's default one (--system-prompt), not after it. */
  replaceSystemPrompt?: boolean;
}

/** The check's message as the single stream-json user message on stdin. JSON-encoded, so its text can't add lines or fields. */
export function stdinMessage(message: string): string {
  return JSON.stringify({ type: "user", message: { role: "user", content: message }, parent_tool_use_id: null, session_id: "" }) + "\n";
}

export function claudeArgs(systemPrompt: string, v: ClaudeVariant = {}): string[] {
  return [
    "-p",
    "--output-format", "stream-json",
    "--verbose",
    "--input-format", "stream-json",
    "--model", v.model ?? "sonnet",
    ...(v.effort ? ["--effort", v.effort] : []),
    "--restricted",
    "--safe-mode",
    "--tools", ALLOWED_TOOLS.join(","),
    "--allowedTools", ALLOWED_TOOLS.join(","),
    "--strict-mcp-config",
    "--setting-sources", "",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--no-chrome",
    "--permission-mode", "dontAsk",
    "--permission-prompts", "none",
    v.replaceSystemPrompt ? "--system-prompt" : "--append-system-prompt", systemPrompt,
  ];
}
