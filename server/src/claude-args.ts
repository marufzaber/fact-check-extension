// The exact Claude Code command line for a check (docs/SPIKE-T0.1.md). Only our
// own fixed text goes in argv; the selected text goes on stdin (QA Q9).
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

export function claudeArgs(systemPrompt: string, v: ClaudeVariant = {}): string[] {
  return [
    "-p",
    "--output-format", "stream-json",
    "--verbose",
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
