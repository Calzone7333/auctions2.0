#!/usr/bin/env bash
# Madras Auction (auctions2.0) backend – runs ON THE SERVER. The GitHub workflow pipes it over SSH (bash -s);
# it is not stored on the server. Modes:
#   check     read-only: verifies paths, the .env, Node/npm/PM2 and the PM2 process. Changes nothing.
#   deploy    installs incoming/backend-<RELEASE_ID>.tar.gz, restarts ONLY the PM2 process $PM2_APP_NAME,
#             health-checks it and rolls back automatically if the health check fails.
#   rollback  manual: switches back to the previous version and restarts the same PM2 process.
#   health    read-only: the PM2 process is online and /api/health answers "ok". Prints the deployed commit.
# Environment: APP_ROOT, PM2_APP_NAME, BACKEND_PORT; deploy also RELEASE_ID, COMMIT_SHA, TARBALL_SHA256.
# Never: sudo, SQL, migrations, writes to any .env, Apache, SSL, other PM2 processes, or paths outside APP_ROOT.
#
# Layout: the PM2 process runs directly from APP_ROOT/backend (no releases/ folder, no "current" symlink), and
# this script never moves it. A deploy swaps src, scripts, package*.json and node_modules into that folder by
# rename; the previous ones are kept in APP_ROOT/backups/backend-<id>/ for rollback. Everything else in the
# folder (.env first of all) is left exactly as it is. A process that runs from anywhere else, or listens on
# another port than BACKEND_PORT, is refused before anything changes.
#
# Work folders under APP_ROOT: state/ (deployed commits), logs/deploy.log, incoming/ (uploads, staging), backups/.

main() {
  set -Eeuo pipefail
  exec </dev/null   # the script itself arrives on stdin; keep child processes from reading it
  umask 027

  MODE=${1:-}
  : "${APP_ROOT:?APP_ROOT is required}" "${BACKEND_PORT:?BACKEND_PORT is required}"
  PM2_APP_NAME=${PM2_APP_NAME:-}
  BACKEND_DIR="$APP_ROOT/backend"
  STATE="$APP_ROOT/state"
  LOGS="$APP_ROOT/logs"
  INCOMING="$APP_ROOT/incoming"
  BACKUPS="$APP_ROOT/backups"
  LOG_FILE=""
  LIVE_DIR=""      # BACKEND_DIR with links resolved; the folder whose src/server.js PM2 runs
  PROC_CWD=""      # PM2's working directory (where node reads .env)
  HEALTH_PORT=""   # port the running backend listens on

  [[ "$APP_ROOT" =~ ^/home/[A-Za-z0-9._-]+/apps/[A-Za-z0-9._-]+$ ]] || fail "APP_ROOT '$APP_ROOT' is not under /home/<user>/apps/. Refusing."
  [[ "$BACKEND_PORT" =~ ^[0-9]{2,5}$ ]] || fail "BACKEND_PORT must be a number."
  [[ "$PM2_APP_NAME" =~ ^[A-Za-z0-9._-]+$ ]] || fail "PM2_APP_NAME is missing or invalid."
  # PM2 treats "all", numbers and namespaces specially; this script restarts by exact process id instead.
  [[ "$PM2_APP_NAME" != all && ! "$PM2_APP_NAME" =~ ^[0-9]+$ ]] || fail "PM2_APP_NAME '$PM2_APP_NAME' is not allowed."

  case "$MODE" in
    check) check ;;
    deploy) deploy ;;
    rollback) rollback ;;
    health) health_check ;;
    *) fail "Usage: bash remote-backend.sh check|deploy|rollback|health" ;;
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

# Prints one line per PM2 process named exactly $PM2_APP_NAME: pm_id<TAB>pid<TAB>status<TAB>cwd<TAB>script<TAB>port.
# pm2 jlist includes process environments (secrets): it is parsed here and only the PORT number is read.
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
        const port = String(e.PORT ?? e.env?.PORT ?? "");
        console.log([p.pm_id, p.pid, e.status, e.pm_cwd, e.pm_exec_path, /^\d{2,5}$/.test(port) ? port : "-"].join("\t"));
      }
    });'
}

