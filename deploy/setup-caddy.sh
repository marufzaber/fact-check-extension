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
# Run it as root from a root-owned clone of a release tag, never from a folder the isomux
# user (every agent) can write: whoever can edit this file or the template can get root.
# See docs/DEPLOY.md, "The one-time root step".
#
#   bash <clone>/deploy/setup-caddy.sh --undo
#
# removes it again: drops the import line and the file, validates, restarts Caddy.
# Re-running the setup is safe: the first run's Caddyfile backup is kept, and a failed
# run puts back exactly what was there before that run.
#
# Tests: FC_SETUP_DRY_RUN=1 prints the block and changes nothing; FC_SETUP_TEST=1 skips
# the root check, and the FC_* paths and commands below point at temporary stand-ins.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
TEMPLATE=${FC_TEMPLATE:-$HERE/factcheck.caddy}
CADDY_DIR=${FC_CADDY_DIR:-/etc/caddy}
CERT=${FC_CERT:-/etc/isomux/tls/cert.pem}
KEY_FILE=${FC_KEY_FILE:-/home/isomux/.isomux/apps/data/fact-check/access-key}
BACKUP_DIR=${FC_BACKUP_DIR:-/root}
CADDY=${FC_CADDY_CMD:-caddy}
SYSTEMCTL=${FC_SYSTEMCTL_CMD:-systemctl}
SETTLE=${FC_SETTLE_SECONDS:-2}
F=$CADDY_DIR/factcheck.caddy
C=$CADDY_DIR/Caddyfile
IMPORT="import $F"

die() { echo "PROBLEM: $*" >&2; exit "${2:-1}"; }
usage() {
  echo "usage: bash setup-caddy.sh <app port> [office host]" >&2
  echo "       bash setup-caddy.sh --undo" >&2
  echo "  <app port>     the Fact Check app's port (Isomux Apps page, or GET /api/apps/fact-check)" >&2
  echo "  [office host]  e.g. myoffice.isomux.app; detected from the box when left out" >&2
  exit 2
}
need_root() { [ "$(id -u)" = 0 ] || [ -n "${FC_SETUP_TEST:-}" ] || die "run this as root (it changes $CADDY_DIR and restarts Caddy)."; }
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

# Snapshot of the Caddy files as they are now, so a failed step restores exactly this.
SNAP=""
trap '[ -n "$SNAP" ] && rm -rf "$SNAP"' EXIT
snapshot() {
  SNAP=$(mktemp -d) || die "couldn't make a temporary folder; nothing was changed."
  cp -p "$C" "$SNAP/Caddyfile" || die "couldn't copy $C; nothing was changed."
  if [ -e "$F" ]; then cp -p "$F" "$SNAP/factcheck.caddy" || die "couldn't copy $F; nothing was changed."; fi
}
restore() {
  cp -p "$SNAP/Caddyfile" "$C"
  if [ -e "$SNAP/factcheck.caddy" ]; then cp -p "$SNAP/factcheck.caddy" "$F"; else rm -f "$F"; fi
}
# Validate, restart and check Caddy; on any failure restore the snapshot. $1 says what changed.
apply() {
  if ! "$CADDY" validate --config "$C" --adapter caddyfile > "$SNAP/validate.log" 2>&1; then
    restore
    echo "PROBLEM: Caddy did not accept $1. Nothing was restarted and the change was undone."
    tail -5 "$SNAP/validate.log"
    exit 1
  fi
  "$SYSTEMCTL" restart caddy
  sleep "$SETTLE"
  if ! "$SYSTEMCTL" is-active --quiet caddy; then
    restore
    "$SYSTEMCTL" restart caddy
    echo "PROBLEM: Caddy did not start with $1. It was undone and Caddy restarted as before."
    exit 1
  fi
}

if [ "${1:-}" = "--undo" ]; then
  [ $# -eq 1 ] || usage
  need_root
  if ! grep -qxF "$IMPORT" "$C" && [ ! -e "$F" ]; then
    echo "Nothing to undo: $C doesn't import $F and the file isn't there."
    exit 0
  fi
  snapshot
  grep -vxF "$IMPORT" "$SNAP/Caddyfile" > "$C" || true
  rm -f "$F"
  apply "the removal"
  echo "UNDONE. Caddy no longer serves the Fact Check address; the app itself still runs."
  exit 0
fi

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

need_root
# Keep the very first backup: a re-run must not overwrite it with a Caddyfile that already imports us.
if [ ! -e "$BACKUP_DIR/Caddyfile.before-factcheck" ]; then
  cp -p "$C" "$BACKUP_DIR/Caddyfile.before-factcheck" || die "couldn't back up $C to $BACKUP_DIR; nothing was changed."
fi
snapshot
if ! { printf '%s\n' "$BLOCK" > "$F" && { grep -qxF "$IMPORT" "$C" || echo "$IMPORT" >> "$C"; }; }; then
  restore
  die "couldn't write $F or $C; the change was undone and nothing was restarted."
fi
apply "the change"
code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://$FC_HOST/health" || true)
echo "DONE. The Fact Check address is https://$FC_HOST and answers $code (401 means it works)."
echo
echo "YOUR ACCESS KEY (save it in your password manager, don't share it):"
cat "$KEY_FILE"
