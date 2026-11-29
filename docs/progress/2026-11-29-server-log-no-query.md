# 2026-11-29 · server/log-no-query (SWE Two)

**Decision (Connoisseur, 2026-11-29):** the server log never holds the user's text or search words.
- A tool call logs only the check id, the tool name and, for WebFetch, the site's host: `check=<id> tool=WebSearch`,
  `check=<id> tool=WebFetch host=<host>`, `check=<id> tool=Read`. The `query="…"` field is gone.
- The search words still reach the user's own panel as the live "Searching: …" step (#7). They just aren't written
  to the server log.
- `ToolCall` no longer carries the query at all, so it can't reach the log another way.
- New test: for three fake-Claude runs, the whole runner log contains neither the selection nor any query, nor any
  4+-letter word from them, and every tool line matches the format above.
- QA's sweep of the other log lines (retry reasons, egress, start/end, spawn) found them already clean.
- QA's #12 test only needs tool names. `tests/ACCEPTANCE.md` Q6 still quotes the old format (QA's file).
