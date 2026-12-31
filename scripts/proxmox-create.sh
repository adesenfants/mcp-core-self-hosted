#!/bin/sh
# Optional: creates a small, capped Debian container on Proxmox with Docker in it.
# Installs nothing on the Proxmox host and changes no other guest.
# Safe to run again: it continues with a container it created earlier.
# usage (from your PC): ssh root@HOST env CTID=116 sh -s < scripts/proxmox-create.sh

CTID=${CTID:-}                  # empty: next free id
NAME=${NAME:-mcp}
STORAGE=${STORAGE:-local-lvm}   # where the container's disk goes
DISK_GB=${DISK_GB:-8}
MEMORY_MB=${MEMORY_MB:-1536}
CPU_LIMIT=${CPU_LIMIT:-1}       # most CPU threads it can ever use
CPU_WEIGHT=${CPU_WEIGHT:-10}    # share when the host is busy; other guests have 100
BRIDGE=${BRIDGE:-vmbr0}
TAG=mcp-self-hosted
LOG=/tmp/$TAG-create.log

ok()   { printf 'ok    %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; exit 1; }
# Commands get </dev/null so they cannot swallow this script from stdin.
run() {
  what=$1; shift
  if "$@" >"$LOG" 2>&1 </dev/null; then ok "$what"; else
    tail -n 15 "$LOG" | sed 's/^/      /'; fail "$what"
  fi
}
inside() { pct exec "$CTID" -- sh -c "$1"; }

# Runs inside the new container. From https://docs.docker.com/engine/install/debian/
INSTALL_DOCKER='
set -e
export DEBIAN_FRONTEND=noninteractive LC_ALL=C
apt-get update -qq
apt-get install -y -qq ca-certificates curl git
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
printf "Types: deb\nURIs: https://download.docker.com/linux/debian\nSuites: %s\nComponents: stable\nArchitectures: %s\nSigned-By: /etc/apt/keyrings/docker.asc\n" \
  "$VERSION_CODENAME" "$(dpkg --print-architecture)" >/etc/apt/sources.list.d/docker.sources
apt-get update -qq
apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
apt-get clean
'
wait_online() {
  n=0
  until inside 'getent hosts download.docker.com' >/dev/null 2>&1 </dev/null; do
    n=$((n + 1)); [ $n -lt 45 ] || { echo "no network or DNS after 45 seconds"; return 1; }
    sleep 1
  done
}
find_template() {
  arch=$(dpkg --print-architecture)
  for st in $(pvesm status -content vztmpl </dev/null | awk 'NR > 1 && $3 == "active" {print $1}'); do
    pveam list "$st" </dev/null | awk -v a="_$arch." '/debian-13-standard/ && index($1, a) {print $1}'
  done | sort -V | tail -n 1
}

main() {
  command -v pct >/dev/null || fail "this is not a Proxmox host"
  [ -n "$CTID" ] || CTID=$(pvesh get /cluster/nextid </dev/null)

  if pct status "$CTID" >/dev/null 2>&1 </dev/null; then
    pct config "$CTID" </dev/null | grep -q "^tags:.*$TAG" || fail "id $CTID is already used by another container"
    ok "container $CTID exists, continuing"
  elif qm status "$CTID" >/dev/null 2>&1 </dev/null; then
    fail "id $CTID is already used by a VM"
  else
    free_gb=$(pvesm status -storage "$STORAGE" </dev/null | awk 'NR == 2 {print int($6 / 1048576)}')
    [ "${free_gb:-0}" -ge $((DISK_GB + 20)) ] || fail "$STORAGE has ${free_gb:-0} GB free; want at least $((DISK_GB + 20))"
    # Thin pools can promise more space than they have. A full one breaks every guest on it.
    used=$(pvesm status -storage "$STORAGE" </dev/null | awk 'NR == 2 {print int($7)}')
    [ "${used:-100}" -lt 80 ] || fail "$STORAGE is ${used:-?}% full; free some space first, or set STORAGE to another one"
    ok "$STORAGE is $used% full, $free_gb GB free"
    free_mb=$(awk '/^MemAvailable/ {print int($2 / 1024)}' /proc/meminfo)
    [ "$free_mb" -ge $((MEMORY_MB + 2048)) ] || fail "host has only $free_mb MB of memory available"

    template=$(find_template)
    if [ -z "$template" ]; then
      run "template list updated" pveam update
      latest=$(pveam available -section system </dev/null | awk -v a="_$(dpkg --print-architecture)." '/debian-13-standard/ && index($2, a) {print $2}' | tail -n 1)
      [ -n "$latest" ] || fail "no Debian 13 template found"
      run "template downloaded" pveam download local "$latest"
      template=local:vztmpl/$latest
    fi

    run "container $CTID created" pct create "$CTID" "$template" \
      --hostname "$NAME" --tags "$TAG" --unprivileged 1 --features nesting=1,keyctl=1 \
      --cores 2 --cpulimit "$CPU_LIMIT" --cpuunits "$CPU_WEIGHT" \
      --memory "$MEMORY_MB" --swap 0 --rootfs "$STORAGE:$DISK_GB" \
      --net0 "name=eth0,bridge=$BRIDGE,ip=dhcp" --onboot 1
  fi

  case $(pct status "$CTID" </dev/null) in
    *running*) ;;
    *) run "container started" pct start "$CTID" ;;
  esac
  run "network is up" wait_online
  if inside 'command -v docker' >/dev/null 2>&1 </dev/null; then ok "Docker is already installed"; else
    run "Docker installed inside the container" inside "$INSTALL_DOCKER"
  fi
  run "Docker can run containers" inside 'docker run --rm hello-world && docker image rm hello-world'

  echo
  echo "Container: $CTID ($NAME)"
  echo "Address:   $(inside "ip -4 -o addr show eth0" </dev/null | awk '{sub("/.*", "", $4); print $4; exit}')"
  echo "MAC:       $(pct config "$CTID" </dev/null | sed -n 's/.*hwaddr=\([^,]*\).*/\1/p')  (reserve the address for this in your router)"
  echo "Limits:    $(pct config "$CTID" </dev/null | grep -E '^(cpulimit|cpuunits|memory|swap):' | tr '\n' ' ')"
}

main "$@"
