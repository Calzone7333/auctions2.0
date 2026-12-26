#!/usr/bin/env bash
# AuctionHub frontend – runs ON THE SERVER. The GitHub workflow pipes it over SSH (bash -s). Modes:
#   check   read-only: verifies the web root and the work folders. Changes nothing.
#   deploy  unpacks incoming/frontend-<RELEASE_ID>.tar.gz (an already-successful build), backs up the
#           web root, copies the new files in with index.html LAST (so pages never reference missing
#           assets), and verifies the result. Never deletes files from the web root, and never
#           overwrites .htaccess or .well-known/.
# Environment: APP_ROOT, WEB_ROOT; deploy also RELEASE_ID, COMMIT_SHA, TARBALL_SHA256.
# Never: sudo, Apache or SSL changes, or writes outside WEB_ROOT and APP_ROOT.

main() {
  set -Eeuo pipefail
  exec </dev/null   # the script itself arrives on stdin; keep child processes from reading it

  MODE=${1:-}
  : "${APP_ROOT:?APP_ROOT is required}" "${WEB_ROOT:?WEB_ROOT is required}"
  STAGES="$APP_ROOT/frontend-releases"
  BACKUPS="$APP_ROOT/frontend-backups"
  STATE="$APP_ROOT/state"
  LOGS="$APP_ROOT/logs"
  INCOMING="$APP_ROOT/incoming"
  LOG_FILE=""

  [[ "$APP_ROOT" =~ ^/home/[A-Za-z0-9._-]+/apps/[A-Za-z0-9._-]+$ ]] || fail "APP_ROOT '$APP_ROOT' is not under /home/<user>/apps/. Refusing."
  # Only a dedicated site folder directly under /var/www, never /var/www itself or the default html site.
  [[ "$WEB_ROOT" =~ ^/var/www/[A-Za-z0-9._-]+$ ]] && [ "$WEB_ROOT" != /var/www/html ] \
    || fail "WEB_ROOT '$WEB_ROOT' must be a dedicated folder directly under /var/www (not /var/www/html). Refusing."

  case "$MODE" in
    check) check ;;
    deploy) deploy ;;
    *) fail "Usage: bash remote-frontend.sh check|deploy" ;;
  esac
}

log()  { local l; l="[$(date -u +%Y-%m-%dT%H:%M:%SZ)] [frontend] $*"; echo "$l"; if [ -n "$LOG_FILE" ]; then echo "$l" >> "$LOG_FILE" || true; fi; }
warn() { log "WARNING: $*"; echo "::warning::$*"; }
fail() { log "ERROR: $*"; echo "::error::$*"; exit 1; }

PENDING_STAGE=""
LOCKDIR=""
on_exit() {
  if [ -n "$PENDING_STAGE" ] && [ -d "$PENDING_STAGE" ]; then rm -rf -- "$PENDING_STAGE"; fi
  if [ -n "$LOCKDIR" ]; then rmdir "$LOCKDIR" 2>/dev/null || true; fi
}
trap on_exit EXIT

check() {
  log "Server checks for frontend deploy (read-only). WEB_ROOT=$WEB_ROOT"
  local t
  for t in tar sha256sum find cmp df; do command -v "$t" >/dev/null 2>&1 || fail "$t not found on the server."; done
  [ -d "$APP_ROOT" ] || fail "$APP_ROOT does not exist. Create it during initial setup (deploy/README.md)."
  [ -w "$APP_ROOT" ] || fail "$APP_ROOT is not writable by $(id -un)."
  [ -L "$WEB_ROOT" ] && fail "$WEB_ROOT is a symlink. Refusing (copying through it could write elsewhere)."
  [ -d "$WEB_ROOT" ] || fail "$WEB_ROOT does not exist. Creating it needs a one-time admin step (deploy/README.md); this workflow never uses sudo."
  [ -w "$WEB_ROOT" ] || fail "$WEB_ROOT is not writable by $(id -un). A one-time admin step is needed (deploy/README.md); this workflow never uses sudo."
  local unwritable
  unwritable=$(find "$WEB_ROOT" -mindepth 1 ! -writable -print -quit 2>/dev/null || true)
  [ -z "$unwritable" ] || fail "Some files in $WEB_ROOT are not writable by $(id -un) (e.g. $unwritable). Fix ownership once (deploy/README.md)."
  local avail; avail=$(df -Pk "$APP_ROOT" | awk 'NR==2 {print $4}')
  [ "${avail:-0}" -ge 262144 ] || fail "Less than 256 MB free on the disk holding $APP_ROOT."
  avail=$(df -Pk "$WEB_ROOT" | awk 'NR==2 {print $4}')
  [ "${avail:-0}" -ge 131072 ] || fail "Less than 128 MB free on the disk holding $WEB_ROOT."
  log "Web root: $(find "$WEB_ROOT" -type f | wc -l) files; index.html $([ -f "$WEB_ROOT/index.html" ] && echo present || echo absent); .htaccess $([ -f "$WEB_ROOT/.htaccess" ] && echo 'present (kept as is)' || echo absent)"
  log "Checks passed."
}

