# Deploying the server

The server runs as an Isomux app on Owner's box and listens on `127.0.0.1:<app port>`. Isomux app addresses sit behind the office sign-in, which an extension can't pass (`docs/SPIKE-T0.1.md`). So the server gets **its own address**, `https://factcheck.ai-bangla-techno-song.isomux.app`, served by a separate Caddy site block. Decided by Owner on 2026-11-28 (SPEC §5).

## The app

Registered as the Isomux app **`fact-check`**, on port **21000**, which stays fixed for the app's life. Its command is `sh deploy/run.sh`, run in the deploy copy `~/fc/deploy`; T1.6 keeps that copy on `main`. `deploy/run.sh` finds `claude` and starts `server/src/main.ts`. Apps don't get `claude` on `PATH`, so it falls back to the Claude Code that Isomux ships, unmodified.

## The access key

The server makes the key itself on first start: 256 random bits, written as 43 base64url characters.
- **Where:** `$ISOMUX_APP_DATA_DIR/access-key` (`/home/isomux/.isomux/apps/data/fact-check/access-key`), file mode 600, folder mode 700.
- **Logging:** the server logs only *where* the key is, never the key.
- **Override:** `FC_ACCESS_KEY` replaces the file if it's ever set.
- **How Owner gets it:** once, over SSH, at the end of the setup below. It goes into the extension's Settings.
- **To change it:** delete the file and restart the app; a new key is made.

Decided 2026-11-28 with Connoisseur, so that Owner never has to invent a key.

## The Caddy block

[`deploy/factcheck.caddy`](../deploy/factcheck.caddy) is a template: `deploy/setup-caddy.sh` installs it as `/etc/caddy/factcheck.caddy`, with `FC_HOST` replaced by `factcheck.<office host>` and `APP_PORT` by the app's port. The installer-managed `/etc/caddy/Caddyfile` gets one extra line at the end: `import /etc/caddy/factcheck.caddy`.

- **HTTPS**: reuses the box's wildcard certificate (`/etc/isomux/tls/`, covers `*.<office host>`, e.g. `*.ai-bangla-techno-song.isomux.app`, renewed by Isomux). Plain HTTP gets `403` rather than a redirect.
- **Client address**: `header_up X-Forwarded-For {remote_host}` overwrites whatever the client sent. The server trusts only the *last* X-Forwarded-For entry, and only from a loopback peer (`server/src/client-ip.ts`), so the #41 limit counts real addresses and a stranger can't lock Owner out or dodge the limit.
- **Most specific host wins**: Caddy routes `factcheck.…` to this block before the `*.…` wildcard that goes to Isomux. Don't name an Isomux app `factcheck`.
- **Reload**: the installer's Caddy runs with `admin off`, so `caddy reload` doesn't work. Use `systemctl restart caddy` (the office blinks for about a second).

## If an Isomux upgrade rewrites the Caddyfile

The block is in its own file, so only the `import` line can be lost. Then `factcheck.…` falls through to the wildcard block, and requests get the Isomux sign-in page instead of the server. The extension shows "Can't reach your fact-check server", and the deploy health check (T1.6) fails and tells SWE One. The fix is to put the one `import` line back (step 4 of the guide) and restart Caddy.

## Owner's one-time root step

Done on 2026-11-28. The steps are kept here so they can be repeated, for example after an Isomux upgrade drops the `import` line.

1. On your own computer, open **Terminal** (Mac) or **PowerShell** (Windows), and connect with the administrator key file you saved at signup:
   `ssh -i <path to your key file> root@ai-bangla-techno-song.isomux.app`
   On a Mac you can type `ssh -i `, drag the key file from Finder into the window, then type ` root@ai-bangla-techno-song.isomux.app`.
   - If you only have the key as text (in a notes app), save it as a file first. Paste `mkdir -p ~/.ssh && pbpaste > ~/.ssh/isomux-admin && echo >> ~/.ssh/isomux-admin && chmod 600 ~/.ssh/isomux-admin` into Terminal **without pressing Enter**, copy the key from your notes, *then* press Enter. `pbpaste` saves whatever is on the clipboard at that moment.
