#!/bin/bash
# Continuous deploy (T1.6, SPEC #38). SWE One runs this when the Isomux webhook says
# CI passed on a push to main:   server/deploy.sh <commit sha>
#
# It never trusts the webhook payload: it deploys only a commit that is really on
# origin/main, newer than what runs now, with all 3 CI checks green (asked from GitHub
# itself). Then it restarts the app, checks /health on 127.0.0.1 (not the public
# address, so a stranger's wrong-key lockout can't fake a failure), and on failure
# rolls back to the previous commit. Exit codes: 0 deployed or nothing to do,
# 1 refused, 2 rolled back (tell Owner/Connoisseur), 3 rollback also failed.
set -euo pipefail

# Bash reads a script as it runs, and this one checks out a new version of itself.
# So run from a private copy, never from the file being replaced.
if [ -z "${FC_DEPLOY_COPY:-}" ]; then
  copy=$(mktemp "${TMPDIR:-/tmp}/fc-deploy.XXXXXX")
  cp "$0" "$copy"
  FC_DEPLOY_COPY=$copy exec bash "$copy" "$@"
fi
trap 'rm -f "$FC_DEPLOY_COPY"' EXIT

SHA=${1:?usage: deploy.sh <commit sha>}
DIR=${FC_DEPLOY_DIR:-$HOME/fc/deploy}
REPO=${FC_REPO:-marufzaber/fact-check-extension}
APP=${FC_APP:-fact-check}
KEY_FILE=${FC_KEY_FILE:-$HOME/.isomux/apps/data/${FC_APP:-fact-check}/access-key}
APPS_API=${FC_APPS_API:-http://localhost:4000/api/apps}
RESTART_URL=${FC_RESTART_URL:-$APPS_API/$APP/restart}
HEALTH_URL=${FC_HEALTH_URL:-}                # default: 127.0.0.1:<the app's port from the apps API>
HEALTH_TRIES=${FC_HEALTH_TRIES:-30}
HEALTH_SLEEP=${FC_HEALTH_SLEEP:-1}           # seconds between tries (tests use less)
REQUIRED_CHECKS=${FC_REQUIRED_CHECKS:-3}

log() { echo "deploy: $*"; }

# The app restart and the CI lookup are commands, so tests can stand in for them.
restart_app() {
  if [ -n "${FC_RESTART_CMD:-}" ]; then sh -c "$FC_RESTART_CMD"; return; fi
  # Tokens go to curl on stdin (-H @-), never in its argv, where `ps` would show them.
  printf 'Authorization: Bearer %s\n' "${ISOMUX_AGENT_TOKEN:-}" |
    curl -sf -o /dev/null -X POST "$RESTART_URL" -H @-
}
ci_green() {
  if [ -n "${FC_CI_CMD:-}" ]; then sh -c "$FC_CI_CMD" "$1"; return; fi
  local n
  n=$(gh api "repos/$REPO/commits/$1/check-runs" --jq '[.check_runs[] | select(.status=="completed" and .conclusion=="success")] | length')
  [ "$n" -ge "$REQUIRED_CHECKS" ]
}
# The public health URL: FC_PUBLIC_URL, else https://factcheck.<office host>/health. The office
# host is FC_OFFICE_HOST, else the app's own Isomux address (https://<app>.<office>) minus
# its first label. Empty when unknown; then the (warning-only) public check is skipped.
# The app's record from the Isomux apps API (port, address), fetched once; empty if unavailable.
APP_JSON=""
fetch_app() {
  APP_JSON=$(printf 'Authorization: Bearer %s\n' "${ISOMUX_AGENT_TOKEN:-}" | curl -sf -m 5 -H @- "$APPS_API/$APP" || true)
}
public_url() {
  if [ -n "${FC_PUBLIC_URL:-}" ]; then echo "$FC_PUBLIC_URL"; return; fi
  local office=${FC_OFFICE_HOST:-} app_host
  if [ -z "$office" ]; then
    app_host=$(printf '%s' "$APP_JSON" | sed -n 's|.*"url":"https://\([a-z0-9.-]*\)/\{0,1\}".*|\1|p')
    case "$app_host" in *.*.*) office=${app_host#*.} ;; esac
  fi
  [ -n "$office" ] && echo "https://factcheck.$office/health"
  return 0
}
healthy() {
  local key out
  key=$(cat "$KEY_FILE")
  for _ in $(seq 1 "$HEALTH_TRIES"); do
    out=$(printf 'Authorization: Bearer %s\n' "$key" | curl -s -m 5 -H @- "$HEALTH_URL" || true)
    if [ "$out" = '{"ok":true,"claude":"ready"}' ]; then return 0; fi
    sleep "$HEALTH_SLEEP"
  done
  log "health check failed; last answer: ${out:-<none>}"
  return 1
}
# Called in `if` conditions, where set -e is off, so each step checks its own result.
# Any failure here is handled like a failed health check: roll back.
switch_to() {
  git -C "$DIR" checkout -q -B deploy "$1" || { log "checkout of ${1:0:7} failed"; return 1; }
  (cd "$DIR" && sh -c "${FC_INSTALL_CMD:-bun install --frozen-lockfile --production}" >/dev/null) ||
    { log "install failed on ${1:0:7}"; return 1; }
  restart_app || { log "app restart failed on ${1:0:7}"; return 1; }
}

[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { log "refused: '$SHA' is not a full commit sha"; exit 1; }

exec 9>"$DIR/.deploy.lock"
flock -n 9 || { log "another deploy is running; skipping $SHA"; exit 0; }

git -C "$DIR" fetch -q origin main
PREV=$(git -C "$DIR" rev-parse HEAD)
git -C "$DIR" cat-file -e "$SHA^{commit}" 2>/dev/null || { log "refused: $SHA is not in the repository"; exit 1; }
git -C "$DIR" merge-base --is-ancestor "$SHA" origin/main || { log "refused: $SHA is not on main"; exit 1; }
if [ "$SHA" = "$PREV" ]; then log "already running $SHA"; exit 0; fi
if git -C "$DIR" merge-base --is-ancestor "$SHA" "$PREV"; then log "skipped: $SHA is older than the running ${PREV:0:7}"; exit 0; fi
# GitHub's check-runs API can trail the workflow_run event by a moment: ask a few times.
green=no
for i in $(seq 1 "${FC_CI_TRIES:-3}"); do
  if ci_green "$SHA"; then green=yes; break; fi
  [ "$i" -lt "${FC_CI_TRIES:-3}" ] && sleep "${FC_CI_RETRY_SLEEP:-10}"
done
[ "$green" = yes ] || { log "refused: CI is not green on $SHA"; exit 1; }

# Without a token the restart would fail on the new commit and again on the rollback: refuse first.
if [ -z "${FC_RESTART_CMD:-}" ] && [ -z "${ISOMUX_AGENT_TOKEN:-}" ]; then
  log "refused: ISOMUX_AGENT_TOKEN is not set, so the app can't be restarted"
  exit 1
fi
fetch_app
if [ -z "$HEALTH_URL" ]; then
  port=$(printf '%s' "$APP_JSON" | sed -n 's/.*"port":\([0-9][0-9]*\).*/\1/p')
  [ -n "$port" ] || { log "refused: can't find app '$APP' in the Isomux apps API; set FC_HEALTH_URL"; exit 1; }
  HEALTH_URL=http://127.0.0.1:$port/health
fi
log "deploying ${SHA:0:7} (was ${PREV:0:7})"
if switch_to "$SHA" && healthy; then
  log "deployed ${SHA:0:7}: /health says claude: ready"
  public=$(public_url)
  if [ -z "$public" ]; then
    log "warning: public address unknown (set FC_PUBLIC_URL or FC_OFFICE_HOST); skipped its check"
  else
    code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$public" || true)
    [ "$code" = 401 ] || log "warning: $public answered $code without a key (expected 401); check the Caddy block (docs/DEPLOY.md)"
  fi
  exit 0
fi

log "ROLLING BACK to ${PREV:0:7}"
if switch_to "$PREV" && healthy; then
  log "rolled back to ${PREV:0:7}; ${SHA:0:7} is NOT deployed"
  exit 2
fi
log "ROLLBACK FAILED: the server is unhealthy on ${PREV:0:7} too"
exit 3
