# Shared by the scripts here. Source it; it moves to the project folder.
# shellcheck shell=sh
cd "$(dirname "$0")/.." || exit 1
umask 077
mkdir -p state/src state/data/core state/secrets state/backups
LOG=state/last-run.log
INSTALLED=state/installed.txt   # "name commit" per line: what is running now
[ -f .env ] || cp .env.example .env
# shellcheck source=/dev/null
. ./.env

ok()   { printf 'ok    %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1" >&2; exit 1; }
# run "what it does" command...   Hides the output unless the command fails.
run() {
  what=$1; shift
  if "$@" >"$LOG" 2>&1 </dev/null; then ok "$what"; else
    tail -n 20 "$LOG" | sed 's/^/      /' >&2
    return 1
  fi
}

repo_url() { if [ "$1" = core ]; then echo "$MCP_REPO_BASE/mcp-core"; else echo "$MCP_REPO_BASE/mcp-plugin-$1"; fi; }
lookup()   { awk -v n="$1" '$1 == n {print $2; exit}' "$2" 2>/dev/null; }
newest()   { git ls-remote "$(repo_url "$1")" HEAD 2>/dev/null </dev/null | cut -f1; }
installed_plugins() { awk '$1 != "core" && NF == 2 {print $1}' "$INSTALLED" 2>/dev/null; }

set_pin() { # name commit   (no commit: forget it)
  { grep -v "^$1 " "$INSTALLED" 2>/dev/null; [ -z "${2:-}" ] || echo "$1 $2"; } >"$INSTALLED.new"
  mv "$INSTALLED.new" "$INSTALLED"
}

# Downloads one exact commit to state/src/NAME.new. Applies patches/ to the router.
fetch_src() { # name commit
  new=state/src/$1.new
  rm -rf "$new" && mkdir -p "$new" || return 1
  git -C "$new" init -q &&
    git -C "$new" fetch -q --depth 1 "$(repo_url "$1")" "$2" &&
    git -C "$new" checkout -q --detach FETCH_HEAD || return 1
  TZ=UTC0 git -C "$new" show -s --date=format-local:%Y-%m-%dT%H:%M:%S.000Z --format=%cd HEAD >"$new/.deployed_at" || return 1
  if [ "$1" = core ]; then
    for p in patches/*.patch; do
      [ -f "$p" ] || continue
      git -C "$new" apply "$PWD/$p" || { echo "$p does not fit this mcp-core commit"; return 1; }
    done
  elif grep -Eq '"(d1_databases|kv_namespaces|r2_buckets|durable_objects|vectorize|ai|queues)"' "$new/wrangler.jsonc"; then
    echo "$1 stores data or needs Cloudflare services. This setup only runs plugins that do neither."
    return 1
  fi
  rm -rf "$new/.git" && chmod -R a+rX "$new"
}
use_new_src() { # name   (keeps the previous copy as NAME.old)
  rm -rf "state/src/$1.old"
  [ ! -d "state/src/$1" ] || mv "state/src/$1" "state/src/$1.old"
  mv "state/src/$1.new" "state/src/$1"
}

# One Compose service per plugin, all with the same limits.
write_plugins() {
  {
    cat <<'YAML'
# Written by scripts/plugin.sh. Changes here are lost.
x-plugin: &plugin
  image: mcp-runtime:local
  pull_policy: never
  init: true
  restart: unless-stopped
  read_only: true
  tmpfs: ["/tmp:size=64m"]
  cap_drop: [ALL]
  security_opt: ["no-new-privileges:true"]
  pids_limit: 128
  cpus: 0.5
  mem_limit: 320m
  memswap_limit: 320m
  logging: { driver: json-file, options: { max-size: 1m, max-file: "2" } }
  networks: [plugins]
  healthcheck:
    test: ["CMD", "curl", "-fsS", "-m", "8", "-o", "/dev/null", "http://127.0.0.1:8787/.well-known/mcp-plugin.json"]
    interval: 60s
    timeout: 10s
    start_period: 90s
    start_interval: 2s
YAML
    if [ -z "$(installed_plugins)" ]; then echo "services: {}"; else
      echo "services:"
      for n in $(installed_plugins); do
        printf '  "%s":\n    <<: *plugin\n    volumes: ["./state/src/%s:/src:ro"]\n' "$n" "$n"
        # maker_circuit's simulate mode passes the work on to circuit-sim.
        if [ "$n" = maker ] && [ -n "$(lookup circuit-sim "$INSTALLED")" ]; then
          echo "    environment: { WORKER_VARS: '{\"CIRCUIT_SIM_URL\":\"http://circuit-sim:8787\"}' }"
        fi
      done
    fi
  } >state/plugins.yaml.new
  mv state/plugins.yaml.new state/plugins.yaml
}

wait_healthy() { # service
  tries=0
  while [ $tries -lt 90 ]; do
    id=$(docker compose ps -q "$1" 2>/dev/null </dev/null)
    [ -n "$id" ] && [ "$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null)" = healthy ] && return 0
    tries=$((tries + 1)); sleep 1
  done
  docker compose logs --tail 15 "$1" 2>&1 </dev/null
  return 1
}
start() { # service   (always picks up new code and settings)
  docker compose up -d --force-recreate "$1" && wait_healthy "$1"
}
registry() { docker compose exec -T core node registry.mjs "$@" </dev/null; }
relink_maker() { # name   (maker's settings depend on whether circuit-sim is installed)
  [ "$1" = circuit-sim ] && [ -n "$(lookup maker "$INSTALLED")" ] || return 0
  run "maker restarted to match" start maker
}
register() { registry add "http://$1:8787"; }