# PORT=… from a .env file (digits only); empty if absent. Nothing else is read.
env_port() {
  if [ -r "$1" ]; then sed -n 's/^[[:space:]]*PORT[[:space:]]*=[[:space:]]*["'\'']\{0,1\}\([0-9]\{2,5\}\).*/\1/p' "$1" | tail -n 1; fi
}
under() { case "$1/" in "$2"/*) return 0 ;; *) return 1 ;; esac; }   # under <path> <root>

# Finds the PM2 process and checks that it runs APP_ROOT/backend on the expected port. Sets LIVE_DIR, PROC_CWD, HEALTH_PORT.
find_backend() {
  command -v pm2 >/dev/null 2>&1 || fail "pm2 not found on the server PATH for $(id -un)."
  local info; info=$(pm2_info) || fail "Could not read the PM2 process list (pm2 jlist) as $(id -un)."
  [ -n "$info" ] || fail "No PM2 process named '$PM2_APP_NAME' for user $(id -un). This workflow never creates PM2 processes: see deploy/README.md."
  local id pid status cwd script port root_real backend_real
  root_real=$(readlink -f "$APP_ROOT")
  backend_real=$(readlink -f "$BACKEND_DIR" 2>/dev/null || true)
  [ -n "$backend_real" ] && [ -d "$backend_real" ] || fail "$BACKEND_DIR does not exist."
  while IFS=$'\t' read -r id pid status cwd script port; do
    if [ -n "$PROC_CWD" ] && [ "$cwd" != "$PROC_CWD" ]; then fail "PM2 processes named '$PM2_APP_NAME' run from different folders. Refusing."; fi
    PROC_CWD=$cwd
    if [ "$port" != "-" ]; then HEALTH_PORT=$port; fi
    log "PM2 '$PM2_APP_NAME': id=$id pid=$pid status=$status cwd=$cwd script=$script"
    local real_cwd live=""
    real_cwd=$(readlink -f "$cwd" 2>/dev/null || true)
    if [ -z "$real_cwd" ] || ! under "$real_cwd" "$root_real"; then
      fail "PM2 process '$PM2_APP_NAME' runs from '$cwd', which is outside $APP_ROOT. Refusing to deploy into it."
    fi
    case "$script" in
      */src/server.js) live=$(readlink -f "${script%/src/server.js}" 2>/dev/null || true) ;;
      */npm|*/npm-cli.js|npm) live=$real_cwd ;;   # pm2 start npm -- start
      *) fail "PM2 process '$PM2_APP_NAME' runs '$script'; expected <backend>/src/server.js or npm. Refusing." ;;
    esac
    if [ "$live" != "$backend_real" ]; then fail "PM2 process '$PM2_APP_NAME' runs the backend in '${live:-?}', expected $BACKEND_DIR. Refusing."; fi
    if [ ! -f "$live/src/server.js" ] || [ ! -f "$live/package.json" ]; then
      fail "'$live' does not look like the backend folder (src/server.js or package.json missing). Refusing."
    fi
    LIVE_DIR=$live
  done <<< "$info"

  # The port the backend listens on: PM2's environment, else the .env node reads (its cwd), else BACKEND_PORT.
  if [ -z "$HEALTH_PORT" ]; then
    HEALTH_PORT=$(env_port "$PROC_CWD/.env")
  fi
  HEALTH_PORT=${HEALTH_PORT:-$BACKEND_PORT}
  [ "$HEALTH_PORT" = "$BACKEND_PORT" ] || fail "The backend is set to port $HEALTH_PORT, expected $BACKEND_PORT. Refusing; deploys never change the port."
  log "Backend folder: $LIVE_DIR. Port: $HEALTH_PORT."
}

# Reads only NODE_ENV and whether DB_USER/DB_PASSWORD are still template placeholders. Prints no values.
check_env_file() {
  local f=$1 perm env_node
  perm=$(stat -c %a "$f" 2>/dev/null || echo "?")
  case "$perm" in 600|640|400|440) ;; *) warn "$f has permissions $perm; 600 is recommended (chmod 600)." ;; esac
  env_node=$(sed -n 's/^[[:space:]]*NODE_ENV[[:space:]]*=[[:space:]]*["'\'']\{0,1\}\([a-z]*\).*/\1/p' "$f" | tail -n 1)
  [ "$env_node" = production ] || warn "$f sets NODE_ENV='${env_node:-unset}', expected 'production' (unless PM2 sets it)."
  if grep -qE '^[[:space:]]*DB_(USER|PASSWORD)[[:space:]]*=[[:space:]]*<' "$f"; then
    warn "$f still has the .env.example placeholder for DB_USER/DB_PASSWORD: the API will run but report the database as down. Fill it in by hand; deploys never edit it."
  fi
}

