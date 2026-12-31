#!/bin/sh
# End-to-end test on this machine: installs into a scratch copy, checks it,
# restarts it, removes and re-adds a plugin, backs up and restores.
# Uses its own project name and port, so it never touches a real install.
# usage: sh tests/e2e.sh        (KEEP=1 leaves it running)
set -u
here=$(cd "$(dirname "$0")/.." && pwd)
port=${PORT:-18787}
work=$(mktemp -d "${TMPDIR:-/tmp}/mcp-e2e.XXXXXX")
bad=0

step() {
  title=$1; shift
  if "$@" >"$work/log" 2>&1; then echo "ok    $title"
  else echo "FAIL  $title"; tail -n 25 "$work/log" | sed 's/^/      /'; bad=1; return 1; fi
}
finish() {
  if [ "${KEEP:-}" = 1 ]; then echo "left running in $work/app"; exit $bad; fi
  if [ -f "$work/app/.env" ]; then (cd "$work/app" && docker compose down -t 5 >/dev/null 2>&1); fi
  rm -rf "$work"
  exit $bad
}
trap finish EXIT
trap 'exit 1' INT TERM

mkdir "$work/app"
(cd "$here" && tar -cf - --exclude .git --exclude state --exclude upstream --exclude node_modules --exclude .env .) |
  tar -xf - -C "$work/app"
cd "$work/app" || exit 1
printf 'COMPOSE_PROJECT_NAME=mcp-e2e\nCOMPOSE_FILE=compose.yaml:state/plugins.yaml\nMCP_BIND=127.0.0.1\nMCP_PORT=%s\nMCP_REPO_BASE=https://github.com/mdesenfants\n' "$port" >.env

verify() { node "$here/tests/verify.mjs" "http://127.0.0.1:$port" state/secrets/core.env; }
only_router_published() {
  [ "$(docker compose ps --format '{{.Publishers}}' | grep -c "$port")" = 1 ] &&
    ! docker compose ps --format '{{.Service}} {{.Publishers}}' | grep -v '^core ' | grep -E '(0\.0\.0\.0|127\.0\.0\.1|::)'
}
plugin_offline() {
  ! docker compose exec -T maker curl -sS -m 5 -o /dev/null https://example.com
}
hardened() {
  for id in $(docker compose ps -q); do
    docker inspect -f '{{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Memory}} {{.HostConfig.NanoCpus}} {{.HostConfig.RestartPolicy.Name}}' "$id" |
      grep -Eq '^node true [1-9][0-9]* [1-9][0-9]* unless-stopped$' || return 1
  done
}
no_secrets_in_logs() {
  while IFS='=' read -r _ value; do
    [ -n "$value" ] || continue
    if docker compose logs 2>&1 | grep -qF "$value"; then return 1; fi
    if grep -rqF "$value" state --include='*.log' --include='*.yaml' --include='*.txt'; then return 1; fi
  done <state/secrets/core.env
}
refuses() { ! "$@"; }
connects() { # uses a throwaway Claude Code config, not yours
  command -v claude >/dev/null || { echo "claude not installed, skipped"; return 0; }
  token=$(sed -n 's/^MCP_ACCESS_TOKEN=//p' state/secrets/core.env)
  mkdir -p "$work/claude"
  CLAUDE_CONFIG_DIR="$work/claude" MCP_ACCESS_TOKEN=$token sh scripts/connect.sh "http://127.0.0.1:$port" &&
    refuses env CLAUDE_CONFIG_DIR="$work/claude" MCP_ACCESS_TOKEN=wrong sh scripts/connect.sh "http://127.0.0.1:$port"
}
old_qr=848e7eea9670989b53f3de2b3d79870052c49698
at_newest() { ! grep -q "$old_qr" state/installed.txt && [ ! -d state/src/qr.old ]; }
gone() { ! sh scripts/plugin.sh list | grep -q "^$1 "; }

step "install"                              sh scripts/install.sh || exit 1
step "acceptance checks"                    verify; cat "$work/log"
step "only the router publishes a port"     only_router_published
step "plugins have no internet access"      plugin_offline
step "non-root, read-only, capped"          hardened
step "no secrets in logs or generated files" no_secrets_in_logs
step "install can be run again"             sh scripts/install.sh
step "connect a PC"                         connects
echo "      memory: $(docker compose stats --no-stream --format '{{.Name}} {{.MemUsage}}' | sed 's/ \/.*//' | tr '\n' ' ')"
step "a bad commit is refused"              refuses sh scripts/plugin.sh add qr 0000000000000000000000000000000000000000
step "qr moved to an older commit"          sh scripts/plugin.sh add qr $old_qr
step "update preview"                       sh scripts/update.sh qr
step "update applied"                       sh scripts/update.sh --apply qr
step "qr is at the newest commit"           at_newest
step "a plugin with a database is refused"  refuses sh scripts/plugin.sh add oaf
step "acceptance checks after update"       verify
step "backup"                               sh scripts/backup.sh
step "remove maker"                         sh scripts/plugin.sh remove maker
step "maker is gone"                        gone maker
step "restore brings the registry back"     sh scripts/backup.sh restore "$(ls state/backups/*.tar.gz | tail -n 1)"
step "maker works after restore"            verify
step "restart everything"                   docker compose restart -t 5
step "wait until healthy"                   sh scripts/install.sh --wait
step "acceptance checks after restart"      verify
if [ $bad = 0 ]; then echo "e2e passed"; else echo "e2e FAILED"; fi
