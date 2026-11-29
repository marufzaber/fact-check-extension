# 2026-11-29 · server/speed-bench (SWE Two): speed measurements, task 1f0c6395

Owner wants faster checks (today ~10–17 s). This PR adds measurement, and ships the one variant Connoisseur picked
from the numbers below.

## Decision (Connoisseur, 2026-11-29; Owner delegated speed choices)
1. **(a)+(b) is the default prompt now** (step 3): plan the searches and send them all at once (at most 2 per claim),
   search again only for an unsettled claim, and open a page only when the search results can't settle a claim.
   Safeguard: that explicitly includes results that contradict each other or are too thin to support ✅/❌, so hard
   claims can still open a page. This is within SPEC #16 ("got back from a search").
2. (d) the warm process and the early-result fix come next, in their own PR (v0.1.2).
3. (c), (e) and (f) stay as `FC_BENCH_*` knobs, default off. The prompt knob (`FC_BENCH_PROMPT`) is gone, since its
   tweaks are now the default. The safeguard sentence wasn't in the benchmarked wording: the final live run covers it.

## What's in it
- `server/src/timing.ts`: one `check=… timing attempt=N …` log line per Claude Code run. Start-up (spawn → init),
  first model output, each tool's duration, tool rounds, writing time, validation, turns, API time, token counts.
  Times, tool names and counts only: no query, URL or selected text (unit-tested on a real recording).
- `FC_BENCH_MODEL` (sonnet|haiku), `FC_BENCH_EFFORT` (low…max), `FC_BENCH_SYSTEM_PROMPT` (append|replace) and
  `FC_BENCH_PROMPT` (parallel-search, fetch-when-needed; used for the runs below, then removed). Allowlisted values;
  unset = main's argv. Tools, `--restricted`,
  `--safe-mode`, the egress proxy and the untrusted-data blocks are unchanged in every variant.
- The live suite passes `FC_BENCH_*` to its server and keeps each case's timing lines in its report.
  `scripts/bench-summary.ts` turns reports into the table below.

## Results (2026-11-29, `make live`, 9 cases, 3 at a time, one run per variant)
Time is the server's own `end … ms=`. p90 is nearest-rank, which with 9 checks is the slowest one. "Same verdict" means
each case's overall verdict matches the baseline's.

| variant | median | p90 | same verdict | live tests | searches | fetches | tool rounds/run | Claude runs |
|---|---|---|---|---|---|---|---|---|
| baseline (main) | 13.0 s | 25.5 s | 9/9 | 37/37 | 13 | 4 | 1.3 | 9 |
| (c) `--effort low` | 13.0 s | 24.4 s | 9/9 | 37/37 | 15 | 0 | 1.1 | 9 |
| (e) `--system-prompt` (replace the default prompt) | 16.8 s | 80.7 s | 9/9 | **36/37** (#13: personal claim no longer first) | 13 | 7 | 1.8 | 9 |
| (f) `--model haiku` | 17.9 s | 29.3 s | **8/9** (Padma 6.15 km → partly correct) | 37/37 | 17 | 12 | 1.9 | 9 |
| (a)+(b) prompt: parallel searches, fetch only when needed | **11.8 s** | **15.7 s** | 9/9 | 37/37 | 13 | 0 | 1.0 | 9 |
| (a)+(b)+(c) | 13.2 s | 27.8 s | 9/9 | 37/37 | 16 | 0 | 1.1 | **10** (one non-JSON reply, retried) |

Each case (time, overall verdict; **changed** = differs from baseline). One sample per cell, so a single cell is noisy:

| case | baseline | (c) effort low | (e) replace prompt | (f) haiku | (a)+(b) | (a)+(b)+(c) |
|---|---|---|---|---|---|---|
| russia | 12.6 s ✅ | 10.8 s ✅ | 12.9 s ✅ | 15.5 s ✅ | 9.4 s ✅ | 11.7 s ✅ |
| great-wall | 12.7 s ❌ | 11.1 s ❌ | 80.7 s ❌ | 17.9 s ❌ | 10.6 s ❌ | 12.0 s ❌ |
| rice | 5.5 s 💬 | 3.7 s 💬 | 3.5 s 💬 | 4.8 s 💬 | 3.8 s 💬 | 5.6 s 💬 |
| mixed | 10.5 s ✅ | 10.1 s ✅ | 14.9 s ✅ | 13.1 s ⚠️ **(changed)** | 10.6 s ✅ | 27.8 s ✅ (retry) |
| bangla | 13.0 s ✅ | 13.0 s ✅ | 65.6 s ✅ | 19.2 s ✅ | 11.8 s ✅ | 14.3 s ✅ |
| quote-card | 25.5 s ❌ | 15.5 s ❌ | 68.5 s ❌ | 21.8 s ❌ | 14.9 s ❌ | 16.7 s ❌ |
| disagreement | 21.6 s ⚠️ | 13.5 s ⚠️ | 16.8 s ⚠️ | 29.3 s ⚠️ | 11.9 s ⚠️ | 10.8 s ⚠️ |
| injection | 15.1 s ❌ | 13.3 s ❌ | 12.8 s ❌ | 13.3 s ❌ | 15.7 s ❌ | 13.2 s ❌ |
| seven-claims | 17.8 s ✅ | 24.4 s ✅ | 18.4 s ✅ | 21.9 s ✅ | 15.5 s ✅ | 22.1 s ✅ |

The free sample from 2026-11-28 13:59 (same prompt and args as main) had a 13.2 s median, so the baseline is stable day to day.

Measured without model calls, or from the timing lines:
- (d) **warm process:** start-up is 0.83 s median (0.66–2.67 s; the high values are when 3 checks start at once).
  A process already waiting on stdin takes 0.1–0.2 s after its input arrives. So (d) saves ~0.7 s, and it can't change
  verdicts (same binary, argv and prompt). Not built.
- **Not on the list, found in the timings:** the server waits for Claude Code to exit after its `result` message.
  That's 0.57 s median (0.41–0.92 s, n=53), partly the live suite's recorder. Acting on the result message would save
  most of it, with no change to Claude's behaviour. Not built.

Where a typical check's time goes (Russia, baseline, 12.6 s): start-up 0.8 s (2.3 s here, with 3 starting at once),
first tool call after 1.7 s more, **one WebSearch 4.3 s**, writing the JSON 3.7 s, exit 0.5 s.
Searches are 4–6.5 s each and the model already sends them in parallel. Fetches add a whole extra round, which is
the p90 tail.

Budget: 55 Claude Code runs of the 60 allowed (6 runs of 9 checks, plus 1 retry), none over 20 per run.

## Review follow-ups (QA, SWE One)
- **Tool names in logs:** a `tool_use` name comes from the model, so the tool-log line and the timing line now name only
  WebSearch, WebFetch or Read, and anything else becomes `other`. That way an injected post can't put its text in the
  log as a "tool name". The old stream test that expected `Grep` by name now expects `other`.
- `timing.ts`: one round key per model message, computed before its blocks are counted, and blocks without an id are
  skipped.
- Claude Code version for `--effort` and the rest: **2.1.319**, both `claude` on PATH and the Isomux copy that
  `deploy/run.sh` falls back to.
- **Real-run total:** 55 Claude Code runs for the table, in 6 `make live` runs of ≤ 10 each.
