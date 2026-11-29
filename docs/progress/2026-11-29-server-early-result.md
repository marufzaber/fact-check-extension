# 2026-11-29 · server/early-result (SWE Two): send the result on Claude's result message

Connoisseur's split of v0.1.2 (2026-11-29): the early result ships alone, on top of #59. **No argv change, no verdict
risk**; fake-suite evidence only. The warm process and `--input-format stream-json` are parked on
`server/warm-early-result` until the ~11 s first-output delay seen there is explained and SWE One approves the argv.

- A valid result goes out the moment Claude Code writes its `result` message. The server no longer waits for the
  process to exit, which took a median of 0.57 s in the benchmark (0.41–0.92 s, n=53).
- `end()` then stops the process (SIGTERM, then SIGKILL after 2 s), and the check folder is removed once it has gone.
- **Slot (SPEC #33 as clarified in #69: a check stops counting as running once its result is sent):** a check that has sent its result frees its slot at once. A first version kept the slot until the process
  exited, and the live suite got 429 "3 checks are already running" when it started a check right after one finished.
  Owner could hit that too. Cancel, timeout and failures still keep the slot until the process has gone (#33). Both
  cases are tested, including a process that ignores SIGTERM.
- Errors, plan limits and output to retry still wait for the exit, as before (#32 retry tested with a lingering exit).
- Tests: two existing assertions now *wait* (up to 3 s) for the folder removal and the free slot, because those happen
  just after the stream closes rather than before. The guarantee is unchanged. `tests/fake-claude` gains
  `FAKE_CLAUDE_EXIT_DELAY_MS` (QA's folder).
- Checked: `make check`, `make e2e` 52/52, and a fake-Claude run of the live suite with every case getting a result,
  no 429s and no orphans.