check() {
  log "Server checks for backend deploy (read-only). APP_ROOT=$APP_ROOT"
  ensure_tools
  [ -d "$APP_ROOT" ] || fail "$APP_ROOT does not exist."
  [ -w "$APP_ROOT" ] || fail "$APP_ROOT is not writable by $(id -un)."
  local nodev; nodev=$(node -v)
  log "node $nodev, npm $(npm -v)"
  local avail; avail=$(df -Pk "$APP_ROOT" | awk 'NR==2 {print $4}')
  [ "${avail:-0}" -ge 524288 ] || fail "Less than 512 MB free on the disk holding $APP_ROOT."

  find_backend
  if [ ! -w "$LIVE_DIR" ] || [ ! -w "$LIVE_DIR/src" ]; then fail "$LIVE_DIR (or its src/) is not writable by $(id -un)."; fi
  if [ -f "$PROC_CWD/.env" ]; then check_env_file "$PROC_CWD/.env"
  else warn "No .env in $PROC_CWD; the backend must get its settings from PM2. Deploys never create or edit a .env."
  fi
  if [ -d "$LIVE_DIR/.git" ] || [ -d "$(dirname "$LIVE_DIR")/.git" ]; then
    log "Note: $LIVE_DIR is inside a git checkout; deployed files will show as modified there. The deploy does not use git."
  fi
  log "Checks passed."
}

health() {  # prints the database status on success; exits non-zero otherwise
  node -e '
    fetch(process.argv[1], { signal: AbortSignal.timeout(5000) })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (r.status !== 200 || b?.data?.status !== "ok") process.exit(2);
        process.stdout.write(String(b.data.database ?? "unknown"));
      })
      .catch(() => process.exit(1));' "http://127.0.0.1:$HEALTH_PORT/api/health"
}

