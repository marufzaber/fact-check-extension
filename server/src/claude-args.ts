// The exact Claude Code command line for a check (docs/SPIKE-T0.1.md). Only our
// own fixed text goes in argv; the selected text goes on stdin (QA Q9).
// Network reach is limited by the egress proxy (egress-proxy.ts), not by flags.

export const ALLOWED_TOOLS = ["WebSearch", "WebFetch", "Read"];

export function claudeArgs(systemPrompt: string, model = "sonnet"): string[] {
  return [
    "-p",
    "--output-format", "stream-json",
    "--verbose",
    "--model", model,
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
    "--append-system-prompt", systemPrompt,
  ];
}
