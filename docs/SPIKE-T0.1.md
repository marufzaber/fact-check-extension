# T0.1 spike: Claude Code from an Isomux app process

Date: 2026-11-28 · SWE One · Answers SPEC §6 open questions 1–3.

## Method

A throwaway Isomux app (`fc-spike`, a 70-line Bun server, not in the repo, deleted after the spike) ran `claude -p` in a fresh empty temporary folder per run and saved the stream. Four real runs on Owner's plan: a no-tool "OK", a 3-claim text check, an image check with an injection attempt, and a confinement test. Recordings: `tests/fixtures/real/`.

## Answers

**1. Can an Isomux app process run Claude Code on Owner's plan? Yes.**
- Apps run as the `isomux` user with `HOME=/home/isomux`, no `CLAUDE_CONFIG_DIR`, and no `claude` on `PATH`.
- `claude` is the binary Isomux ships: `/opt/isomux/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude` (2.1.319), used unmodified. The server takes its path from `CLAUDE_PATH`.
- With `CLAUDE_CONFIG_DIR=/home/isomux/.claude`, `claude auth status` reports a claude.ai sign-in (`apiKeySource: none`, i.e. OAuth, no API key), Max plan. It is the **same account and organisation** as the agents' sign-in (`~/.isomux/provider-homes/<owner>/claude`); checked by comparing hashes, without printing either. So fact checks share Owner's plan limits with the agents, as SPEC §6 says.
- Without `CLAUDE_CONFIG_DIR`, Claude Code looks for `~/.claude.json`, warns that it is missing, but still works. The server sets `CLAUDE_CONFIG_DIR` explicitly.
- Claude Code holds and refreshes its own token. The server never reads it.

**2. Is the app's HTTPS address reachable from outside? Yes, but only behind the Isomux sign-in.**
- `https://<app>.ai-bangla-techno-song.isomux.app` answers, but every request without an Isomux app-session cookie gets `302` to the office sign-in. There is no "public app" setting.
- The relay passes our `Authorization` header through to the app, but it refuses any POST whose `Origin` isn't the app's own origin. An extension's POST carries `Origin: chrome-extension://…`, so `POST /checks` and `/cancel` would be refused even with a valid cookie.
- The app session cookie lasts at most 30 days and needs a browser sign-in to renew.
- See "Decision needed" below.

**3. Speed.** Wall-clock from spawn to exit, measured from the app:
| Run | Tools used | Time |
|---|---|---|
| "Reply OK", no tools | none | 4.0 s |
| 3 claims, text | 3 × WebSearch, 1 × WebFetch | 17.4 s |
| image quote card | 1 × Read | 7.5 s |
| confinement test | 2 × Read (refused) | 6.4 s |

Start-up is about 2.5 s. The 120 s timeout leaves plenty of room. Keep it.

**Cancel:** `SIGTERM` to a run mid-search ended the process in 53 ms (exit 143), well inside the 3 s of #21.

## Exact flags (for T1.2)

Run in a new empty `mkdtemp` folder (the image, when there is one, is written there as `image.<ext>`), prompt on stdin, env `CLAUDE_CONFIG_DIR=/home/isomux/.claude`:

```
claude -p
  --output-format stream-json --verbose
  --model sonnet
  --restricted                      # no shell/code tools; ignores user/project/local settings; file tools confined to cwd
  --safe-mode                       # no CLAUDE.md, skills, installed plugins, hooks, MCP, custom agents/commands
  --tools WebSearch,WebFetch,Read   # the only built-in tools that exist in the run
  --allowedTools WebSearch,WebFetch,Read
  --strict-mcp-config               # no MCP servers (none passed)
  --setting-sources ""              # no user/project/local settings
  --disable-slash-commands          # no skills or commands
  --no-session-persistence          # nothing kept on disk
  --no-chrome
  --permission-mode dontAsk --permission-prompts none   # anything not allowed is denied, nobody is asked
```

