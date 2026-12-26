#!/usr/bin/env bash
# AuctionHub backend – runs ON THE SERVER. The GitHub workflow pipes it over SSH (bash -s); it is not
# stored on the server. Modes:
#   check     read-only: verifies paths, the shared .env, Node/npm/PM2 and the PM2 process. Changes nothing.
#   deploy    installs incoming/backend-<RELEASE_ID>.tar.gz as releases/<RELEASE_ID>, switches the
#             "current" symlink, restarts ONLY the PM2 process $PM2_APP_NAME, health-checks it and
#             rolls back automatically if the health check fails.
#   rollback  manual: switches back to the previous release and restarts the same PM2 process.
# Environment: APP_ROOT, PM2_APP_NAME, BACKEND_PORT; deploy also RELEASE_ID, COMMIT_SHA, TARBALL_SHA256;
#   BOOTSTRAP=true for the very first release (creates current/, never touches PM2).
# Never: sudo, SQL, migrations, writes to the .env, Apache, SSL, other PM2 processes, or paths outside APP_ROOT.
#
# Layout under APP_ROOT:
#   releases/<YYYYmmddHHMMSS-sha7>/   one directory per release (src, scripts, node_modules, .env -> shared/.env)
#   current -> releases/<id>          what PM2 runs (cwd of the PM2 process)
#   shared/.env                       the server's backend .env, created by hand, never written by deploys
#   state/backend.sha                 commit currently deployed;  state/backend.previous: previous release dir
#   logs/deploy.log                   deployment log;  incoming/   uploaded packages (removed after use)

main() {
  set -Eeuo pipefail
  exec </dev/null   # the script itself arrives on stdin; keep child processes from reading it
  umask 027

  MODE=${1:-}
  : "${APP_ROOT:?APP_ROOT is required}" "${BACKEND_PORT:?BACKEND_PORT is required}"
  PM2_APP_NAME=${PM2_APP_NAME:-}
  BOOTSTRAP=${BOOTSTRAP:-false}
  RELEASES="$APP_ROOT/releases"
  CURRENT="$APP_ROOT/current"
  SHARED_ENV="$APP_ROOT/shared/.env"
  STATE="$APP_ROOT/state"
  LOGS="$APP_ROOT/logs"
  INCOMING="$APP_ROOT/incoming"
  LOG_FILE=""

  [[ "$APP_ROOT" =~ ^/home/[A-Za-z0-9._-]+/apps/[A-Za-z0-9._-]+$ ]] || fail "APP_ROOT '$APP_ROOT' is not under /home/<user>/apps/. Refusing."
  [[ "$BACKEND_PORT" =~ ^[0-9]{2,5}$ ]] || fail "BACKEND_PORT must be a number."
  if [ "$BOOTSTRAP" != true ]; then
    [[ "$PM2_APP_NAME" =~ ^[A-Za-z0-9._-]+$ ]] || fail "PM2_APP_NAME is missing or invalid."
    # PM2 treats "all", numbers and namespaces specially; this script restarts by exact process id instead.
    [[ "$PM2_APP_NAME" != all && ! "$PM2_APP_NAME" =~ ^[0-9]+$ ]] || fail "PM2_APP_NAME '$PM2_APP_NAME' is not allowed."
  fi

  case "$MODE" in
    check) check ;;
    deploy) deploy ;;
    rollback) rollback ;;
    *) fail "Usage: bash remote-backend.sh check|deploy|rollback" ;;
  esac
}

log()  { local l; l="[$(date -u +%Y-%m-%dT%H:%M:%SZ)] [backend] $*"; echo "$l"; if [ -n "$LOG_FILE" ]; then echo "$l" >> "$LOG_FILE" || true; fi; }
warn() { log "WARNING: $*"; echo "::warning::$*"; }
fail() { log "ERROR: $*"; echo "::error::$*"; exit 1; }

