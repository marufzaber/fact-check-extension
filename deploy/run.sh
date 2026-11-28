#!/bin/sh
# Starts the Fact Check server as an Isomux app (registered with this as its command).
# Isomux sets PORT, ISOMUX_APP_HOST and ISOMUX_APP_DATA_DIR; the access key is made
# on first start in $ISOMUX_APP_DATA_DIR/access-key (mode 600) unless FC_ACCESS_KEY is set.
set -eu
cd "$(dirname "$0")/.."
if [ -z "${CLAUDE_PATH:-}" ]; then
  # Apps don't get `claude` on PATH; use the Claude Code that Isomux ships, unmodified.
  if command -v claude >/dev/null 2>&1; then
    CLAUDE_PATH=$(command -v claude)
  else
    CLAUDE_PATH=/opt/isomux/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude
  fi
fi
export CLAUDE_PATH
exec bun server/src/main.ts
