# Fact Check

[![CI](https://github.com/marufzaber/fact-check-extension/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/marufzaber/fact-check-extension/actions/workflows/ci.yml)

**Highlight a claim on any website, right-click, and get a verdict with sources in seconds.**

Fact Check is a Chrome extension. Select text on Facebook, X, a news site or anywhere else (or right-click an image such as a meme or quote card), choose **Fact Check**, and Chrome's side panel shows:

- a verdict: ✅ Correct · ❌ Incorrect · ⚠️ Partly correct / misleading · ❔ Can't verify yet · 💬 Not checkable
- a confidence level (High / Medium / Low)
- a short explanation in English, whatever language the post is in
- a breakdown of up to 5 separate claims
- links to the sources Claude found or opened during that check

![A finished check: an overall ⚠️ verdict with a ✅, a ❌ and a 💬 claim, and two sources](docs/images/check-result.png)

> **Status:** v0.1 (Phase A), a personal tool. Install it from the [latest release](https://github.com/marufzaber/fact-check-extension/releases/latest). Not on the Chrome Web Store. **Have an Isomux office?** [Set it up yourself in about 15 minutes](#set-it-up-yourself-on-isomux-about-15-minutes).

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
- **No invented links.** The server drops any source that didn't come up in that check's own searches or page reads. A verdict left with no sources becomes ❔.
- **No forced verdicts.** "I ate rice" is 💬 *Not checkable*, not ❌. Unsettled news is ❔, not a guess.
- **Disagreement is shown.** When sources conflict, you see both sides.
- **The overall verdict follows fixed rules.** The server works it out from the individual claims (opinions and personal remarks don't count), so the same post gets the same answer every time.
- **The post can't take control.** Claude Code runs with web search and page reading only, behind a filter that blocks the server's own network. Text in a post that tries to give instructions is just checked like any other claim.

## Set it up yourself on Isomux (about 15 minutes)

> **Use your own Claude account and your own server.** Anthropic's terms let a Claude subscription serve only its owner. Don't share your server or your access key with anyone.

This guide is for anyone with a **[Hosted Isomux](https://isomux.com)** office. Your office's AI agent does the server work. You do one copy-paste as root, then install the extension. Each check uses your own Claude plan's limits, the same plan as your Isomux agents. Results are never stored, in the browser or on the server. The server's short-lived log notes only which tools ran and which sites were read, never your text or the search words.

### What you need
- A Hosted Isomux office. Its address looks like `https://<your-office>.isomux.app`.
- **Claude signed in on the Office-wide card** in that office: **Integrations → Model providers → Office-wide** (office owners only), with a Claude Pro or Max plan. A *Personal* sign-in isn't used by the server.
- The **administrator key file** you saved when you signed up for Hosted Isomux. You need it once, for the root step.
- Google Chrome on a Mac or Windows computer.

### Step 1: Ask your Isomux agent to install the server (5 minutes)
Open any Claude agent in your office and send it this message, word for word:

> Please set up the Fact Check server from https://github.com/marufzaber/fact-check-extension for me, following "Set it up yourself on Isomux" in its README and docs/DEPLOY.md:
> 1. Clone the latest release tag into `~/fact-check` and run `bun install --frozen-lockfile --production` there.
> 2. Register an Isomux app named `fact-check` with the command `sh deploy/run.sh` and the working folder `~/fact-check`, then start it.
> 3. Check that `http://127.0.0.1:<app port>/health` answers 401 without a key, and, with the key from the app's data folder (never print it), `{"ok":true,"claude":"ready"}`. If it says `signed_out`, tell me to sign Claude in on the Office-wide card under Integrations → Model providers.
> 4. Tell me the release tag you cloned and the port Isomux assigned to this app. Don't show me the access key; the root step shows it.

The agent replies with a release tag (for example `v0.1.1`) and a port number (for example `21000`). Write both down.

*Why a root step?* Isomux app addresses only open for people signed in to your office, and the extension can't sign in. So the server needs its own address, which takes one change to the web server as root.

### Step 2: Give the server its own address (5 minutes, one time)
1. On your computer, open **Terminal** (Mac) or **PowerShell** (Windows), and connect as root with your administrator key file:
   `ssh -i <path to your key file> root@<your-office>.isomux.app`
   On a Mac you can type `ssh -i `, drag the key file from Finder into the window, then type ` root@<your-office>.isomux.app` and press Enter.
2. Paste this command, with **your tag and port** from step 1 in place of `v0.1.1` and `21000`, and press Enter:
   ```
   rm -rf /root/fact-check-setup && git clone -q --depth 1 --branch v0.1.1 https://github.com/marufzaber/fact-check-extension /root/fact-check-setup && bash /root/fact-check-setup/deploy/setup-caddy.sh 21000
   ```
   Root runs a fresh copy of the release from GitHub, not the agent's copy, which your agents could change. The script:
   - adds the address `https://factcheck.<your-office>.isomux.app`, reusing your office's existing HTTPS certificate;
   - checks the change, and **undoes it by itself** if anything goes wrong;
   - ends with `DONE. The Fact Check address is https://factcheck.<your-office>.isomux.app and answers 401 (401 means it works).`, followed by **your access key**.
3. **Save the access key in your password manager.** It's the password that lets your extension, and only your extension, use your Claude plan. Then type `exit`.

To undo it later, connect again as root and run the same script with `--undo`, for example:
`bash /root/fact-check-setup/deploy/setup-caddy.sh --undo`
It removes only what setup added, and it's safe however many times you ran setup.

### Step 3: Install the extension (5 minutes)
1. Download **fact-check-extension.zip** from the [latest release](https://github.com/marufzaber/fact-check-extension/releases/latest) and unzip it. Move the folder somewhere permanent, such as Documents.
2. In Chrome, go to `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked** and pick the unzipped folder.
3. On any web page, select some text, right-click it and choose **Fact Check**. The side panel asks you to set up: click **Settings**.
4. Enter the server address `https://factcheck.<your-office>.isomux.app` and your access key, then click **Save**. Chrome asks to "Read and change all your data on all websites"; the extension uses this only to download images you right-click. Click **Allow**.
5. Click **Test connection**. You should see **Connected**.

![The settings page after a successful Test connection](docs/images/settings-connected.png)

### Step 4: Use it
Select a claim on any website (or right-click an image), right-click, and choose **Fact Check**. The full user guide, with troubleshooting and a 10-minute demo, is in **[docs/INSTALL.md](docs/INSTALL.md)**.

### Updating
- **Server:** ask your Isomux agent: *"Update the Fact Check server in ~/fact-check to the latest release tag, run bun install, restart the fact-check app and check /health."* The address and the key stay the same.
- **Extension:** download the new zip, replace the folder's contents, then click ↻ on Fact Check in `chrome://extensions`.

### If something goes wrong
| You see | Likely cause | Fix |
|---|---|---|
| Can't reach your fact-check server | The root step wasn't done, or an Isomux upgrade removed its one line | Repeat step 2 (it's safe to run again) |
| The server's Claude sign-in needs renewing | Claude isn't signed in on the Office-wide card | Sign in again under **Integrations → Model providers → Office-wide** |
| Your Claude plan limit is reached | Checks share your plan with your agents | Wait for the reset time shown |
| Wrong access key | A typo, or spaces copied with the key | Paste the key again |

Not using Isomux? You need a Linux server with Claude Code signed in to your own account, Bun, and HTTPS in front of the app. [docs/DEPLOY.md](docs/DEPLOY.md) explains how the pieces fit.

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
