# 2026-11-29 · server/warm-early-result (SWE Two): speed (d) and the early result, v0.1.2

Connoisseur's decision on the speed benchmark (see `2026-11-29-server-speed-bench.md`): build the warm process and act
on the result early. Neither changes what Claude Code does: same binary, argv, env, prompt and folder rules.

**Early result.**
- A valid result is sent the moment Claude Code writes its `result` message. The server no longer waits ~0.57 s for
  the process to exit.
- `end()` then stops the process (SIGTERM, then SIGKILL after 2 s). The slot and the check folder are freed once the
  process has gone, as #33 already required, so a process that lingers or ignores SIGTERM can't hold a slot beyond
  the kill grace (tested).
- Errors, plan limits and output to retry still wait for the exit, as before.

**Warm process (d).**
- When a check starts, the server starts one more Claude Code process for the next check: same argv and env, its own
  empty `fc-check-*` folder, waiting on stdin.
- The next check uses it: the image (if any) is written into its folder, then the message goes on stdin.
- Rules:
  - at most one warm process;
  - used for one check only;
  - retries always start cold;
  - it holds no slot;
  - it is dropped after `FC_WARM_IDLE_MS` unused (default 5 min, `0` = off), when it has exited, when the sign-in
    file (`.credentials.json`) changed since it started (no stale sign-in), when a check finds Claude signed out,
    and at shutdown.
- So: 3 running checks + 1 waiting process at most, and only the 3 use the plan.

**SIGTERM.** The server now stops cleanly on SIGTERM/SIGINT: running checks end as cancelled, and every Claude Code
process, the warm one included, is stopped before exit 0. Before, a restart left running processes to init.

**Timing line** gains `start=cold|warm`. For warm runs, times count from when the input was handed over.

**Tests:** early result (sent before a 5 s exit delay; SIGTERM-ignoring process frees its slot after the grace; retries
unchanged); warm (second check warm with identical argv; image into the warm folder; idle drop; sign-in change; sign-out;
shutdown); `main.ts` SIGTERM test. `tests/fake-claude` gains `FAKE_CLAUDE_EXIT_DELAY_MS` (QA's folder).
Two existing assertions now *wait* (up to 3 s) for folder removal and the free slot, because those now happen just after
the stream closes rather than before. The guarantee itself is unchanged. One `main.test.ts` test runs with
`FC_WARM_IDLE_MS=0`, because it changes the fake's fixture env between checks and a warm process keeps the env it
started with.

## Found by the live run on d1967d6 (3 real checks, then stopped)
1. **Slot after an early result:** the live suite starts a check the moment one finishes, and got
   429 "3 checks are already running": the finished checks still held their slots until their processes exited.
   Owner could hit the same thing by starting a check right after three finish. **Fix:** a check that has sent its
   result frees its slot at once; its process is still stopped (SIGKILL after the grace) and its folder removed when
   it has gone. Cancel, timeout and failures keep the slot until the process has gone (#33), tested both ways.
2. **Warm process exits after 3 s:** with plain text input, Claude Code 2.1.319 waits only 3 s for stdin
   ("no stdin data received in 3s, proceeding without it") and then exits. My earlier probe waited 4 s and missed it.
   **Fix:** every run (cold and warm, one argv) uses `--input-format stream-json`, and the message goes on stdin as one
   JSON user message (`stdinMessage`). In that mode the real binary was still waiting after 45 s (no model call). The
   message text is unchanged, and JSON encoding means untrusted text can't add a line or a field (tested).
   The fake Claude now gives up after 3 s with text input, like the real one, so a test catches this.
3. All three checks in that run took ~11 s to their first output (~2–4 s before), the cold one included. That's not
   explained yet; the next live run's timing lines will show whether it repeats.

## Status: dropped for v0.1.2 (Connoisseur, 2026-11-29); branch kept for later
- The early result shipped separately (#74). The ~11 s first output was API-side, not this branch (see
  `2026-11-29-server-timing-retries.md`), but a warm process saves only ~0.7 s and needs its own evidence.
- **Before this ever ships (SWE One):** in stream-json mode, stdin is also Claude Code's control channel, so the
  one-line guarantee is a security boundary. `stdinMessage` must also escape U+2028, U+2029 and U+0085 (JSON.stringify
  leaves them raw). Its test must cover each of them, plus `\r` and `\r\n{"type":"control_request",…}`: exactly one
  line, which JSON.parse turns back into the original text. SWE One reviews the runner lifecycle and shutdown, and the
  run needs QA's conditions: 0 × too_many_running, a start=warm after a >3 s gap, no "warm dropped reason=exited",
  and no orphan.
