# Plan: Fact Check, Phase A

Each task is small enough for one agent session and has its own **check**. The order keeps `main` working after every merge. `#n` = SPEC.md acceptance criteria. Tick a box in the same PR that finishes its task.

## Milestone 0: Foundations (start in parallel)

- [ ] **T0.1 · SWE One · Spike: can the server run Claude Code on Owner's plan?** Answers SPEC open questions 1–3. From a throwaway Isomux app on this server, run unmodified `claude -p` with streaming JSON output, only web search, web fetch and image reading, and settings, MCP and hooks turned off. Find out whether it uses Owner's sign-in, whether the app's HTTPS address is reachable from outside, and how long a 3-search check takes.
  *Check:* findings and exact flags written in `docs/PROGRESS.md`; a sample stream log with the real search and fetch events saved under `tests/fixtures/real/`, with nothing secret in it. **If the app can't use Owner's plan, stop and tell Connoisseur.**
- [ ] **T0.2 · SWE One · Repo scaffold.** `server/` (Bun + TypeScript), an empty `extension/` with `manifest.json`, a `Makefile` with `check` (all non-live tests, plus a type check) and `live`.
  *Check:* `make check` passes on a fresh clone.
- [ ] **T0.3 · QA Tester · Acceptance map.** `tests/ACCEPTANCE.md`: one row for each of #1–#33, giving the test type (unit / server-integration / extension-e2e / live / manual), the test file and its status.
  *Check:* all 33 rows present; Connoisseur has read it.
- [ ] **T0.4 · QA Tester · Fake Claude.** `tests/fake-claude/claude`, a stand-in executable the server can run in place of the real `claude`. It replays a fixture chosen by an environment variable: success, multi-claim, not checkable, plan limit, signed out, invalid output, slow (hangs), and invented source.
  *Check:* each fixture runs and exits as described; documented in `tests/fake-claude/README.md`.

## Milestone 1: Server works end to end with curl (SWE One)

- [ ] **T1.1 · Auth, `/health`, input checks.** #4 #5 #6 (server side), #24, #25.
  *Check:* integration tests with the fake Claude pass, and a wrong key never starts a run.
- [ ] **T1.2 · Check runner.** Starts Claude Code with the T0.1 flags and the fact-check prompt (claim split ≤ 5, 💬 before searching, English, page context), streams `progress`, applies the 120 s timeout, cancel and the 3-check limit. #7 #12 #21 #23 #28 #33.
  *Check:* tests for timeout, cancel and the 4th check pass with the fake Claude.
- [ ] **T1.3 · Result validation.** Enforces the strict JSON shape and API.md rules 1–6: source check against the tool log, a disagreement rule, one retry. #8 #9 #10 #16 #17 #32.
  *Check:* the invented-source fixture loses its link and downgrades to ❔; the invalid-output fixture retries once, then returns `bad_model_output`.
- [ ] **T1.4 · Error mapping.** Plan limit (with reset time), signed out. #30 #31.
  *Check:* fixtures map to the right error codes and messages.
- [ ] **T1.5 · Deploy as an Isomux app.** Register the app; the access key goes in as an app secret (Owner gives it through a secret request); the app restarts on its own after a failure.
  *Check:* `curl` to `/health` on the HTTPS address with the key gets `claude: ready`; without it, `401`.

## Milestone 2: Extension against a mock server (SWE Two; can start right after T0.2)

- [ ] **T2.1 · Skeleton.** Manifest V3, the right-click items, opening the side panel, a settings page with Test connection. #1 #2 #3 #24 #26 #27.
  *Check:* loads unpacked in Chrome with no errors; Test connection shows "Connected" and the wrong-key message against the mock.
- [ ] **T2.2 · Local checks and images.** Length limits, image download with the 5 MB limit, page address, title and local time. #4 #5 #6.
  *Check:* nothing is sent in the too-short, too-long and big-image cases.
- [ ] **T2.3 · Check cards.** Reading the stream with `fetch`, live steps, the result layout in SPEC order, several cards with the newest on top, cancel, an empty panel after reopening, links opening in new tabs. #7 #8 #10 #18 #20 #21 #22.
  *Check:* e2e tests against the mock server pass.
- [ ] **T2.4 · Error messages.** Every exact message from SPEC #23 and #26–#33.
  *Check:* each server error code shows its SPEC wording.

SWE Two builds `extension/dev/mock-server.ts`, which follows `docs/API.md` exactly, so this milestone doesn't wait on Milestone 1.

## Milestone 3: Real end to end

- [ ] **T3.1 · QA Tester · Extension e2e on the real server, with the fake Claude.** Playwright loads the unpacked extension. #1–#10, #18, #20–#33.
- [ ] **T3.2 · QA Tester · Live suite** (`make live`, ≤ 20 real checks): Bangla post, personal claim, mixed post, Great Wall, Russia, quote-card image, a disagreement case. #11–#17, #19.
- [ ] **T3.3 · QA Tester · Acceptance report.** Pass or fail for each of #1–#33, sent to Connoisseur.
- [ ] **T3.4 · Connoisseur · Owner hand-off.** An install guide in plain words (`docs/INSTALL.md`) and a demo script of 10 minutes or less.

Phase A is done when every criterion in `tests/ACCEPTANCE.md` passes, or Owner has accepted any exception in writing.
