#!/bin/bash
# One-time (and repeatable) root step for the Fact Check server on a Hosted Isomux box.
#
#   bash <clone>/deploy/setup-caddy.sh <app port> [office host]
#
# Renders deploy/factcheck.caddy (placeholders FC_HOST and APP_PORT) into
# /etc/caddy/factcheck.caddy, imports it from the installer's Caddyfile, validates,
# restarts Caddy, checks the address, and shows the access key. Undoes itself if
# Caddy rejects the change. The server's address is https://factcheck.<office host>.
#
# The office host is detected from the box's wildcard certificate (the "*.<host>" name
# in /etc/isomux/tls/cert.pem), or else from the Caddyfile's "*.<host> {" site.
# Run it as root, straight from the clone on the box (docs/DEPLOY.md).
#
# Tests run it with FC_SETUP_DRY_RUN=1 (print the block, change nothing) and with the
# paths below pointed at temporary files.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
TEMPLATE=${FC_TEMPLATE:-$HERE/factcheck.caddy}
CADDY_DIR=${FC_CADDY_DIR:-/etc/caddy}
CERT=${FC_CERT:-/etc/isomux/tls/cert.pem}
KEY_FILE=${FC_KEY_FILE:-/home/isomux/.isomux/apps/data/fact-check/access-key}
BACKUP_DIR=${FC_BACKUP_DIR:-/root}
F=$CADDY_DIR/factcheck.caddy
C=$CADDY_DIR/Caddyfile

die() { echo "PROBLEM: $*" >&2; exit "${2:-1}"; }
usage() {
  echo "usage: bash setup-caddy.sh <app port> [office host]" >&2
  echo "  <app port>     the Fact Check app's port (Isomux Apps page, or GET /api/apps/fact-check)" >&2
  echo "  [office host]  e.g. myoffice.isomux.app; detected from the box when left out" >&2
  exit 2
}
HOST_RE='^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'

# The one wildcard name the box's certificate (or else its Caddyfile) is for, without "*.".
detect_office_host() {
  local names=""
  if [ -r "$CERT" ]; then
    names=$(openssl x509 -in "$CERT" -noout -ext subjectAltName 2>/dev/null | tr ',' '\n' | sed -n 's/^ *DNS:\*\.\(.*\)$/\1/p')
  fi
  if [ -z "$names" ] && [ -r "$C" ]; then
    names=$(sed -n 's/^\*\.\([A-Za-z0-9.-]*\) *{.*$/\1/p' "$C")
  fi
  names=$(printf '%s\n' "$names" | tr 'A-Z' 'a-z' | sed '/^$/d' | sort -u)
  case $(printf '%s\n' "$names" | sed '/^$/d' | wc -l) in
    1) echo "$names" ;;
    0) return 1 ;;
    *) echo "several: $(echo $names)"; return 3 ;;
  esac
}

[ $# -ge 1 ] && [ $# -le 2 ] || usage
PORT=$1
[[ "$PORT" =~ ^[0-9]{1,5}$ ]] && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "'$PORT' is not a port number (1–65535)." 2

if [ $# -eq 2 ]; then
  OFFICE=$(printf '%s' "$2" | tr 'A-Z' 'a-z')
else
  OFFICE=$(detect_office_host); rc=$?
  [ $rc -eq 3 ] && die "the box has $OFFICE; say which one: bash setup-caddy.sh $PORT <office host>" 2
  [ $rc -eq 0 ] || die "couldn't find the office host on this box; give it: bash setup-caddy.sh $PORT <office host>" 2
fi
[[ "$OFFICE" =~ $HOST_RE ]] || die "'$OFFICE' is not a host name like myoffice.isomux.app." 2
FC_HOST=factcheck.$OFFICE

# The app must already run there: our server answers /health without a key with 401.
code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$PORT/health" || true)
[ "$code" = 000 ] && die "nothing answers on 127.0.0.1:$PORT/health. Is the Fact Check app running on that port?" 2
[ "$code" = 401 ] || die "127.0.0.1:$PORT/health answered $code, not 401: that doesn't look like the Fact Check server." 2

[ -r "$TEMPLATE" ] || die "template $TEMPLATE is missing; run this from a clone of the repo."
BLOCK=$(sed -e "s/FC_HOST/$FC_HOST/g" -e "s/APP_PORT/$PORT/g" "$TEMPLATE")

if [ -n "${FC_SETUP_DRY_RUN:-}" ]; then
  printf '%s\n' "$BLOCK"
  echo "ADDRESS: https://$FC_HOST"
  exit 0
fi

[ "$(id -u)" = 0 ] || die "run this as root (it changes $CADDY_DIR and restarts Caddy)."
cp "$C" "$BACKUP_DIR/Caddyfile.before-factcheck"
printf '%s\n' "$BLOCK" > "$F"
grep -qxF "import $F" "$C" || echo "import $F" >> "$C"
undo() { cp "$BACKUP_DIR/Caddyfile.before-factcheck" "$C"; rm -f "$F"; }
if ! caddy validate --config "$C" --adapter caddyfile > "$BACKUP_DIR/factcheck-validate.log" 2>&1; then
  undo
  echo "PROBLEM: Caddy did not accept the change. Nothing was restarted and the change was undone."
  tail -5 "$BACKUP_DIR/factcheck-validate.log"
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
code=$(curl -s -o /dev/null -w '%{http_code}' "https://$FC_HOST/health")
echo "DONE. The Fact Check address is https://$FC_HOST and answers $code (401 means it works)."
echo
echo "YOUR ACCESS KEY (save it in your password manager, don't share it):"
cat "$KEY_FILE"
