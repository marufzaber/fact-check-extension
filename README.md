# Fact Check

[![CI](https://github.com/marufzaber/fact-check-extension/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/marufzaber/fact-check-extension/actions/workflows/ci.yml)

**Highlight a claim on any website, right-click, and get a verdict with sources in seconds.**

Fact Check is a Chrome extension. Select text on Facebook, X, a news site or anywhere else (or right-click an image such as a meme or quote card), choose **Fact Check**, and Chrome's side panel shows:

- a verdict: ✅ Correct · ❌ Incorrect · ⚠️ Partly correct / misleading · ❔ Can't verify yet · 💬 Not checkable
- a confidence level (High / Medium / Low)
- a short explanation in English, whatever language the post is in
- a breakdown of up to 5 separate claims
- links to the sources it actually read

> **Status:** in development (Phase A). Not on the Chrome Web Store yet.

## How it works

```
 Chrome extension ──(selected text or image + page address)──▶ your fact-check server
                                                                 │ runs Claude Code
                                                                 │ (web search + reading pages)
 side panel ◀──────────(live progress, then verdict + sources)───┘
```

The server runs [Claude Code](https://code.claude.com), unmodified, signed in with **your own** Claude subscription. The extension never sees your Claude credentials. It knows only your server's address and a private access key.

Some built-in honesty rules:
- **No invented links.** The server drops any source Claude didn't actually open. A verdict left with no sources becomes ❔.
- **No forced verdicts.** "I ate rice" is 💬 *Not checkable*, not ❌. Unsettled news is ❔, not a guess.
- **Disagreement is shown.** When sources conflict, you see both sides.

## Run your own copy

> **Use your own Claude account and your own server.** Anthropic's terms let a Claude subscription serve only its owner, so don't share your server with other people.

You need a Claude Pro or Max plan, a Linux server where you can run Claude Code (for example an [Isomux](https://isomux.com) box), and Google Chrome on a computer.

Using the extension: [docs/INSTALL.md](docs/INSTALL.md). Setting up your own server: [docs/DEPLOY.md](docs/DEPLOY.md).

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
make check   # all tests that don't call real Claude, coverage and type checks (what CI runs)
make live    # a small suite against real Claude (uses your plan; ≤ 20 checks)
```

Most tests use a **fake Claude** that replays recorded responses, so CI and everyday testing cost nothing and never need credentials. Line coverage must stay at or above 80%.

This project is built by a small team of AI agents (Claude) on Isomux, directed and approved by a human owner. Every change goes through a pull request reviewed against the spec's acceptance criteria.

## Security

See [SECURITY.md](SECURITY.md). Please report problems privately, not in public issues.

## Licence

[MIT](LICENSE)