2. Run the script straight from the deploy copy on the box (nothing is downloaded):
   `bash /home/isomux/fc/deploy/deploy/setup-caddy.sh 21000`
   - Usage: `setup-caddy.sh <app port> [office host]`. The port is the app's (Isomux **Apps** page). The office host is detected from the box's wildcard certificate (the `*.<host>` name in `/etc/isomux/tls/cert.pem`), or else the Caddyfile's `*.<host>` site. If it finds none or several, it asks you to give it, e.g. `… 21000 ai-bangla-techno-song.isomux.app`.
   - It refuses, changing nothing, if the port is missing or invalid, or if nothing answers `401` on `127.0.0.1:<port>/health` (the app must be running first).
   - It backs up the Caddyfile, writes `/etc/caddy/factcheck.caddy`, adds the `import` line once, and validates.
   - **If Caddy rejects the change, it undoes it and restarts nothing.**
   - Otherwise it restarts Caddy, and undoes the change if Caddy doesn't come back.
   - Finally it prints the address (`https://factcheck.<office host>`), checks that it answers `401`, and shows the access key.
3. Save the access key in your password manager, type `exit`, and enter the key in the extension's Settings with the address `https://factcheck.ai-bangla-techno-song.isomux.app`.

**To undo:** connect as in step 1, then run `cp /root/Caddyfile.before-factcheck /etc/caddy/Caddyfile && rm /etc/caddy/factcheck.caddy && systemctl restart caddy`.

## What the server and the deploy script detect

Nothing in the code names Owner's box, so another Hosted Isomux customer can run the same setup.
- **The server's self-block** (#28): Claude Code can never reach this box. Every interface address and each global IPv6 /64 is blocked, plus the box's names: `FC_SELF_HOSTS` (comma-separated) if set, otherwise the app's own name and its office's, taken from `ISOMUX_APP_URL` (`https://<app>.<office host>`). `FC_OFFICE_HOST` overrides the office part. The server logs the names at start (`egress self-block: hosts=…`).
- **`server/deploy.sh`'s public check** (a warning only): `FC_PUBLIC_URL` if set, otherwise `https://factcheck.<office host>/health`. The office host is `FC_OFFICE_HOST`, or else the app's address from the Isomux apps API minus its first label. If neither is known, the check is skipped with a warning.

## Certificate renewal

Isomux renews the box's wildcard certificate with its own `isomux-certificate-renew` timer, into `/etc/isomux/tls/`. Both the office blocks and ours load those same files in the same Caddy process, so whatever makes Caddy pick up the renewed certificate for the office covers `factcheck.…` too. The certificate in use on 2026-11-28 is valid until 2027-02-07.

## Continuous deploy (T1.6, SPEC #38)

1. A merge to `main` runs CI. When the run finishes, GitHub sends a `workflow_run` webhook (added by Owner on 2026-11-29 under the repo's Settings → Webhooks, Workflow runs only; GitHub's ping arrived with a valid signature) to the Isomux webhook **`fact-check-deploy`**.
2. That webhook checks GitHub's signature and wakes **SWE One** only when all of these hold: `action: completed`, this repository, workflow `CI`, triggered by a `push`, on `main`, `conclusion: success`. A PR's run, a failed run, another branch or a fork does nothing (tested with dry runs).
3. SWE One runs `bash ~/fc/deploy/server/deploy.sh <head_sha>`. The script copies itself first, because it checks out a new version of its own file. The payload is outside data, so the script trusts none of it:
   - it deploys only a full 40-character sha that is on `origin/main`, newer than what's running, and has all 3 CI checks green according to GitHub's API;
   - one deploy runs at a time (a `flock` lock); an older or already-running commit is skipped.
4. It checks out the commit in `~/fc/deploy`, runs `bun install --frozen-lockfile --production`, restarts the app, and polls `http://127.0.0.1:21000/health` with the key for up to 30 s, expecting `{"ok":true,"claude":"ready"}`.
   - It uses the **local** address, not the public one: there, a stranger's wrong keys can't lock out the box and fake a failure.
   - The public address is checked too (it should answer `401` without a key), but only as a warning.
5. If the install, the restart or the health check fails, it **rolls back** to the previous commit (checkout, install, restart) and checks again. Tokens reach `curl` on stdin, never in its arguments, so `ps` never shows them.

| Exit code | Meaning | What SWE One does |
|---|---|---|
| 0 | deployed, or nothing to do | — |
| 1 | refused (not on main, not green, not a sha) | — |
| 2 | rolled back | tells Connoisseur and Owner |
| 3 | the rollback failed too (install, restart or health) | pages Owner |

Tests: `server/test/deploy-script.test.ts` runs the real script against a throwaway repo: refusals, deploy, skip, rollback after a failed health check, install or restart, a failed rollback, the lock, the key never appearing in the output, and neither token appearing in `curl`'s arguments.
