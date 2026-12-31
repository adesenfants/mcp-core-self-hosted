#!/bin/sh
# Connects Claude Code on this PC to the router, for every project (user scope).
# Asks for MCP_ACCESS_TOKEN, tests it, then adds the server as "mcp-core".
# usage: sh scripts/connect.sh http://SERVER:8787
set -u
ok()   { printf 'ok    %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1" >&2; exit 1; }

main() {
  url=${1:-}; url=${url%/}
  case $url in http://*|https://*) ;; *) fail "usage: sh connect.sh http://SERVER:8787" ;; esac
  command -v claude >/dev/null || fail "Claude Code is not installed on this PC"
  command -v curl >/dev/null || fail "curl is not installed on this PC"

  token=${MCP_ACCESS_TOKEN:-}
  if [ -z "$token" ]; then
    trap 'stty echo </dev/tty' EXIT INT TERM
    printf 'MCP_ACCESS_TOKEN (hidden): ' >/dev/tty
    stty -echo </dev/tty; read -r token </dev/tty; stty echo </dev/tty; echo >/dev/tty
    trap - EXIT INT TERM
  fi
  token=${token#MCP_ACCESS_TOKEN=}   # accept the whole line from core.env too
  case $token in ''|*[!A-Za-z0-9]*) fail "that does not look like the token" ;; esac

  # The header goes in on stdin so the token is not visible in the process list.
  code=$(printf 'header = "Authorization: Bearer %s"\n' "$token" |
    curl -sS -K - -m 10 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
      -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "$url/mcp" 2>/dev/null)
  case $code in
    200) ok "router answered and accepted the token" ;;
    401) fail "the router refused that token" ;;
    *)   fail "no answer from $url (HTTP ${code:-none}); is this PC on the same network?" ;;
  esac

  claude mcp remove --scope user mcp-core >/dev/null 2>&1
  claude mcp add --scope user --transport http mcp-core "$url/mcp" \
    --header "Authorization: Bearer $token" >/dev/null 2>&1 || fail "Claude Code could not add the server"
  ok "added to Claude Code as mcp-core"
  if claude mcp get mcp-core 2>/dev/null | grep -q Connected; then ok "Claude Code connected"
  else fail "added, but Claude Code did not connect; run: claude mcp list"; fi
}
main "$@"