acquire_lock() {
  if command -v flock >/dev/null 2>&1; then
    exec 9>"$APP_ROOT/.deploy-frontend.lock"
    flock -n 9 || fail "Another frontend deploy is running on the server."
  else
    mkdir "$APP_ROOT/.deploy-frontend.lockdir" 2>/dev/null || fail "Another frontend deploy is running (or a stale $APP_ROOT/.deploy-frontend.lockdir exists)."
    LOCKDIR="$APP_ROOT/.deploy-frontend.lockdir"
  fi
}

prune() {  # $1 = folder, $2 = how many to keep, $3 = name pattern
  local d
  ls -1 "$1" 2>/dev/null | grep -E "$3" | sort -r | tail -n +"$(( $2 + 1 ))" | while read -r d; do
    rm -rf -- "${1:?}/$d"
  done
}

deploy() {
  [[ "${RELEASE_ID:-}" =~ ^[0-9]{14}-[0-9a-f]{7}$ ]] || fail "RELEASE_ID is missing or invalid."
  [[ "${COMMIT_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || fail "COMMIT_SHA is missing or invalid."
  [[ "${TARBALL_SHA256:-}" =~ ^[0-9a-f]{64}$ ]] || fail "TARBALL_SHA256 is missing or invalid."
  mkdir -p "$LOGS" "$STATE" "$STAGES" "$BACKUPS"
  LOG_FILE="$LOGS/deploy.log"
  acquire_lock
  log "=== Frontend deploy $RELEASE_ID (commit $COMMIT_SHA) ==="
  check

  local tarball="$INCOMING/frontend-$RELEASE_ID.tar.gz" stage="$STAGES/$RELEASE_ID"
  [ -f "$tarball" ] || fail "Uploaded build $tarball not found."
  echo "$TARBALL_SHA256  $tarball" | sha256sum -c --quiet - || fail "Build checksum mismatch. Nothing was changed."
  [ ! -e "$stage" ] || fail "$stage already exists."

  # 1. Unpack and validate in a staging folder (the live site is untouched so far).
  mkdir "$stage"; PENDING_STAGE="$stage"
  tar -xzf "$tarball" -C "$stage" --no-same-owner
  [ -s "$stage/index.html" ] || fail "Build has no index.html. Nothing was changed."
  if find "$stage" -type l | grep -q .; then fail "Build contains symlinks. Refusing."; fi
  local ref missing=0
  while read -r ref; do
    [ -f "$stage/$ref" ] || { warn "index.html references /$ref, which is not in the build"; missing=1; }
  done < <(grep -oE '(src|href)="/assets/[^"?#]+' "$stage/index.html" | sed -E 's/^(src|href)="\///' | sort -u)
  [ "$missing" = 0 ] || fail "Build is inconsistent. Nothing was changed."
  chmod -R u=rwX,go=rX "$stage"   # Apache must be able to read the files (they are public anyway)

  # 2. Back up the current web root (for a manual restore).
  local backup="$BACKUPS/before-$RELEASE_ID.tar.gz"
  (umask 077; tar -czf "$backup" -C "$WEB_ROOT" .)
  log "Backed up $WEB_ROOT to $backup"

  # 3. Copy everything except index.html (new hashed assets appear next to the old ones; nothing is deleted),
  #    never touching .htaccess or .well-known/.
  (cd "$stage" && tar --exclude=./index.html --exclude=./.htaccess --exclude=./.well-known -cf - .) \
    | (cd "$WEB_ROOT" && tar -xf - --no-same-owner --no-overwrite-dir) \
    || fail "Copying assets failed. index.html was not replaced, so the site still serves the previous version. Backup: $backup"

  # 4. Swap index.html atomically (rename within the same folder).
  local tmp="$WEB_ROOT/.index.html.new.$$"
  cp "$stage/index.html" "$tmp" && chmod 644 "$tmp" && mv -f "$tmp" "$WEB_ROOT/index.html" \
    || { rm -f -- "$tmp"; fail "Replacing index.html failed; the previous index.html is still live. Backup: $backup"; }

  # 5. Verify.
  cmp -s "$stage/index.html" "$WEB_ROOT/index.html" || fail "index.html in $WEB_ROOT does not match the build. Backup: $backup"
  while read -r ref; do
    [ -f "$WEB_ROOT/$ref" ] || fail "Live index.html references /$ref, which is missing in $WEB_ROOT. Backup: $backup"
  done < <(grep -oE '(src|href)="/assets/[^"?#]+' "$WEB_ROOT/index.html" | sed -E 's/^(src|href)="\///' | sort -u)

  PENDING_STAGE=""
  printf '%s\n' "$COMMIT_SHA" > "$STATE/frontend.sha.tmp" && mv -f "$STATE/frontend.sha.tmp" "$STATE/frontend.sha"
  rm -f -- "$tarball"
  prune "$STAGES" 3 '^[0-9]{14}-[0-9a-f]{7}$'
  prune "$BACKUPS" 5 '^before-[0-9]{14}-[0-9a-f]{7}\.tar\.gz$'
  log "=== Frontend deploy $RELEASE_ID succeeded ($(find "$stage" -type f | wc -l) files) ==="
}

main "$@"