The `init` event confirms it: `tools: ["Read","WebFetch","WebSearch"]`, `mcp_servers: []`, `skills: []`, `slash_commands: []`, `permissionMode: "dontAsk"`. Only Claude Code's own built-in plugins remain (telemetry, privacy and so on), which ship inside the binary.

Confinement, tested directly (not just trusting the model): `Read /tmp/<file>` and `Read <cwd>/../<file>` both fail with "outside <cwd>; --restricted confines the file tools to the working directory". There is no shell or write tool to call. A prompt injection in the post text was also refused by the model.

## What the stream gives the server

- `system/init`: tools, model, permission mode (checked at start).
- `assistant` → `tool_use` `WebSearch {query}` → progress "Searching: <query>".
- `user` → `tool_use_result {query, results[].content[] {title,url}}` → search URLs for the tool log (#16).
- `assistant` → `tool_use` `WebFetch {url}` → progress "Reading: <host>"; `tool_use_result {code, bytes, result}` → fetched URL for the tool log.
- `rate_limit_event {rate_limit_info {status, resetsAt (epoch s), rateLimitType}}` → plan limit and reset time (#30).
- `result {subtype, is_error, result, duration_ms}` → the final answer text.
- Search result URLs can differ in case or host from the canonical page (`https://Www.wikipedia.org/wiki/…`): the source check must normalise host case.

## Decision needed: how the extension reaches the server

| Option | How | For | Against |
|---|---|---|---|
| **A. Direct HTTPS host, outside the Isomux sign-in (recommended)** | Owner adds one Caddy site block as root (`factcheck.ai-bangla-techno-song.isomux.app` → the app's localhost port, reusing the existing wildcard certificate) | Exactly what SPEC §5 describes: access key + HTTPS + the #41 brute-force limit. Plain `fetch` from the extension, no cookies. | One root step for Owner. The installer manages the Caddyfile, so an Isomux upgrade could drop the block (the deploy health check from T1.6 would catch it). The server faces the internet directly. |
| B. Through the Isomux relay | Owner signs in to the app URL in Chrome; the extension sends the cookie and rewrites `Origin` with `declarativeNetRequest` | Two locks (Isomux sign-in plus the access key) and no root step | Depends on Chrome letting an extension rewrite `Origin`, which works around an Isomux CSRF check. A new failure ("sign in to Isomux again") every ≤ 30 days that the SPEC doesn't have. Can't be tested without Owner's browser. |

## Correction and follow-up (T1.2): network reach

The WebFetch canary test in the PR #4 discussion ran in an **agent** shell, which has Isomux's own egress proxy in `HTTPS_PROXY` (with `NO_PROXY=localhost,127.0.0.1,::1`). An Isomux **app** has no proxy variables, so that result ("169.254.169.254: proxy refused the connection") doesn't hold for the server. What does hold: Claude Code itself refuses `localhost` and `[::1]`, and upgrades `http://` to `https://`.

So the server now runs its own **egress proxy** (`server/src/egress-proxy.ts`) and gives every Claude Code run `HTTPS_PROXY`/`HTTP_PROXY` pointing at it, with no `NO_PROXY`. The proxy allows only `CONNECT` to port 443, resolves names itself, refuses any answer that contains a loopback, private, link-local, metadata, CGNAT, multicast, documentation or reserved address (IPv4 and IPv6, including v4-mapped, NAT64 and 6to4 forms) or one of this box's own public addresses, and connects to the exact address it checked, which defeats DNS rebinding. Verified with real Claude Code and the agent proxy variables removed: all API traffic and WebFetch went through it, `https://example.com/` worked, and `127.0.0.1`, a rebinding name and `169.254.169.254` were refused with 0 requests reaching a local canary (`tests/fixtures/real/webfetch-egress-proxy.jsonl`). The `--settings` deny list considered earlier is not used.
