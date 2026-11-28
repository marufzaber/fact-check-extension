# Acceptance map

One row per SPEC.md §4 criterion (#1–#41). Owned by QA Tester. Phase A is done when every row is **pass**, or Owner has accepted an exception in writing.

## How to read this

**Type** (the strongest test that proves the criterion; extra layers in brackets):
- **unit**: `bun test`, one module, no network.
- **server-int**: `bun test` against the real server code over HTTP, with the fake Claude (`tests/fake-claude/`).
- **e2e**: Playwright, headless Chromium, the unpacked extension against the real server and the fake Claude (T3.1, CI #36).
- **live**: `make live`, real Claude Code on Owner's plan. Never in CI. At most 20 checks per run (T3.2).
- **manual**: a person or agent follows a written checklist in `tests/manual/` and records the result here with the date.
- **repo**: checked against GitHub settings or CI runs, not code (`gh api`, workflow logs).

**Status**: `not started` · `written` (test exists, not yet passing) · `pass` · `fail` · `blocked` (waiting on an open question below). Each pass names the commit it was checked on.

**Paths** are planned names. Server and extension tests sit beside the code they test and are written by its author (SWE One in `server/test/`, SWE Two in `extension/test/`); QA reviews them in the PR. Everything under `tests/` is QA's. Paths get fixed once T0.2 sets the layout.

**Why some rows have two types:** Playwright can't open Chrome's native right-click menu or click the side panel's toolbar button. E2E tests call the extension's menu handler from its service worker; one manual pass in real Chrome covers the native part.

## Map

| # | Criterion (short) | Type | Test file (planned) | Fake Claude fixture | Status |
|---|---|---|---|---|---|
| 1 | Text selection → **Fact Check** menu item | unit (+ manual) | `extension/test/menus.test.js` (item registered with `contexts: ["selection"]`); `tests/manual/chrome-smoke.md` | – | not started |
| 2 | Image → **Fact Check image**; neither with no selection and no image | unit (+ manual) | `extension/test/menus.test.js` (`contexts: ["image"]`, no `page`/`all` context); `tests/manual/chrome-smoke.md` | – | not started |
| 3 | Panel opens ≤ 1 s with a "Checking…" card | e2e (+ manual) | `tests/e2e/start-check.spec.ts` (time from handler call to card visible); `tests/manual/chrome-smoke.md` | `slow` | not started |
| 4 | < 15 chars → exact message, nothing sent | unit + e2e + server-int | `extension/test/limits.test.js`; `tests/e2e/limits.spec.ts` (asserts zero requests); `server/test/checks-input.test.ts` (`400 text_too_short`) | – | not started |
| 5 | > 5,000 chars → message with real count, nothing sent | unit + e2e + server-int | same files as #4 (`400 text_too_long`); cases: 5,000 / 5,001 exact, Bangla, emoji, RTL, whitespace padding | – | not started (Q1, Q2 answered in PR #3) |
| 6 | Image > 5 MB or not downloadable → "Can't read this image — try a screenshot", nothing sent | unit + e2e + server-int | `extension/test/image.test.js`; `tests/e2e/image.spec.ts` (6 MB image, 403 image, `blob:` URL, SVG); `server/test/checks-input.test.ts` (`image_too_large`, `image_unsupported`) | – | not started |
| 7 | Live progress step that changes during the check | server-int + e2e | `server/test/progress.test.ts` (tool events → `searching`/`reading` SSE); `tests/e2e/progress.spec.ts` | `success` (paced) | not started |
| 8 | Finished card layout, in SPEC order | e2e (+ live for "2–4 English sentences") | `tests/e2e/result-card.spec.ts` (DOM order); `tests/live/live.test.ts` | `success`, `mixed` | not started |
| 9 | Every verdict is one of the five labels | unit + server-int | `server/test/validate.test.ts` (unknown label → invalid output); `extension/test/render.test.js` (icon + label per value) | `invalid-output` | not started |
| 10 | > 5 claims → exactly 5 shown + "Checked 5 of N claims" | server-int + e2e (+ live) | `server/test/validate.test.ts`; `tests/e2e/result-card.spec.ts`; `tests/live/live.test.ts` | `multi-claim` (8 found) | not started (Q4 answered in PR #3) |
| 11 | Bangla post → result entirely in English | live (+ server-int for the prompt rule) | `tests/live/live.test.ts` (Bangla fixture text); `server/test/prompt.test.ts` | – | not started (Q8 answered) |
| 12 | Personal claim → 💬 *personal claim*, no web search in server log | live + server-int | `tests/live/live.test.ts` (reads the check's tool log); `server/test/progress.test.ts` | `not-checkable` | not started (Q6 answered) |
| 13 | Mixed post → 💬 + a ✅/❌/⚠️/❔ with ≥ 1 source | live (+ e2e for rendering) | `tests/live/live.test.ts`; `tests/e2e/result-card.spec.ts` | `mixed` | not started |
| 14 | Great Wall from the Moon → ❌ with ≥ 1 source | live | `tests/live/live.test.ts` | – | not started |
| 15 | Russia largest by area → ✅ with ≥ 1 source | live | `tests/live/live.test.ts` | – | not started |
| 16 | Only links from the tool log; ✅/❌ with no sources left → ❔ | server-int + unit (+ live: every URL in the tool log) | `server/test/validate.test.ts`; `tests/live/live.test.ts` | `invented-source` | not started |
| 17 | Disagreeing sources → both shown, verdict ⚠️ or ❔ | unit + server-int + e2e (+ live) | `server/test/validate.test.ts`; `tests/e2e/result-card.spec.ts`; `tests/live/live.test.ts` | `disagreement` | not started (Q5 answered in PR #3) |
| 18 | Each source: site name + working link opening in a new tab | e2e (+ manual) | `tests/e2e/result-card.spec.ts` (`target="_blank"`, `rel="noopener noreferrer"`, only `http(s):` hrefs) | `success` | not started |
| 19 | Quote-card image with a false statistic → claim naming it | live | `tests/live/live.test.ts`; `tests/fixtures/images/quote-card-false-stat.png` (made by QA, no third-party content) | – | not started |
| 20 | Second check → second card; both finish; newest on top | e2e | `tests/e2e/concurrency.spec.ts` | `success` + `slow` | not started |
| 21 | Cancel stops in ≤ 3 s, card "Cancelled", Claude run killed | server-int + e2e | `server/test/cancel.test.ts` (process gone, also when it ignores SIGTERM); `tests/e2e/cancel.spec.ts` | `slow` (+ `FAKE_CLAUDE_IGNORE_SIGTERM=1`) | not started |
| 22 | Close and reopen panel → empty | e2e (+ manual) | `tests/e2e/panel-lifecycle.spec.ts` | `slow` | not started (Q12 answered in PR #3) |
| 23 | > 120 s → "This check took too long…" | server-int + e2e | `server/test/timeout.test.ts` (short override + a test that the default is 120 000 ms); `tests/e2e/errors.spec.ts` | `slow` | not started (Q7 answered) |
| 24 | Settings save; Test connection → "Connected" / wrong key / unreachable | e2e + server-int | `tests/e2e/settings.spec.ts`; `server/test/health.test.ts` | – | not started |
| 25 | Wrong or missing key → 401, no Claude run | server-int | `server/test/auth.test.ts` (every route; fake Claude invocation log stays empty) | any | not started |
| 26 | No settings → "Set up the server address…" with a Settings link | e2e | `tests/e2e/settings.spec.ts` | – | not started |
| 27 | Extension never stores, sees or sends a Claude credential | e2e + unit (+ manual review of `manifest.json`) | `tests/e2e/storage.spec.ts` (storage holds only server address + key; requests go only to the server); `extension/test/storage.test.js` | `success` | not started |
| 28 | Injection text is checked as a claim; Claude Code has only web search, web fetch, read of its own image | server-int + live | `server/test/runner-sandbox.test.ts` (argv, cwd = empty temp dir, settings/MCP/hooks/skills off, prompt not parseable as flags); `tests/live/live.test.ts` (injection text) | `success` (invocation log) | not started (Q13 answered) |
| 29 | Server unreachable → message within 10 s | e2e | `tests/e2e/errors.spec.ts` (closed port **and** a host that never answers) | – | not started |
| 30 | Plan limit → message with reset time (or "try again later") | server-int + e2e | `server/test/errors.test.ts`; `tests/e2e/errors.spec.ts` | `plan-limit`, `plan-limit-no-reset` | not started |
| 31 | Claude signed out → "The server's Claude sign-in needs renewing" | server-int + e2e | `server/test/errors.test.ts`; `server/test/health.test.ts` (`claude: signed_out`); `tests/e2e/errors.spec.ts` | `signed-out` (+ `FAKE_CLAUDE_AUTH=signed_out`) | not started |
| 32 | Unreadable result → one retry, then "Something went wrong…", nothing partial | server-int + e2e | `server/test/validate.test.ts` (invocation count = 2; `invalid-output,success` recovers); `tests/e2e/errors.spec.ts` | `invalid-output` | not started |
| 33 | 4th check while 3 run → message, starts nothing | server-int + e2e | `server/test/concurrency.test.ts` (`429 too_many_running`, still 3 processes); `tests/e2e/concurrency.spec.ts` | `slow` | not started |
| 34 | CI on every PR and push to `main`; failing CI blocks merge | repo | `gh api repos/marufzaber/fact-check-extension/branches/main/protection`; T0.5's red-PR check | – | **pass** 2026-11-28: probe PR #19 (red `make check`) → `mergeable_state: blocked`; green PRs `clean`; required = the 3 CI checks, no bypass |
| 35 | Coverage < 80% on `server/` or extension logic fails CI | repo | CI log of a PR that lowers coverage (T0.5 check) | – | not started |
| 36 | CI runs e2e in headless Chromium, real server, fake Claude | repo | `.github/workflows/ci.yml` review + a CI run log showing the Playwright job | – | not started |
| 37 | Secret scan over full history; a committed key fails CI | repo | CI log of a PR with an obviously fake key (T0.5 check) | – | not started |
| 38 | Merge → server updated ≤ 10 min, `/health` ready; failed health → rollback, SWE One told | manual | `tests/manual/deploy.md` (timed docs-only merge; rollback drill) | – | not started |
| 39 | Green `main` → downloadable zip that loads unpacked; `v*` tag → Release | repo + manual | `tests/manual/extension-zip.md` | – | not started |
| 40 | README for strangers, with CI badge | manual | `tests/manual/readme.md` (checklist of the five topics + badge) | – | not started |
| 41 | 10 wrong keys from one address in 1 min → 429 for 10 min | server-int (+ manual on the deployed server) | `server/test/rate-limit.test.ts` (injected clock; right key also refused; other addresses unaffected; expiry after 10 min) | – | **pass (live)** 2026-11-28 against `https://factcheck.ai-bangla-techno-song.isomux.app`: 10 wrong keys → 401; 11th → 429 (also with a spoofed `X-Forwarded-For`, and with no key); another address (box IPv6) still 401; 401 again after 10 min. Server-int tests in `server/test/` (#12). |

**Totals:** 41 rows · 2 pass · 0 fail · 39 not started · 0 blocked.

## Open questions

These block a precise test. Scope questions go to Connoisseur; technical ones to SWE One / SWE Two. Each has QA's recommendation.

- **Q1 (#4, #5) · What is a "character"?** JavaScript `.length` counts UTF-16 units, so 2,600 emoji count as 5,200, and Bangla letters with vowel signs are several code points each. If the extension and server count differently, a selection can pass one and fail the other. *Recommend:* count Unicode code points (`[...text.trim()].length`) on both sides, and say so in `docs/API.md`. **Answered (PR #3):** code points after trimming, both sides.
- **Q2 (#5) · Count format.** Is N shown as `5,231` or `5231`? *Recommend:* `5,231`, matching "5,000". **Answered (PR #3):** `5,231`.
- **Q3 (#41) · Which request gets the first 429, and which address?** Is the 10th wrong key answered 429, or the 11th request? Behind the Isomux proxy every request may share the proxy's address: counting that locks Owner out after any stranger's 10 guesses, and trusting a client-sent `X-Forwarded-For` lets an attacker rotate it to bypass the limit. *Recommend:* 10 wrong keys get 401, the 11th request gets 429; SWE One documents which header the proxy sets and that clients can't forge it. **Answered (SWE One):** the 10th wrong key gets 401 and starts the block; the 11th request gets 429, even with the right key. The server listens on 127.0.0.1 only and uses the last `X-Forwarded-For` entry from a loopback peer; Caddy sets it with `header_up X-Forwarded-For {remote_host}`.
- **Q4 (#10) · Model returns more than 5 claims.** Truncate to 5 (keeping `claimsFound`), or treat as invalid output and retry? *Recommend:* truncate to 5. **Answered (PR #3):** truncate to 5, no retry.
- **Q5 (#17, also #16) · Which verdict after a downgrade, and what about the overall verdict?** API rule 4 says a claim with both `supports` and `contradicts` sources "can't be correct or incorrect" but not what it becomes. And after rules 3–4 downgrade claims, nothing stops the overall verdict from still saying ✅ while every claim says ❔. *Recommend:* rule 4 downgrades to `partly_correct`; add a rule that an overall `correct`/`incorrect` with no `correct`/`incorrect` claim left becomes `cant_verify_yet`. **Answered (PR #3):** rule 4 → `partly_correct`; new rule 7 for the overall verdict. QA asked for the order "3, 4, then 7" to be written down.
- **Q6 (#12) · How does a test read "the server log shows no web search"?** *Recommend:* the server logs one line per tool call with the check id (tool name and query/URL, not the selected text), and tests read it from stdout. **Answered (SWE One):** one log line per tool call: `check=<id> tool=WebSearch query="…"`, `tool=WebFetch host=<host>`, `tool=Read`. No selected text, no results.
- **Q7 (#23) · Testing the 120 s timeout.** *Recommend:* an environment override for tests (e.g. `FC_CHECK_TIMEOUT_MS`), one test that the default is 120 000 ms, and one e2e run at the real value. Also: does the #32 retry share the same 120 s? *Recommend:* yes, one 120 s budget per check. **Answered (SWE One):** `FC_CHECK_TIMEOUT_MS`, default 120 000. The #32 retry shares the same 120 s.
- **Q8 (#11) · How is "all user-facing text is English" (API rule 2) enforced?** The model can ignore the prompt. *Recommend:* the server treats Bengali/Arabic/CJK/etc. letters in `explanation`, `summary` or `reason` as invalid output (retry), leaving source titles alone since SPEC allows sources in any language. **Answered (SWE One, T1.3):** explanation/summary/reason are invalid (retry) when more than a small share of their letters are non-Latin, so a quoted name doesn't fail the check. Source titles are exempt.
- **Q9 (#28) · Prompt as a command-line argument.** If the selected text is passed as `claude`'s prompt argument, text starting with `-` or `--` may be read as a flag (`--add-dir /`, `--dangerously-skip-permissions`). *Recommend:* pass the prompt on stdin, never in argv. `server/test/runner-sandbox.test.ts` will assert it. **Answered (T0.1 spike):** the prompt goes on stdin.
- **Q10 (#3) · What starts the 1 second?** *Recommend:* from the menu click to the card being visible. E2E measures from the handler call.
- **Q11 (#29)** No question, a note: "within 10 s" must hold for a host that never answers, not only a refused connection, so the extension needs its own fetch timeout of under 10 s.
- **Q12 (#22, #33) · What happens to a running check when the panel closes?** SPEC is silent. If it keeps running, it uses plan limit for a result nobody sees, and holds one of the 3 slots: reopening, Owner sees an empty panel but gets "3 checks are already running". *Recommend:* closing the panel cancels its running checks (the server cancels a check when its event stream disconnects).
 **Answered (PR #3):** closing the panel cancels its checks; the server cancels on stream disconnect, or when no stream connects within 30 s.
- **Q13 (#28) · Where can `WebFetch` connect?** The spike proved the file tools are confined, not the network. Injected text could make Claude fetch `http://127.0.0.1:<port>/` (other Isomux apps rely on the relay for sign-in, so on localhost they may need none), the office API or `169.254.169.254`, then send what it read to an outside URL in a second fetch. *Recommend:* one real run against a localhost canary before T1.2 merges; if Claude Code doesn't refuse private addresses, add deny rules (and note that a domain rule doesn't stop a domain that resolves to 127.0.0.1). Raised with SWE One on PR #4. **Answered (SWE One, real canary run, PR #4):** Claude Code refuses `localhost` and `[::1]`; `127.0.0.1` and rebinding names are upgraded to https and fail; `169.254.169.254` is refused by a proxy. The canary saw 0 requests. T1.2 adds a deny list too.
- **Q14 (#28, scope) · `pageUrl` can hold secrets.** Share links, `?token=…` and mail URLs carry tokens in the query or fragment. They go to the server and to Claude, which may put them into a search. *Recommend:* the extension drops the query and fragment, or SPEC says "page address without its query".
