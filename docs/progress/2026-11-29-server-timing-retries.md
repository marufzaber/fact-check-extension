# 2026-11-29 · server/timing-retries (SWE Two): what the ~11 s first output was, and logging that shows it next time

Connoisseur asked for the cause of the ~11 s `api_ms` before any speed numbers are quoted to Owner.

**What the kept data shows.** Recordings are deleted after each live run, so this is from the timing lines:
- Only one run had it: the warm-branch run on d1967d6. All three checks there started together, and all three took
  ~10 s from init to first output, **the cold one too**.
- Rice made 187 output tokens in 1 turn but took `api_ms=10778`, against 190 tokens and 2696 ms at baseline. Same
  work, 4× the API time: latency on the API side, not more output or thinking.
- The next run, on #59's head with the same step 3 and plain text input, was back to 2–5 s for every case. The
  stream-json change came after that run, so it isn't the cause (QA).
- The only other outliers were in run 3 (one 54 s WebFetch, one 56 s write), also isolated.

**Most likely:** a transient slowdown or retries on the API side. **Not proven:** Claude Code reports its own retries
in stream-json (`system`/`api_retry`, with `retry_delay_ms` and `error_status`), but the server ignored them, and the
recordings are gone.

**Change:** the timing line now ends with `thinking=<tokens> retries=<n> retry_wait=<ms> retry_status=<codes>
models=<ids>`. Counts and model ids only. A modelUsage key that doesn't look like a model id is logged as `other`.
The next slow run will say whether it was retries (and which status), thinking, or a model switch.

**Speed numbers safe to quote:** #59's pooled numbers (2 runs each, n=18). Baseline median 13.1 s, p90 21.6 s;
new step 3 median 12.0 s, p90 17.1 s. Neither pool includes the d1967d6 run.
