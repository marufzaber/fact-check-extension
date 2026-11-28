# Fact Check

[![CI](https://github.com/marufzaber/fact-check-extension/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/marufzaber/fact-check-extension/actions/workflows/ci.yml)

**Highlight a claim on any website, right-click, and get a verdict with sources in seconds.**

Fact Check is a Chrome extension. Select text on Facebook, X, a news site or anywhere else (or right-click an image such as a meme or quote card), choose **Fact Check**, and Chrome's side panel shows:

- a verdict: ✅ Correct · ❌ Incorrect · ⚠️ Partly correct / misleading · ❔ Can't verify yet · 💬 Not checkable
- a confidence level (High / Medium / Low)
- a short explanation in English, whatever language the post is in
- a breakdown of up to 5 separate claims
- links to the sources it actually read

![A finished check: an overall ⚠️ verdict with a ✅, a ❌ and a 💬 claim, and two sources](docs/images/check-result.png)

> **Status:** v0.1 (Phase A), a personal tool. Install it from the [latest release](https://github.com/marufzaber/fact-check-extension/releases/latest). Not on the Chrome Web Store.

## How it works

```
 Chrome extension ──(selected text or image + page address)──▶ your fact-check server
                                                                 │ runs Claude Code
                                                                 │ (web search + reading pages)
 side panel ◀──────────(live progress, then verdict + sources)───┘
```

The server runs [Claude Code](https://code.claude.com), unmodified, signed in with **your own** Claude subscription. The extension never sees your Claude credentials. It knows only your server's address and a private access key.

Progress shows live while Claude searches and reads, and most checks take 10–20 seconds:

![The side panel mid-check, showing live steps](docs/images/check-in-progress.png)

Some built-in honesty rules:
- **No invented links.** The server drops any source Claude didn't actually open. A verdict left with no sources becomes ❔.
- **No forced verdicts.** "I ate rice" is 💬 *Not checkable*, not ❌. Unsettled news is ❔, not a guess.
- **Disagreement is shown.** When sources conflict, you see both sides.
- **The overall verdict follows fixed rules.** The server works it out from the individual claims (opinions and personal remarks don't count), so the same post gets the same answer every time.
- **The post can't take control.** Claude Code runs with web search and page reading only, behind a filter that blocks the server's own network. Text in a post that tries to give instructions is just checked like any other claim.

## Run your own copy

> **Use your own Claude account and your own server.** Anthropic's terms let a Claude subscription serve only its owner, so don't share your server with other people.

You need:
- a Claude Pro or Max plan;
- a Linux server where Claude Code is installed and signed in with *your* account (for example an [Isomux](https://isomux.com) box);
- a domain name for the server with HTTPS (the guide uses Caddy);
- Google Chrome on a computer.

Steps:
1. **Server:** follow [docs/DEPLOY.md](docs/DEPLOY.md). The server makes its own random access key on first start.
2. **Extension:** follow [docs/INSTALL.md](docs/INSTALL.md). Download the zip from the latest release, load it in Chrome, enter your server address and key, then click **Test connection**.

![The settings page after a successful Test connection](docs/images/settings-connected.png)

Each check uses your own Claude plan's limits. Checks are never stored: not in the browser, not on the server.

## Development

| Path | What |
|---|---|
| [`SPEC.md`](SPEC.md) | What we are building, with numbered pass/fail acceptance criteria |
| [`PLAN.md`](PLAN.md) | Tasks and milestones |
| [`docs/API.md`](docs/API.md) | Contract between the extension and the server |
| [`CLAUDE.md`](CLAUDE.md) | Rules for the AI agents that build this project |
| `server/` | The fact-check service (Bun + TypeScript) |
| `extension/` | The Chrome extension (Manifest V3, plain JavaScript, no build step) |
| `tests/` | Acceptance map, the fake Claude, fixtures, end-to-end tests |

```sh
bun install
make check        # all tests that don't call real Claude, coverage and type checks (what CI runs)
make e2e          # extension end-to-end tests in headless Chromium, with the fake Claude
make live         # a small suite against real Claude (uses your plan; at most 20 checks)
make package      # build fact-check-extension.zip
make screenshots  # regenerate docs/images/
```

[`tests/ACCEPTANCE.md`](tests/ACCEPTANCE.md) shows which test covers each of the spec's acceptance criteria, and whether it passes.

Most tests use a **fake Claude** that replays recorded responses, so CI and everyday testing cost nothing and never need credentials. Line coverage must stay at or above 80%.

This project is built by a small team of AI agents (Claude) on Isomux, directed and approved by a human owner. Every change goes through a pull request reviewed against the spec's acceptance criteria.

## Security

See [SECURITY.md](SECURITY.md). Please report problems privately, not in public issues.

## Licence

[MIT](LICENSE)
