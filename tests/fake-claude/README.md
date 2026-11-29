# Fake Claude

`tests/fake-claude/claude` stands in for the real `claude` executable in every test except the live suite. It never calls a model or the network, so tests cost nothing and need no credentials. Point the server at it with `CLAUDE_PATH=tests/fake-claude/claude`.

It behaves like `claude -p --output-format stream-json --verbose`: it writes one JSON message per line (`system`/`init`, `assistant` messages with `text` or `tool_use` blocks, `user` messages with `tool_result` blocks, and a final `result`), then exits.

It needs [Bun](https://bun.sh) on `PATH`.

## Choosing a fixture

1. A `fake-fixture:<name>` marker anywhere in the prompt wins. E2E tests use this to pick a fixture per check without restarting the server: select text that contains the marker.
2. Otherwise `FAKE_CLAUDE_FIXTURE=<name>`. A comma list (`invalid-output,success`) is a **sequence**: invocation 0 gets the first entry, invocation 1 the second, and the last one repeats. Sequences need `FAKE_CLAUDE_LOG` or `FAKE_CLAUDE_STATE_DIR` to count invocations.
3. Otherwise `success`.

`<name>` is a file in `fixtures/` (without `.json`), or a path to a `.jsonl` recording, which is replayed line by line unchanged (for example a scrubbed real recording from `tests/fixtures/real/`).

## Fixtures

| Fixture | What it does | Exit | Criteria |
|---|---|---|---|
| `success` | One true claim (Russia, largest country): 1 search, 1 fetch, a valid ✅ result | 0 | #7, #8, #15 |
| `success-fenced` | Same, with the JSON wrapped in a ` ```json ` fence, as models often do | 0 | #32 |
| `multi-claim` | 5 claims returned, `claimsFound: 8` | 0 | #10 |
| `too-many-claims` | Breaks API rule 1: returns 7 claims | 0 | #10 |
| `not-checkable` | Personal claim, **no tool calls**, 💬 `personal` | 0 | #12 |
| `mixed` | 💬 personal claim + ✅ Padma Bridge claim with a source | 0 | #13 |
| `disagreement` | Breaks API rule 4: a `correct` claim whose sources both support and contradict | 0 | #17 |
| `invented-source` | Cites a URL never searched or fetched. Claim 1 keeps another source; claim 2 relies only on the invented one | 0 | #16 |
| `fetch-error` | A fetch gets HTTP 403; the result cites only the search result | 0 | #16 |
| `image` | `Read`s the image path found in the prompt, then searches; ❌ on a false statistic | 0 | #19 |
| `invalid-output` | Answers in prose, not JSON | 0 | #32 |
| `invalid-shape` | JSON with unknown verdict labels and missing fields | 0 | #9, #32 |
| `plan-limit` | `rate_limit_event` (`status: rejected`, `resetsAt` fixed at 2026-11-28 14:00 UTC, in Unix seconds), an `assistant` message with `error: "rate_limit"`, an error `result` | 1 | #30 |
| `plan-limit-soon` | Same, resetting one hour from now (`"+3600"`): always inside the server's 7-day bound. Use it for e2e against the real server | 1 | #30 |
| `plan-limit-no-reset` | Same, without `resetsAt` | 1 | #30 |
| `signed-out` | `assistant` with `error: "authentication_failed"` ("Invalid API key · Please run /login"), error `result` | 1 | #31 |
| `signed-out-expired` | Same, with the expired-OAuth-token wording | 1 | #31 |
| `slow` | One search, then hangs until killed | – | #20–#23, #33 |
| `crash` | Error on stderr, no `result` message | 1 | #32 |

Each fixture file has a `description` and a list of `steps`. The fake turns each step into the messages real Claude Code writes:

| Step | Becomes |
|---|---|
| `{"text": "…"}` | an `assistant` text block |
| `{"search": "query", "results": [{title, url}], "summary"?}` | a `WebSearch` `tool_use` (`{query, mode: "standard"}`), then its `tool_result` (`Web search results for query: …` text, and `tool_use_result: {query, results, durationSeconds, searchCount}`) |
| `{"fetch": "url", "code"?, "summary"?}` | a `WebFetch` `tool_use`, then its `tool_result` (`tool_use_result: {bytes, code, codeText, result, durationMs, url}`; `code` ≥ 400 gives an error result) |
| `{"parallel": [step, …]}` | several `search`/`fetch`/`read` calls at once: every `tool_use` first, then the answers in a **different order**, as real Claude Code does |
| `{"read": "$IMAGE"}` | a `Read` `tool_use` on the image path named in the prompt (or the image file in the working folder). The fake really reads the file: base64 image result when it exists, `File does not exist.` when not, and with `--restricted` a path outside the working folder gets `permission_denied`, like the real one |
| `{"thinking": true}` | a `thinking_tokens` system message and an `assistant` `thinking` block |
| `{"result": {…}, "fenced"?}` or `{"resultText": "…"}` | an `assistant` text block, then the `result` message (`result` holds the text; `structured_output` holds the object when `--json-schema` was passed) |
| `{"planLimit": {"resetsAt"?, "text"?}}` (`resetsAt`: Unix seconds, or `"+N"` = N seconds from now), `{"signedOut": {"text"?}}` | the error messages above |
| `{"sleep": ms}`, `{"hang": true}`, `{"stderr": "…"}`, `{"raw": {…}}` | pause, hang until killed, write to stderr, emit a message as is |

The file's `exitCode` (default 0) is the exit code. Like every real run, a fixture also sends one `rate_limit_event` with `status: "allowed"` after the first assistant message (`"rateLimitEvent": false` turns that off). **Only `status: "rejected"` means the plan limit is reached.**

## Environment variables

| Variable | Effect |
|---|---|
| `FAKE_CLAUDE_FIXTURE` | Fixture name, path, or comma-separated sequence (above) |
| `FAKE_CLAUDE_LOG` | Appends one JSON line per event: `start` (`pid`, `index`, `fixture`, `argv`, `cwd`, `promptArg`, `stdin`, `envNames`), `signal`, `exit`. **Environment variable names only, never values**, so a test can check that the access key isn't passed down to Claude without the log holding it. |
| `FAKE_CLAUDE_STATE_DIR` | Where invocation counters live (default `$FAKE_CLAUDE_LOG.state`) |
| `FAKE_CLAUDE_STEP_MS` | Pause between messages, default 50 ms, so progress events arrive over time (#7). `0` for fast tests |
| `FAKE_CLAUDE_IGNORE_SIGTERM` | `1` = ignore SIGTERM, so tests can prove the server escalates to SIGKILL within 3 s (#21) |
| (stdin, like the real 2.1.319) | text input (`-p` without `--input-format stream-json`) gives up after 3 s with no data and fails with "Input must be provided"; stream-json input waits for its message as long as it takes |
| `FAKE_CLAUDE_EXIT_DELAY_MS` | stay alive this long after the last message before exiting (real Claude Code takes ~0.5 s), so tests can prove the server acts on the result without waiting for the exit |
| `FAKE_CLAUDE_AUTH` | `signed_out` makes `claude auth status` report `loggedIn: false` (exit 0, like the real one) (#31) |

How tests use the log: no `start` line after a 401 (#25); two `start` lines for one check after invalid output (#32); never more than 3 live `pid`s (#33); `argv`, `cwd` and `envNames` for the sandbox rules (#28); `pid` gone within 3 s of cancel (#21).

## Like the real command line

So the server can't pass flags real Claude Code would reject, the fake parses arguments the way `claude` does (Claude Code 2.1.x):
- only `-p`/`--print` with `--output-format stream-json`; without `--verbose` it fails with real Claude Code's error;
- an unknown option fails (`error: unknown option '…'`);
- **a prompt argument starting with `-` is read as an option**, and a variadic option (`--tools`, `--allowedTools`, `--disallowedTools`, `--add-dir`, …) swallows the arguments after it, prompt included. Pass the prompt on stdin, or after `--`;
- with no prompt argument, the prompt is read from stdin to EOF; `--input-format stream-json` reads user messages from stdin;
- `--version` and `auth status [--json|--text]` work.

## Where it comes from, and what's still a guess

The message shapes follow Claude Code's `stream-json` output, the Claude Agent SDK types (`SDKSystemMessage`, `SDKAssistantMessage`, `SDKUserMessage`, `SDKResultMessage`, `SDKRateLimitEvent`, the `WebSearch`/`WebFetch` tool types), and **SWE One's real recordings in `tests/fixtures/real/`** (T0.1). A test checks that each kind of message the fake writes uses only top-level fields the recordings have.

Still best guesses, because no real recording has them yet:
- **plan limit** (`rate_limit_event` `rejected`, `assistant.error: "rate_limit"`) and **signed out** (`assistant.error: "authentication_failed"`). They're hard to record on purpose. The server should rely on `rate_limit_info.status`, the `error` field and `is_error`/`api_error_status`, not on the wording;
- what `--json-schema` adds to the stream;
- a failed `WebFetch` (HTTP 4xx).

When a real one is seen, scrub it, add it to `tests/fixtures/real/`, and update the fake.

## Tests

`fake-claude.test.ts` (run by `make check`) runs every fixture and checks its stream, exit code, result shape against `docs/API.md`, and that the "good" fixtures cite only URLs from their own tool log.
