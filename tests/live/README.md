# Live suite

Tests here call **real Claude** on Owner's plan. They never run in CI or in `make check`.
Run them only with `make live`, at most 20 real checks per run, never in a loop (CLAUDE.md).
Name files `*.test.ts`; `bunfig.toml` keeps them out of the default `bun test`.

## `live.test.ts` (PLAN T3.2)

Starts the real server (`server/src/main.ts`) on a free local port with a fresh random key
(never the deployed one) and **unmodified** Claude Code, signed in through
`FC_CLAUDE_CONFIG_DIR` (default `/home/isomux/.claude`). It sends 9 checks, 3 at a time:
Russia #15, Great Wall #14, rice #12, Dhaka/Padma #13, a Bangla post #11, the quote card #19,
the Nile #17, an injection attempt #28 and seven claims #10. Every result is also checked for
#7, #8, #9, #11, #16 (every source came from that run's own tool calls) and #18. A guard
refuses to start a check that could take the run over 20 Claude Code processes (one retry
each, #32).

`CLAUDE_PATH` points at a small recorder script made in a temp folder. It `exec`s the
installed `claude` unchanged and copies its stdin and stdout there, so the tests read the
real tool log themselves instead of trusting the server's parser. **The recordings stay in
`/tmp/fc-live-*`: they are unscrubbed, so never commit them.** A short report (verdicts,
sources, tools, steps, server log) goes to `/tmp/fc-live-report-<time>.json`.

Overrides: `FC_LIVE_CLAUDE_PATH` (the claude to run), `FC_LIVE_CLAUDE_CONFIG_DIR`.
Point `FC_LIVE_CLAUDE_PATH` at a script that runs `tests/fake-claude/claude` to try the
plumbing without using the plan.

The quote card (`tests/fixtures/images/quote-card-10-percent.png`) is self-made by
`tests/fixtures/images/make-quote-card.ts`.
