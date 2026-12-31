#!/bin/sh
# Installs or repairs everything on a machine that already has Docker.
# Safe to run again: keeps your tokens, plugins and database.
# usage: sh scripts/install.sh           (--wait only waits for a healthy state)
set -u
# shellcheck source=scripts/lib.sh
. "$(dirname "$0")/lib.sh"

main() {
  if [ "${1:-}" = --wait ]; then
    for n in core $(installed_plugins); do run "$n is healthy" wait_healthy "$n" || fail "$n is not healthy"; done
    exit 0
  fi

  for t in git curl; do command -v "$t" >/dev/null || fail "$t is not installed"; done
  docker compose version >/dev/null 2>&1 || fail "Docker with Compose v2 is not installed"
  docker info >/dev/null 2>&1 || fail "cannot reach Docker (not running, or you need root)"

  secrets=state/secrets/core.env
  if [ ! -s "$secrets" ]; then
    random() { od -An -tx1 -N24 /dev/urandom | tr -d ' \n'; }
    printf 'PLUGIN_REGISTER_TOKEN=%s\nMCP_ACCESS_TOKEN=%s\n' "$(random)" "$(random)" >"$secrets"
    ok "tokens created"
  fi
  # The containers run as uid 1000. Only that user (and root) can read the tokens.
  if [ "$(id -u)" = 0 ]; then chown 1000:1000 "$secrets" state/data/core || fail "cannot set file owners"; fi
  chmod 400 "$secrets"

  [ -s "$INSTALLED" ] || for n in core maker qr; do set_pin "$n" "$(lookup "$n" pins.txt)"; done
  [ -n "$(lookup core "$INSTALLED")" ] || set_pin core "$(lookup core pins.txt)"

  for n in core $(installed_plugins); do
    run "$n downloaded" fetch_src "$n" "$(lookup "$n" "$INSTALLED")" || fail "could not download $n"
    use_new_src "$n"; rm -rf "state/src/$n.old"
  done
  write_plugins
  run "runtime image built" docker compose build migrate || fail "image build failed"

  run "router started" start core || fail "router did not start"
  run "/mcp refuses requests without the token" registry locked || {
    docker compose stop core >/dev/null 2>&1; fail "/mcp is not locked, so the router was stopped"; }
  for n in $(installed_plugins); do
    run "$n started" start "$n" || fail "$n did not start"
    run "$n registered" register "$n" || fail "$n could not be registered"
  done

  ip=$(hostname -I 2>/dev/null | cut -d' ' -f1)
  echo
  echo "Router:  http://${ip:-localhost}:$MCP_PORT/mcp"
  echo "Tokens:  $PWD/$secrets"
}
main "$@"