ensure_tools() {
  if ! command -v node >/dev/null 2>&1 || ! command -v pm2 >/dev/null 2>&1; then
    # Non-interactive SSH shells skip ~/.bashrc, so tools installed with nvm are not on PATH yet.
    local nvm="${NVM_DIR:-$HOME/.nvm}/nvm.sh"
    if [ -s "$nvm" ]; then set +u; . "$nvm" >/dev/null 2>&1 || true; set -u; fi
    local d
    for d in "$HOME/.local/bin" "$HOME/.npm-global/bin" "$HOME/bin" /usr/local/bin; do
      [ -d "$d" ] && case ":$PATH:" in *":$d:"*) ;; *) PATH="$PATH:$d" ;; esac
    done
    export PATH
  fi
  command -v node >/dev/null 2>&1 || fail "node not found on the server PATH for $(id -un)."
  command -v npm  >/dev/null 2>&1 || fail "npm not found on the server PATH for $(id -un)."
  for t in tar sha256sum readlink df; do command -v "$t" >/dev/null 2>&1 || fail "$t not found on the server."; done
}

# Prints one line per PM2 process named exactly $PM2_APP_NAME: pm_id<TAB>pid<TAB>status<TAB>cwd<TAB>script.
# pm2 jlist includes process environments (secrets): it is parsed here and never printed.
pm2_info() {
  local json
  json=$(pm2 jlist 2>/dev/null) || return 1
  printf '%s' "$json" | PM2_APP_NAME="$PM2_APP_NAME" node -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
      // PM2 may print "[PM2][WARN] ..." lines first; the list itself is the line that starts with "[{" or is "[]".
      const line = s.split(/\r?\n/).reverse().find(l => /^\s*\[(\{|\s*\])/.test(l)) ?? "[]";
      let list = [];
      try { list = JSON.parse(line); } catch { process.exit(3); }
      for (const p of list.filter(p => p.name === process.env.PM2_APP_NAME)) {
        const e = p.pm2_env || {};
        console.log([p.pm_id, p.pid, e.status, e.pm_cwd, e.pm_exec_path].join("\t"));
      }
    });'
}

