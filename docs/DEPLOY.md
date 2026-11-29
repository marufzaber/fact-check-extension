# Deploying the server

The server runs as an Isomux app on your Hosted Isomux box and listens on `127.0.0.1:<app port>`. Isomux app addresses sit behind the office sign-in, which an extension can't pass (`docs/SPIKE-T0.1.md`). So the server gets **its own address**, `https://factcheck.<your-office>`, served by a separate Caddy site block. Here `<your-office>` is your office's host name, e.g. `myoffice.isomux.app`.

The first part of this page applies to any Hosted Isomux box. [This repo's own deployment](#this-repos-own-deployment) at the end covers the maintainers' box and its continuous deploy.

## The app

Register it as an Isomux app named **`fact-check`**, with the command `sh deploy/run.sh`, in a clone of this repo. Isomux gives it a port (`<app port>`) that stays fixed for the app's life; the **Apps** page shows it. `deploy/run.sh` finds `claude` and starts `server/src/main.ts`. Apps don't get `claude` on `PATH`, so it falls back to the Claude Code that Isomux ships, unmodified.

## The Claude sign-in

The server runs Claude Code with `CLAUDE_CONFIG_DIR=~/.claude` (override: `FC_CLAUDE_CONFIG_DIR`). On Hosted Isomux, that's where the **Office-wide** Claude sign-in lives: Integrations → Model providers, the Office-wide card (office owners only). A **Personal** sign-in lives in a per-member folder that the server deliberately doesn't use, because it would share a live token with that member's agents. With no sign-in there, the server logs `warning: no Claude sign-in in …` at start, and `/health` says `claude: signed_out`. Fact checks use the plan of the account signed in there.

## The access key

The server makes the key itself on first start: 256 random bits, written as 43 base64url characters.
- **Where:** `$ISOMUX_APP_DATA_DIR/access-key` (`/home/isomux/.isomux/apps/data/fact-check/access-key`), file mode 600, folder mode 700.
- **Logging:** the server logs only *where* the key is, never the key.
- **Override:** `FC_ACCESS_KEY` replaces the file if it's ever set.
- **How you get it:** once, at the end of the root step below. It goes into the extension's Settings.
- **To change it:** delete the file and restart the app; a new key is made.

## The Caddy block

[`deploy/factcheck.caddy`](../deploy/factcheck.caddy) is a template. `deploy/setup-caddy.sh` installs it as `/etc/caddy/factcheck.caddy`, with `FC_HOST` replaced by `factcheck.<your-office>` and `APP_PORT` by the app's port. The installer-managed `/etc/caddy/Caddyfile` gets one extra line at the end: `import /etc/caddy/factcheck.caddy`.

- **HTTPS**: reuses the box's wildcard certificate (`/etc/isomux/tls/`, covers `*.<your-office>`, renewed by Isomux). Plain HTTP gets `403` rather than a redirect.
- **Client address**: `header_up X-Forwarded-For {remote_host}` overwrites whatever the client sent. The server trusts only the *last* X-Forwarded-For entry, and only from a loopback peer (`server/src/client-ip.ts`), so the #41 limit counts real addresses and a stranger can't lock you out or dodge the limit.
- **Most specific host wins**: Caddy routes `factcheck.…` to this block before the `*.…` wildcard that goes to Isomux. Don't name an Isomux app `factcheck`.
- **Reload**: the installer's Caddy runs with `admin off`, so `caddy reload` doesn't work. The script uses `systemctl restart caddy` (the office blinks for about a second).

## The one-time root step

Start the app first: the script refuses if nothing answers on its port.

1. On your own computer, open **Terminal** (Mac) or **PowerShell** (Windows), and connect with the administrator key file you saved at signup:
   `ssh -i <path to your key file> root@<your-office>`
   On a Mac you can type `ssh -i `, drag the key file from Finder into the window, then type ` root@<your-office>`.
   - If you only have the key as text (in a notes app), save it as a file first. Paste `mkdir -p ~/.ssh && pbpaste > ~/.ssh/isomux-admin && echo >> ~/.ssh/isomux-admin && chmod 600 ~/.ssh/isomux-admin` into Terminal **without pressing Enter**, copy the key from your notes, *then* press Enter. `pbpaste` saves whatever is on the clipboard at that moment.
2. Get the script into a folder only root can write, from a release tag, and run it from there:
   `git clone --depth 1 --branch v0.1.1 https://github.com/marufzaber/fact-check-extension /root/fact-check-setup`
   `bash /root/fact-check-setup/deploy/setup-caddy.sh <app port>`
   - **Never run it, as root, from the app's clone** (for example `/home/isomux/…`). Every agent on the box runs as the `isomux` user and can write there. An agent that had been tricked (by a page it read, say) could change the script or the Caddy template, and get root or a route around the office sign-in the next time you run it. The script reads its template from its own folder, so a root-owned clone keeps both out of reach.
   - Use your own fork's address instead if you run one, and a newer tag when there is one. To update an earlier setup clone: `rm -rf /root/fact-check-setup`, then clone again.
   - Usage: `setup-caddy.sh <app port> [office host]`. The office host is detected from the box's wildcard certificate (the `*.<host>` name in `/etc/isomux/tls/cert.pem`), or else from the Caddyfile's `*.<host>` site. If it finds none, or several, it asks you to give it.
   - It refuses, changing nothing, if the port is missing or invalid, the host is invalid, or nothing answers `401` on `127.0.0.1:<app port>/health`.
   - It keeps the Caddyfile as it was before the first run in `/root/Caddyfile.before-factcheck`, writes `/etc/caddy/factcheck.caddy`, adds the `import` line once, and validates.
   - **If Caddy rejects the change, it undoes it and restarts nothing.** Otherwise it restarts Caddy, and undoes the change if Caddy doesn't come back. Either way you're back exactly where that run started.
   - It ends with `DONE. The Fact Check address is https://factcheck.<your-office> and answers 401 (401 means it works).`, then shows the access key.
   - Running it again (say, after an Isomux upgrade dropped the `import` line) is safe.
3. Save the access key in your password manager, type `exit`, and enter the key and the address in the extension's Settings.

**To undo:** connect as in step 1, then run `bash /root/fact-check-setup/deploy/setup-caddy.sh --undo` (clone it again as in step 2 if it's gone). It removes the `import` line and `/etc/caddy/factcheck.caddy`, validates and restarts Caddy, and keeps the rest of the Caddyfile as it is now. That's safe after any number of setup runs. The app itself keeps running.

## If an Isomux upgrade rewrites the Caddyfile

The block is in its own file, so only the `import` line can be lost. Then `factcheck.…` falls through to the wildcard block, and requests get the Isomux sign-in page instead of the server. The extension shows "Can't reach your fact-check server". The fix is to run the root step's script again.

## Certificate renewal

Isomux renews the box's wildcard certificate with its own `isomux-certificate-renew` timer, into `/etc/isomux/tls/`. Both the office blocks and ours load those same files in the same Caddy process, so whatever makes Caddy pick up the renewed certificate for the office covers `factcheck.…` too.

## What the server and the deploy script detect

Nothing in the code names a particular box.
- **The server's self-block** (#28): Claude Code can never reach this box. Every interface address and each global IPv6 /64 is blocked, plus the box's names: `FC_SELF_HOSTS` (comma-separated) if set, otherwise the app's own name and its office's, taken from `ISOMUX_APP_URL` (`https://<app>.<your-office>`). `FC_OFFICE_HOST` overrides the office part. The server logs the names at start (`egress self-block: hosts=…`).
- **`server/deploy.sh`**:
  - It checks health on `FC_HEALTH_URL`, or else `http://127.0.0.1:<the app's port>/health`, with the port taken from the Isomux apps API.
  - It restarts the app through that API.
  - Its public check, which only ever gives a warning, uses `FC_PUBLIC_URL`, or else `https://factcheck.<your-office>/health`. Here the office is `FC_OFFICE_HOST`, or the app's address minus its first label. If that's unknown, the check is skipped with a warning.

## `server/deploy.sh`

`bash <clone>/server/deploy.sh <commit sha>` updates a deploy copy of the repo (`FC_DEPLOY_DIR`, default `~/fc/deploy`) to a commit and checks it. It needs `gh` signed in, to read CI results, and an Isomux agent token in `ISOMUX_AGENT_TOKEN`, to restart the app. The script copies itself first, because it checks out a new version of its own file. It trusts nothing about the commit it's given:
- it deploys only a full 40-character sha that is on `origin/main`, newer than what's running, and has all 3 CI checks green according to GitHub's API (asked up to 3 times, 10 s apart, in case the API trails the webhook);
- one deploy runs at a time (a `flock` lock); an older or already-running commit is skipped.

It checks out the commit, runs `bun install --frozen-lockfile --production`, restarts the app, and polls the local `/health` with the key for up to 30 s, expecting `{"ok":true,"claude":"ready"}`.
- It uses the **local** address, not the public one: there, a stranger's wrong keys can't lock out the box and fake a failure.
- If the install, the restart or the health check fails, it **rolls back** to the previous commit (checkout, install, restart) and checks again.
- Tokens reach `curl` on stdin, never in its arguments, so `ps` never shows them.

| Exit code | Meaning |
|---|---|
| 0 | deployed, or nothing to do |
| 1 | refused (not on main, not green, not a sha, app not found) |
| 2 | rolled back: the new commit is **not** deployed |
| 3 | the rollback failed too (install, restart or health) |

Tests: `server/test/deploy-script.test.ts` runs the real script against a throwaway repo: refusals, deploy, skip, rollback after a failed health check, install or restart, a failed rollback, the lock, production defaults through a stub apps API, the key never appearing in the output, and neither token appearing in `curl`'s arguments. `server/test/setup-caddy.test.ts` covers the root script: arguments, host detection, install, re-run, rollback and `--undo`.

## This repo's own deployment

The maintainers' box, for this repository. Nothing here applies to your own copy.

- **Box:** `ai-bangla-techno-song.isomux.app`. Server address `https://factcheck.ai-bangla-techno-song.isomux.app`, decided by Owner on 2026-11-28 (SPEC §5).
- **App:** `fact-check` on port **21000**, run in the deploy copy `~/fc/deploy`, which continuous deploy keeps on `main`.
- **Root step:** done by Owner on 2026-11-28 with the earlier, pasted version of the script (port 21000). To repeat or undo it, use step 2's root-owned clone with port `21000`. The certificate in use then was valid until 2027-02-07.
- **The access key** was made by the server on first start, and Owner keeps it. Decided 2026-11-28 with Connoisseur, so that Owner never has to invent a key.

### Continuous deploy (T1.6, SPEC #38)

1. A merge to `main` runs CI. When the run finishes, GitHub sends a `workflow_run` webhook to the Isomux webhook **`fact-check-deploy`**. Owner added it on 2026-11-29 under the repo's Settings → Webhooks, with Workflow runs only.
2. That webhook checks GitHub's signature and acts only when all of these hold: `action: completed`, this repository, workflow `CI`, triggered by a `push`, on `main`, `conclusion: success`. A PR's run, a failed run, another branch or a fork does nothing (tested with dry runs).
3. It wakes **Deploy Worker** (`agent-1795943844560-4cbo`), a back-room agent of SWE One in this room whose only job is deploying: Haiku at low effort, with SWE One's manager's access. It never has other work, so a deploy doesn't wait for a busy conversation. It runs `bash ~/fc/deploy/server/deploy.sh <head_sha>`, with the webhook's `head_sha` if it's exactly 40 hex characters and `origin/main` otherwise. The script re-checks everything, as described above. With several merges close together, each green commit deploys in turn and an older one is skipped.
4. History:
   - The first webhook deploy (docs-only #54, 2026-11-29) went from merge to live in 4 min 46 s. Back then the webhook woke SWE One directly, and a busy turn could delay it.
   - An Isomux schedule as the target (#61) didn't work: a schedule session's token gets 403 on `/api/apps`, so it can't restart the app. All its runs were refused, with nothing changed. The schedule was removed the same day.

| Exit code | What Deploy Worker does |
|---|---|
| 0 | nothing |
| 1 | messages SWE One (refused) |
| 2 | messages SWE One (steered) and Connoisseur: rolled back; SWE One tells Owner |
| 3 | messages SWE One (steered, "URGENT") and Connoisseur; SWE One pages Owner |
