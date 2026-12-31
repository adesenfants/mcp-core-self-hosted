#!/bin/sh
# Backs up the database and the list of installed versions. Tokens are not included.
# Stops the router for a few seconds so the copy is consistent.
# usage: sh scripts/backup.sh
#        sh scripts/backup.sh restore state/backups/FILE.tar.gz
set -u
# shellcheck source=scripts/lib.sh
. "$(dirname "$0")/lib.sh"

main() {
  stamp=$(date +%Y%m%d-%H%M%S)
  if [ "${1:-}" = restore ]; then
    file=${2:-}; [ -f "$file" ] || fail "no such backup: $file"
    tar -tzf "$file" >"$LOG" 2>&1 && grep -q '^data/core/' "$LOG" && grep -q '^installed.txt$' "$LOG" ||
      fail "$file is not one of these backups"
    run "everything stopped" docker compose down || fail "could not stop"
    # The current database is moved aside, never deleted.
    mv state/data "state/data.before-restore-$stamp" && cp "$INSTALLED" "state/data.before-restore-$stamp/installed.txt" ||
      fail "could not set the current data aside"
    run "backup unpacked" tar -xzf "$file" -C state || fail "could not unpack; the old data is in state/data.before-restore-$stamp"
    ok "previous data kept in state/data.before-restore-$stamp"
    exec sh scripts/install.sh
  fi

  file=state/backups/$stamp.tar.gz
  trap 'docker compose start core >/dev/null 2>&1' EXIT
  run "router paused" docker compose stop core || fail "could not stop the router"
  run "saved $file" tar -czf "$file" -C state data/core installed.txt || fail "backup failed"
  run "router started again" docker compose start core || fail "router did not start"
  trap - EXIT
  run "router healthy" wait_healthy core || fail "router is not healthy"
}
main "$@"