check() {
  log "Server checks for backend deploy (read-only). APP_ROOT=$APP_ROOT port=$BACKEND_PORT bootstrap=$BOOTSTRAP"
  ensure_tools
  [ -d "$APP_ROOT" ] || fail "$APP_ROOT does not exist. Create it during initial setup (deploy/README.md)."
  [ -w "$APP_ROOT" ] || fail "$APP_ROOT is not writable by $(id -un)."

  [ -f "$SHARED_ENV" ] || fail "$SHARED_ENV is missing. Copy the server's existing backend .env there (initial setup). Deploys never create or edit it."
  [ -r "$SHARED_ENV" ] || fail "$SHARED_ENV is not readable by $(id -un)."
  local perm; perm=$(stat -c %a "$SHARED_ENV" 2>/dev/null || echo "?")
  case "$perm" in 600|640|400|440) ;; *) warn "$SHARED_ENV has permissions $perm; 600 is recommended (chmod 600)." ;; esac
  # Only the PORT and NODE_ENV names/values are read; nothing from the file is printed.
  local env_port env_node
  env_port=$(sed -n 's/^[[:space:]]*PORT[[:space:]]*=[[:space:]]*["'\'']\{0,1\}\([0-9]\{1,5\}\).*/\1/p' "$SHARED_ENV" | tail -n 1)
  env_node=$(sed -n 's/^[[:space:]]*NODE_ENV[[:space:]]*=[[:space:]]*["'\'']\{0,1\}\([a-z]*\).*/\1/p' "$SHARED_ENV" | tail -n 1)
  [ "$env_port" = "$BACKEND_PORT" ] || warn "shared/.env sets PORT='${env_port:-unset}', expected $BACKEND_PORT (unless the PM2 config sets PORT). The health check uses port $BACKEND_PORT."
  [ "$env_node" = production ] || warn "shared/.env sets NODE_ENV='${env_node:-unset}', expected 'production' (unless the PM2 config sets it)."

  local nodev; nodev=$(node -v)
  node --env-file-if-exists=/nonexistent/.env -e 0 >/dev/null 2>&1 \
    || fail "Server Node $nodev does not support --env-file-if-exists (needs Node 22.9+). CI tests on Node 22."
  case "$nodev" in v22.*|v23.*|v24.*|v25.*|v26.*) ;; *) warn "Server runs Node $nodev; CI tests on Node 22." ;; esac
  log "node $nodev, npm $(npm -v)"

  local avail; avail=$(df -Pk "$APP_ROOT" | awk 'NR==2 {print $4}')
  [ "${avail:-0}" -ge 524288 ] || fail "Less than 512 MB free on the disk holding $APP_ROOT."

  if [ -e "$CURRENT" ] || [ -L "$CURRENT" ]; then
    [ -L "$CURRENT" ] || fail "$CURRENT exists but is not a symlink. Refusing to replace it."
    case "$(readlink "$CURRENT")" in "$RELEASES"/*) ;; *) fail "$CURRENT points outside $RELEASES. Refusing." ;; esac
    log "current -> $(readlink "$CURRENT")"
  fi

  if [ "$BOOTSTRAP" = true ]; then
    { [ -e "$CURRENT" ] || [ -L "$CURRENT" ]; } && fail "Bootstrap is only for the first release, and $CURRENT already exists."
    log "Bootstrap: the first release will be prepared and current/ created. PM2 will NOT be touched."
  else
    command -v pm2 >/dev/null 2>&1 || fail "pm2 not found on the server PATH for $(id -un)."
    local info; info=$(pm2_info) || fail "Could not read the PM2 process list (pm2 jlist) as $(id -un)."
    [ -n "$info" ] || fail "No PM2 process named '$PM2_APP_NAME' for user $(id -un). This workflow never creates PM2 processes: see 'Initial setup' in deploy/README.md."
    local id pid status cwd script
    while IFS=$'\t' read -r id pid status cwd script; do
      [ "$cwd" = "$CURRENT" ] || fail "PM2 process '$PM2_APP_NAME' runs from '$cwd', not $CURRENT. Refusing to restart a process this workflow does not manage (see deploy/README.md)."
      case "$script" in "$CURRENT"/*) ;; *) fail "PM2 process '$PM2_APP_NAME' runs script '$script', not one under $CURRENT. Refusing." ;; esac
      log "PM2 '$PM2_APP_NAME': id=$id pid=$pid status=$status cwd=$cwd"
    done <<< "$info"
  fi
  log "Checks passed."
}

switch_to() {  # atomically point current at $1
  ln -sfn "$1" "$CURRENT.tmp.$$"
  mv -Tf "$CURRENT.tmp.$$" "$CURRENT"
}

health() {  # prints the database status on success; exits non-zero otherwise
  node -e '
    fetch(process.argv[1], { signal: AbortSignal.timeout(5000) })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (r.status !== 200 || b?.data?.status !== "ok") process.exit(2);
        process.stdout.write(String(b.data.database ?? "unknown"));
      })
      .catch(() => process.exit(1));' "http://127.0.0.1:$BACKEND_PORT/api/health"
}

# Waits until the PM2 process runs from release $1 and /api/health answers 200 "ok".
verify() {
  local want; want=$(readlink -f "$1")
  local i info ok db id pid status cwd script
  for i in $(seq 1 30); do
    sleep 2
    info=$(pm2_info) || continue
    [ -n "$info" ] || continue
    ok=true
    while IFS=$'\t' read -r id pid status cwd script; do
      [ "$status" = online ] && [[ "$pid" =~ ^[0-9]+$ ]] && [ "$pid" != 0 ] || { ok=false; continue; }
      # The process must really run the new release (PM2 must not have pinned an old resolved path).
      [ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null)" = "$want" ] || ok=false
    done <<< "$info"
    [ "$ok" = true ] || continue
    if db=$(health); then
      log "Health check passed on 127.0.0.1:$BACKEND_PORT (database: $db)."
      [ "$db" = up ] || warn "The API is running, but its database status is '$db'. Code is deployed; check the server's DB connection (e.g. the tunnel)."
      return 0
    fi
  done
  return 1
}

restart_app() {
  # Restart only the process ids whose name is exactly $PM2_APP_NAME. No --update-env: the process keeps
  # its own environment, not this SSH session's.
  local info id rest ids=()
  info=$(pm2_info) || return 1
  while IFS=$'\t' read -r id rest; do [[ "$id" =~ ^[0-9]+$ ]] && ids+=("$id"); done <<< "$info"
  [ ${#ids[@]} -gt 0 ] || return 1
  for id in "${ids[@]}"; do pm2 restart "$id" >/dev/null || return 1; done
}

rollback_to() {
  local prev=$1
  if [ -z "$prev" ] || [ ! -d "$prev" ]; then
    warn "No previous release to roll back to."
    return 1
  fi
  log "Rolling back to $prev"
  switch_to "$prev"
  restart_app || { warn "PM2 restart failed during rollback."; return 1; }
  if verify "$prev"; then log "Rollback succeeded."; return 0; fi
  warn "Rollback health check failed too. Check: pm2 logs $PM2_APP_NAME"
  return 1
}

prune() {  # keep the 5 newest releases; never the current or previous one
  local cur prev d
  cur=$(readlink -f "$CURRENT" 2>/dev/null || true)
  prev=$(cat "$STATE/backend.previous" 2>/dev/null || true)
  ls -1 "$RELEASES" 2>/dev/null | grep -E '^[0-9]{14}-[0-9a-f]{7}$' | sort -r | tail -n +6 | while read -r d; do
    [ "$RELEASES/$d" = "$cur" ] || [ "$RELEASES/$d" = "$prev" ] && continue
    rm -rf -- "${RELEASES:?}/$d" && log "Removed old release $d"
  done
}

PENDING_REL=""   # a release being built; removed on exit unless current was switched to it
LOCKDIR=""
on_exit() {
  if [ -n "$PENDING_REL" ] && [ -d "$PENDING_REL" ]; then rm -rf -- "$PENDING_REL"; fi
  if [ -n "$LOCKDIR" ]; then rmdir "$LOCKDIR" 2>/dev/null || true; fi
}
trap on_exit EXIT

acquire_lock() {
  if command -v flock >/dev/null 2>&1; then
    exec 9>"$APP_ROOT/.deploy-backend.lock"
    flock -n 9 || fail "Another backend deploy is running on the server."
  else
    mkdir "$APP_ROOT/.deploy-backend.lockdir" 2>/dev/null || fail "Another backend deploy is running (or a stale $APP_ROOT/.deploy-backend.lockdir exists)."
    LOCKDIR="$APP_ROOT/.deploy-backend.lockdir"
  fi
}

deploy() {
  [[ "${RELEASE_ID:-}" =~ ^[0-9]{14}-[0-9a-f]{7}$ ]] || fail "RELEASE_ID is missing or invalid."
  [[ "${COMMIT_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || fail "COMMIT_SHA is missing or invalid."
  [[ "${TARBALL_SHA256:-}" =~ ^[0-9a-f]{64}$ ]] || fail "TARBALL_SHA256 is missing or invalid."
  mkdir -p "$LOGS" "$STATE" "$RELEASES"
  LOG_FILE="$LOGS/deploy.log"
  acquire_lock
  log "=== Backend deploy $RELEASE_ID (commit $COMMIT_SHA) ==="
  check

  local tarball="$INCOMING/backend-$RELEASE_ID.tar.gz" rel="$RELEASES/$RELEASE_ID"
  [ -f "$tarball" ] || fail "Uploaded package $tarball not found."
  echo "$TARBALL_SHA256  $tarball" | sha256sum -c --quiet - || fail "Package checksum mismatch. Nothing was changed."
  [ ! -e "$rel" ] || fail "$rel already exists."

  mkdir "$rel"
  # Until the symlink moves, any failure leaves the running backend untouched; on_exit removes the half-built release.
  PENDING_REL="$rel"
  tar -xzf "$tarball" -C "$rel" --no-same-owner
  [ -f "$rel/src/server.js" ] && [ -f "$rel/package-lock.json" ] || fail "Package is incomplete (src/server.js or package-lock.json missing)."
  [ ! -e "$rel/.env" ] || fail "Package unexpectedly contains a .env. Refusing."
  ln -s "$SHARED_ENV" "$rel/.env"
  log "Installing production dependencies (npm ci --omit=dev --ignore-scripts)"
  (cd "$rel" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error) \
    || fail "npm ci failed. The running backend was not changed."
  node --check "$rel/src/server.js" || fail "Syntax check failed. The running backend was not changed."
  printf '%s\n' "$COMMIT_SHA" > "$rel/.release-commit"

  local prev=""
  [ -L "$CURRENT" ] && prev=$(readlink -f "$CURRENT")
  switch_to "$rel"
  PENDING_REL=""
  log "current -> $rel (previous: ${prev:-none})"

  if [ "$BOOTSTRAP" = true ]; then
    printf '%s\n' "$COMMIT_SHA" > "$STATE/backend.sha.tmp" && mv -f "$STATE/backend.sha.tmp" "$STATE/backend.sha"
    rm -f -- "$tarball"
    log "Bootstrap done. PM2 was not touched. Next: start the PM2 process from $CURRENT by hand (deploy/README.md, step 6)."
    return 0
  fi

  log "Restarting PM2 process '$PM2_APP_NAME' (only this process)"
  if ! restart_app || ! verify "$rel"; then
    warn "New release failed to start or failed its health check. Recent logs: pm2 logs $PM2_APP_NAME --lines 50"
    rollback_to "$prev" || true
    fail "Backend deploy $RELEASE_ID failed and was rolled back${prev:+ to $prev}. Release left in $rel for inspection."
  fi

  printf '%s\n' "$COMMIT_SHA" > "$STATE/backend.sha.tmp" && mv -f "$STATE/backend.sha.tmp" "$STATE/backend.sha"
  printf '%s\n' "$prev" > "$STATE/backend.previous"
  rm -f -- "$tarball"
  prune
  log "=== Backend deploy $RELEASE_ID succeeded ==="
}

rollback() {
  mkdir -p "$LOGS" "$STATE"
  LOG_FILE="$LOGS/deploy.log"
  acquire_lock
  ensure_tools
  command -v pm2 >/dev/null 2>&1 || fail "pm2 not found."
  local prev cur; prev=$(cat "$STATE/backend.previous" 2>/dev/null || true); cur=$(readlink -f "$CURRENT" 2>/dev/null || true)
  [ -n "$prev" ] && [ -d "$prev" ] || fail "No previous release recorded in $STATE/backend.previous."
  case "$prev" in "$RELEASES"/*) ;; *) fail "Recorded previous release '$prev' is outside $RELEASES. Refusing." ;; esac
  log "=== Manual rollback: $cur -> $prev ==="
  rollback_to "$prev" || fail "Rollback failed."
  local sha; sha=$(cat "$prev/.release-commit" 2>/dev/null || true)
  [ -n "$sha" ] && printf '%s\n' "$sha" > "$STATE/backend.sha"
  printf '%s\n' "$cur" > "$STATE/backend.previous"
  log "=== Rolled back. The next workflow run will see the older commit and redeploy if code differs. ==="
}

main "$@"
