# Deploying the server

The server runs as an Isomux app on Owner's box and listens on `127.0.0.1:<app port>`. Isomux app addresses sit behind the office sign-in, which an extension can't pass (`docs/SPIKE-T0.1.md`). So the server gets **its own address**, `https://factcheck.ai-bangla-techno-song.isomux.app`, served by a separate Caddy site block. Decided by Owner on 2026-11-28 (SPEC §5).

## The Caddy block

[`deploy/factcheck.caddy`](../deploy/factcheck.caddy) is installed as `/etc/caddy/factcheck.caddy`, with `APP_PORT` replaced by the app's port. The installer-managed `/etc/caddy/Caddyfile` gets one extra line at the end: `import /etc/caddy/factcheck.caddy`.

- **HTTPS**: reuses the box's wildcard certificate (`/etc/isomux/tls/`, covers `*.ai-bangla-techno-song.isomux.app`, renewed by Isomux). Plain HTTP gets `403` rather than a redirect.
- **Client address**: `header_up X-Forwarded-For {remote_host}` overwrites whatever the client sent. The server trusts only the *last* X-Forwarded-For entry, and only from a loopback peer (`server/src/client-ip.ts`), so the #41 limit counts real addresses and a stranger can't lock Owner out or dodge the limit.
- **Most specific host wins**: Caddy routes `factcheck.…` to this block before the `*.…` wildcard that goes to Isomux. Don't name an Isomux app `factcheck`.
- **Reload**: the installer's Caddy runs with `admin off`, so `caddy reload` doesn't work. Use `systemctl restart caddy` (the office blinks for about a second).

## If an Isomux upgrade rewrites the Caddyfile

The block is in its own file, so only the `import` line can be lost. Then `factcheck.…` falls through to the wildcard block, and requests get the Isomux sign-in page instead of the server. The extension shows "Can't reach your fact-check server", and the deploy health check (T1.6) fails and tells SWE One. The fix is to put the one `import` line back (step 4 of the guide) and restart Caddy.

## Owner's one-time root step

SWE One sends these steps as an Ask at T1.5, with the real port filled in. They're kept here so the steps can be repeated.

1. On your own computer, open a terminal: on a Mac, the **Terminal** app; on Windows, **PowerShell**.
2. Connect to the server with the administrator key you saved at signup (replace the path with where your key file is):
   - Mac: `ssh -i ~/Downloads/<your key file> root@ai-bangla-techno-song.isomux.app`
   - Windows: `ssh -i $HOME\Downloads\<your key file> root@ai-bangla-techno-song.isomux.app`

   If it asks "Are you sure you want to continue connecting?", type `yes`.
3. Paste this whole block in one go and press Enter. It creates the Fact Check file:
   ```sh
   cat > /etc/caddy/factcheck.caddy <<'CADDY'
   factcheck.ai-bangla-techno-song.isomux.app {
   	tls /etc/isomux/tls/cert.pem /etc/isomux/tls/key.pem
   	reverse_proxy 127.0.0.1:APP_PORT {
   		# The server counts wrong keys per address (#41): send it the real client address, never a client-supplied one.
   		header_up X-Forwarded-For {remote_host}
   	}
   }
   
   # HTTPS only: refuse plain HTTP instead of redirecting, so clients notice at once.
   http://factcheck.ai-bangla-techno-song.isomux.app {
   	respond "HTTPS only" 403
   }
   CADDY
   ```
4. Paste this. It adds one line to Caddy's main file (and does nothing if the line is already there):
   ```sh
   grep -qxF 'import /etc/caddy/factcheck.caddy' /etc/caddy/Caddyfile || echo 'import /etc/caddy/factcheck.caddy' >> /etc/caddy/Caddyfile
   ```
5. Check it. The last line should say **Valid configuration**. If it doesn't, stop here and send the output to SWE One:
   ```sh
   caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   ```
6. Restart Caddy. It should print **active**:
   ```sh
   systemctl restart caddy && systemctl is-active caddy
   ```
7. See it work. It should print a line containing **unauthorized**, which means the server answered and wants the access key:
   ```sh
   curl -s https://factcheck.ai-bangla-techno-song.isomux.app/health
   ```
8. Type `exit` to disconnect.

**To undo:** connect as in step 2, then run `sed -i '\#^import /etc/caddy/factcheck.caddy$#d' /etc/caddy/Caddyfile && rm /etc/caddy/factcheck.caddy && systemctl restart caddy`.
