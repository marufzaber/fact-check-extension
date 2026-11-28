#!/bin/bash
# One-time (and repeatable) root step for the Fact Check server: installs
# deploy/factcheck.caddy as /etc/caddy/factcheck.caddy, imports it from the
# installer's Caddyfile, validates, restarts Caddy, checks the address, and
# shows the access key. Undoes itself if Caddy rejects the change.
# Run as root on the box. Owner pastes it inside `bash <<'SETUP' … SETUP` (docs/DEPLOY.md).
set -u
F=/etc/caddy/factcheck.caddy
C=/etc/caddy/Caddyfile
cp "$C" /root/Caddyfile.before-factcheck
cat > "$F" <<'CADDY'
factcheck.ai-bangla-techno-song.isomux.app {
	tls /etc/isomux/tls/cert.pem /etc/isomux/tls/key.pem
	reverse_proxy 127.0.0.1:21000 {
		header_up X-Forwarded-For {remote_host}
	}
}
http://factcheck.ai-bangla-techno-song.isomux.app {
	respond "HTTPS only" 403
}
CADDY
grep -qxF "import $F" "$C" || echo "import $F" >> "$C"
undo() { cp /root/Caddyfile.before-factcheck "$C"; rm -f "$F"; }
if ! caddy validate --config "$C" --adapter caddyfile > /root/factcheck-validate.log 2>&1; then
  undo
  echo "PROBLEM: Caddy did not accept the change. Nothing was restarted and the change was undone."
  tail -5 /root/factcheck-validate.log
  exit 1
fi
systemctl restart caddy
sleep 2
if ! systemctl is-active --quiet caddy; then
  undo
  systemctl restart caddy
  echo "PROBLEM: Caddy did not start with the change. It was undone and Caddy restarted as before."
  exit 1
fi
code=$(curl -s -o /dev/null -w '%{http_code}' https://factcheck.ai-bangla-techno-song.isomux.app/health)
echo "DONE. The Fact Check address answers $code (401 means it works)."
echo
echo "YOUR ACCESS KEY (save it in your password manager, don't share it):"
cat /home/isomux/.isomux/apps/data/fact-check/access-key