# Waits until every PM2 process $PM2_APP_NAME is online, runs in folder $1 and /api/health answers 200 "ok".
verify() {
  local want; want=$(readlink -f "$1")
  local i info ok db id pid status cwd script port
  for i in $(seq 1 30); do
    sleep 2
    info=$(pm2_info) || continue
    [ -n "$info" ] || continue
    ok=true
    while IFS=$'\t' read -r id pid status cwd script port; do
      if [ "$status" != online ] || ! [[ "$pid" =~ ^[0-9]+$ ]] || [ "$pid" = 0 ]; then ok=false; continue; fi
      # The process must really run from the expected folder (PM2 must not have pinned an old resolved path).
      [ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null)" = "$want" ] || ok=false
    done <<< "$info"
    [ "$ok" = true ] || continue
    if db=$(health); then
      log "Health check passed on 127.0.0.1:$HEALTH_PORT (database: $db)."
      [ "$db" = up ] || warn "The API is running, but its database status is '$db'. The code is deployed; check the server's DB settings in its .env (deploys never edit it)."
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

PENDING=""   # a staging folder being built; removed on exit unless it went live
LOCKDIR=""
on_exit() {
  if [ -n "$PENDING" ] && [ -d "$PENDING" ]; then rm -rf -- "$PENDING"; fi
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

record_success() {
  printf '%s\n' "$COMMIT_SHA" > "$STATE/backend.sha.tmp" && mv -f "$STATE/backend.sha.tmp" "$STATE/backend.sha"
}

# Unpacks and validates the uploaded package into folder $1, then installs production dependencies there.
# The running backend is not touched.
prepare_package() {
  local dir=$1 tarball="$INCOMING/backend-$RELEASE_ID.tar.gz"
  [ -f "$tarball" ] || fail "Uploaded package $tarball not found."
  echo "$TARBALL_SHA256  $tarball" | sha256sum -c --quiet - || fail "Package checksum mismatch. Nothing was changed."
  [ ! -e "$dir" ] || fail "$dir already exists."
  mkdir -p "$dir"; PENDING=$dir
  tar -xzf "$tarball" -C "$dir" --no-same-owner
  [ -f "$dir/src/server.js" ] && [ -f "$dir/package-lock.json" ] || fail "Package is incomplete (src/server.js or package-lock.json missing)."
  [ ! -e "$dir/.env" ] || fail "Package unexpectedly contains a .env. Refusing."
  log "Installing production dependencies (npm ci --omit=dev --ignore-scripts)"
  (cd "$dir" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error) \
    || fail "npm ci failed. The running backend was not changed."
  node --check "$dir/src/server.js" || fail "Syntax check failed. The running backend was not changed."
  printf '%s\n' "$COMMIT_SHA" > "$dir/.release-commit"
}

deploy() {
  [[ "${RELEASE_ID:-}" =~ ^[0-9]{14}-[0-9a-f]{7}$ ]] || fail "RELEASE_ID is missing or invalid."
  [[ "${COMMIT_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || fail "COMMIT_SHA is missing or invalid."
  [[ "${TARBALL_SHA256:-}" =~ ^[0-9a-f]{64}$ ]] || fail "TARBALL_SHA256 is missing or invalid."
  mkdir -p "$LOGS" "$STATE" "$INCOMING"
  LOG_FILE="$LOGS/deploy.log"
  acquire_lock
  log "=== Backend deploy $RELEASE_ID (commit $COMMIT_SHA) ==="
  check
  deploy_inplace
  rm -f -- "$INCOMING/backend-$RELEASE_ID.tar.gz"
  log "=== Backend deploy $RELEASE_ID succeeded ==="
}

# ------------------------------------------------------------------ swap in place
ITEMS=(src scripts package.json package-lock.json node_modules .release-commit)

# swap_in <from> <to> <keep>: moves each item of <to> into <keep>, then each item of <from> into <to>.
# Renames only; nothing else in <to> (.env, logs, uploads, .git …) is touched. Every completed move is recorded
# (MOVED_OUT: <to> → <keep>, MOVED_IN: <from> → <to>) so restore_from undoes exactly those and nothing else.
MOVED_OUT=(); MOVED_IN=()
swap_in() {
  local from=$1 to=$2 keep=$3 i
  MOVED_OUT=(); MOVED_IN=()
  mkdir -p "$keep" || return 1
  for i in "${ITEMS[@]}"; do
    if [ -e "$to/$i" ] || [ -L "$to/$i" ]; then mv -- "$to/$i" "$keep/$i" || return 1; MOVED_OUT+=("$i"); fi
    if [ -e "$from/$i" ]; then mv -- "$from/$i" "$to/$i" || return 1; MOVED_IN+=("$i"); fi
  done
}

# restore_from <keep>: undoes the last swap_in into LIVE_DIR. Removes only items that swap_in moved IN, and
# moves back only items it moved OUT; anything never moved stays exactly where it is.
restore_from() {
  local keep=$1 i ok=0
  for i in "${MOVED_IN[@]}"; do rm -rf -- "${LIVE_DIR:?}/$i" || ok=1; done
  for i in "${MOVED_OUT[@]}"; do
    if [ -e "$keep/$i" ] || [ -L "$keep/$i" ]; then mv -- "$keep/$i" "$LIVE_DIR/$i" || ok=1; fi
  done
  return $ok
}

prune_backups() {  # keep the 3 newest backups
  local d
  ls -1 "$BACKUPS" 2>/dev/null | grep -E '^backend-[0-9]{14}-' | sort -r | tail -n +4 | while read -r d; do
    rm -rf -- "${BACKUPS:?}/$d" && log "Removed old backup $d"
  done
}

deploy_inplace() {
  local stage="$INCOMING/stage-$RELEASE_ID" keep="$BACKUPS/backend-$RELEASE_ID"
  [ ! -e "$keep" ] || fail "$keep already exists."
  prepare_package "$stage"

  log "Swapping the new code into $LIVE_DIR (previous version kept in $keep; .env and other files untouched)"
  mkdir -p "$BACKUPS"
  if ! swap_in "$stage" "$LIVE_DIR" "$keep"; then
    restore_from "$keep" || true
    fail "Swapping files into $LIVE_DIR failed; the previous files were put back. Nothing was restarted."
  fi

  log "Restarting PM2 process '$PM2_APP_NAME' (only this process)"
  if ! restart_app || ! verify "$PROC_CWD"; then
    warn "New version failed to start or failed its health check. Recent logs: pm2 logs $PM2_APP_NAME --lines 50"
    log "Rolling back: restoring the previous files from $keep"
    if restore_from "$keep" && restart_app && verify "$PROC_CWD"; then
      log "Rollback succeeded."
    else
      warn "Rollback health check failed too. Check: pm2 logs $PM2_APP_NAME"
    fi
    fail "Backend deploy $RELEASE_ID failed and was rolled back."
  fi
  rm -rf -- "$stage"; PENDING=""
  record_success
  printf '%s\n' "$keep" > "$STATE/backend.previous"
  prune_backups
}

# ------------------------------------------------------------------ read-only health check
health_check() {
  ensure_tools
  find_backend
  local info id pid status rest
  info=$(pm2_info) || fail "Could not read the PM2 process list."
  while IFS=$'\t' read -r id pid status rest; do
    [ "$status" = online ] || fail "PM2 process '$PM2_APP_NAME' (id $id) is '$status', not online."
  done <<< "$info"
  # Other PM2 processes: how many are online, never their names (GitHub logs of a public repository are public).
  pm2 jlist 2>/dev/null | PM2_APP_NAME="$PM2_APP_NAME" node -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
      const line = s.split(/\r?\n/).reverse().find(l => /^\s*\[(\{|\s*\])/.test(l)) ?? "[]";
      let list = []; try { list = JSON.parse(line); } catch { return; }
      const others = list.filter(p => p.name !== process.env.PM2_APP_NAME);
      console.log(`Other PM2 processes: ${others.length}, online: ${others.filter(p => p.pm2_env?.status === "online").length}`);
    });' || true
  local db
  db=$(health) || fail "The API on 127.0.0.1:$HEALTH_PORT is not answering /api/health with status ok. Check: pm2 logs $PM2_APP_NAME"
  log "API healthy on 127.0.0.1:$HEALTH_PORT (database: $db). Deployed backend commit: $(cat "$STATE/backend.sha" 2>/dev/null || echo unknown)."
  [ "$db" = up ] || warn "The database status is '$db'. Check the DB settings in the server's backend .env (deploys never edit it)."
}

# ------------------------------------------------------------------ manual rollback
rollback() {
  mkdir -p "$LOGS" "$STATE"
  LOG_FILE="$LOGS/deploy.log"
  acquire_lock
  ensure_tools
  find_backend
  local prev; prev=$(cat "$STATE/backend.previous" 2>/dev/null || true)
  [ -n "$prev" ] && [ -d "$prev" ] || fail "No previous version recorded in $STATE/backend.previous."
  case "$prev" in "$BACKUPS"/backend-*) ;; *) fail "Recorded backup '$prev' is not under $BACKUPS. Refusing." ;; esac
  local undo; undo="$BACKUPS/backend-$(date -u +%Y%m%d%H%M%S)-rollbk"
  log "=== Manual rollback of $LIVE_DIR to $prev (the replaced version is kept in $undo) ==="
  swap_in "$prev" "$LIVE_DIR" "$undo" || { restore_from "$undo" || true; fail "Rollback swap failed; files restored."; }
  { restart_app && verify "$PROC_CWD"; } || fail "Rollback health check failed. Check: pm2 logs $PM2_APP_NAME"
  printf '%s\n' "$undo" > "$STATE/backend.previous"
  local sha; sha=$(cat "$LIVE_DIR/.release-commit" 2>/dev/null || true)
  # A version from before this workflow has no recorded commit: clear the state instead of naming the wrong one.
  if [ -n "$sha" ]; then printf '%s\n' "$sha" > "$STATE/backend.sha"; else rm -f -- "$STATE/backend.sha"; fi
  log "=== Rolled back. The next workflow run redeploys if the code differs. ==="
}

main "$@"
