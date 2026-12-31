#!/bin/sh
# usage: sh scripts/plugin.sh list
#        sh scripts/plugin.sh add NAME [COMMIT|newest]   (default: the commit in pins.txt)
#        sh scripts/plugin.sh remove NAME
# NAME is the end of the repo name: mcp-plugin-NAME.
set -u
# shellcheck source=scripts/lib.sh
. "$(dirname "$0")/lib.sh"

main() {
  action=${1:-}; name=${2:-}; commit=${3:-}
  case $action in
    list) registry list; exit ;;
    add|remove) ;;
    *) sed -n '2,5s/^# //p' "$0"; exit 2 ;;
  esac
  case $name in ''|core|migrate|-*|*[!a-z0-9-]*) fail "'$name' is not a plugin name" ;; esac

  if [ "$action" = remove ]; then
    [ -n "$(lookup "$name" "$INSTALLED")" ] || fail "$name is not installed"
    run "$name unregistered" registry remove "http://$name:8787" || fail "could not unregister $name"
    run "$name stopped" docker compose rm -sf "$name" || fail "could not stop $name"
    set_pin "$name"; write_plugins; rm -rf "state/src/$name"
    ok "$name removed"
    relink_maker "$name" || fail "maker did not restart"
    exit
  fi

  [ -n "$commit" ] || commit=$(lookup "$name" pins.txt)
  [ -n "$commit" ] && [ "$commit" != newest ] || commit=$(newest "$name")
  [ -n "$commit" ] || fail "no repo found at $(repo_url "$name")"
  run "$name downloaded" fetch_src "$name" "$commit" || fail "$name was not added"
  previous=$(lookup "$name" "$INSTALLED")
  use_new_src "$name"; set_pin "$name" "$commit"; write_plugins
  if run "$name started" start "$name" && run "$name registered" register "$name"; then
    rm -rf "state/src/$name.old"
    relink_maker "$name" || fail "maker did not restart"
  else
    if [ -n "$previous" ]; then
      rm -rf "state/src/$name"; mv "state/src/$name.old" "state/src/$name"
      set_pin "$name" "$previous"; write_plugins; start "$name" >/dev/null 2>&1
      fail "$name did not work, so the previous version is back"
    fi
    docker compose rm -sf "$name" >/dev/null 2>&1
    set_pin "$name"; write_plugins; rm -rf "state/src/$name"
    fail "$name did not work, so it was removed again"
  fi
}
main "$@"
