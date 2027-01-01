#!/bin/sh
# Moves the router and plugins to the newest commits, one at a time.
# A service that does not come back healthy returns to its previous version.
# usage: sh scripts/update.sh [--tested] [--apply] [NAME...]
# Without --apply it only shows what would change. With it, it backs up first.
# --tested uses the commits in pins.txt, which passed the tests, not the newest.
set -u
# shellcheck source=scripts/lib.sh
. "$(dirname "$0")/lib.sh"

update_one() { # name commit
  name=$1; old=$(lookup "$name" "$INSTALLED")
  run "$name downloaded" fetch_src "$name" "$2" || return 1
  use_new_src "$name"; set_pin "$name" "$2"
  if run "$name started" start "$name"; then
    if [ "$name" = core ]; then check="registry locked"; else check="register $name"; fi
    # shellcheck disable=SC2086 # two words on purpose
    if run "$name checked" $check; then rm -rf "state/src/$name.old"; return 0; fi
  fi
  rm -rf "state/src/$name"; mv "state/src/$name.old" "state/src/$name"; set_pin "$name" "$old"
  run "$name put back to the previous version" start "$name"
  return 1
}

main() {
  apply=no; tested=no
  while :; do
    case ${1:-} in
      --apply) apply=yes ;;
      --tested) tested=yes ;;
      *) break ;;
    esac
    shift
  done
  # shellcheck disable=SC2046 # one word per plugin on purpose
  [ $# -gt 0 ] || set -- core $(installed_plugins)

  todo=
  for n in "$@"; do
    old=$(lookup "$n" "$INSTALLED"); [ -n "$old" ] || fail "$n is not installed"
    if [ $tested = yes ]; then
      new=$(lookup "$n" pins.txt); [ -n "$new" ] || fail "$n is not in pins.txt"
    else
      new=$(newest "$n"); [ -n "$new" ] || fail "cannot reach $(repo_url "$n")"
    fi
    if [ "$old" = "$new" ]; then ok "$n is up to date"; else
      echo "new   $n: $(repo_url "$n")/compare/$old...$new"
      todo="$todo $n=$new"
    fi
  done
  [ -n "$todo" ] || exit 0
  if [ $apply = no ]; then echo; echo "Read the changes above, then run the same command with --apply"; exit 0; fi

  sh scripts/backup.sh || fail "no backup, so nothing was updated"
  bad=
  for item in $todo; do update_one "${item%%=*}" "${item#*=}" || bad="$bad ${item%%=*}"; done
  [ -z "$bad" ] || fail "not updated:$bad"
  ok "all updated"
}
main "$@"
