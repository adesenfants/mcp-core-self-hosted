#!/bin/sh
# Read-only survey of a Proxmox host, LXC, VM or plain Linux box.
# Changes nothing. Prints no secrets.
# Run from your PC:  ssh root@HOST sh -s < scripts/00-check.sh

# Everything lives in main() so the shell reads the whole script before running
# it. Commands get </dev/null so they cannot swallow the script from stdin.

have() { command -v "$1" >/dev/null 2>&1; }
section() { printf '\n== %s\n' "$1"; }

# Runs inside each guest. Single quotes: expanded there, not here.
PROBE='
. /etc/os-release 2>/dev/null
echo "os: ${PRETTY_NAME:-unknown}"
echo "ip: $(hostname -I 2>/dev/null || echo unknown)"
awk "/^MemTotal|^MemAvailable/ {printf \"%s %d MB\n\", \$1, \$2/1024}" /proc/meminfo
df -hP / | awk "NR==2 {print \"disk /: \" \$4 \" free of \" \$2}"
if command -v docker >/dev/null 2>&1; then
  echo "docker: $(docker version --format "{{.Server.Version}}" 2>/dev/null || echo "installed, not running")"
  echo "compose: $(docker compose version --short 2>/dev/null || echo none)"
  echo "containers: $(docker ps -q 2>/dev/null | wc -l | tr -d " ") running"
else
  echo "docker: none"
fi
'

indent() { sed 's/^/    /'; }

main() {
  section "This machine"
  if have pveversion; then
    echo "type: PROXMOX HOST ($(pveversion </dev/null 2>/dev/null))"
  else
    echo "type: $(systemd-detect-virt 2>/dev/null </dev/null || echo unknown) (none = bare metal)"
  fi
  echo "name: $(hostname)   arch: $(uname -m)   cpus: $(nproc 2>/dev/null)"
  if grep -qw sse4_2 /proc/cpuinfo 2>/dev/null; then echo "cpu sse4.2: yes"; else echo "cpu sse4.2: not found"; fi
  sh -c "$PROBE" </dev/null 2>/dev/null
  echo "listening TCP ports: $(ss -Hltn 2>/dev/null </dev/null | awk '{n=split($4,a,":"); print a[n]}' | sort -nu | tr '\n' ' ')"

  if ! have pveversion; then
    section "Done (nothing was changed)"
    return 0
  fi

  section "Storage"
  pvesm status </dev/null 2>/dev/null | awk '
    NR==1 {printf "%-16s %-10s %-9s %s\n", "name", "type", "status", "free GB"; next}
    {printf "%-16s %-10s %-9s %d\n", $1, $2, $3, $6/1048576}'

  section "Network"
  ip -4 route show default </dev/null 2>/dev/null
  ip -4 -o addr show scope global </dev/null 2>/dev/null | awk '{print $2, $4}'

  section "LXC containers"
  ids=$(pct list </dev/null 2>/dev/null | awk 'NR>1 {print $1}')
  [ -n "$ids" ] || echo "none"
  for id in $ids; do
    state=$(pct status "$id" </dev/null 2>/dev/null | awk '{print $2}')
    printf '\n[LXC %s] %s\n' "$id" "$state"
    pct config "$id" </dev/null 2>/dev/null |
      grep -E '^(hostname|cores|memory|rootfs|features|unprivileged|onboot):' | indent
    if [ "$state" = running ]; then
      timeout 30 pct exec "$id" -- sh -c "$PROBE" </dev/null 2>/dev/null | indent
    fi
  done

  section "VMs"
  ids=$(qm list </dev/null 2>/dev/null | awk 'NR>1 {print $1}')
  [ -n "$ids" ] || echo "none"
  for id in $ids; do
    state=$(qm status "$id" </dev/null 2>/dev/null | awk '{print $2}')
    printf '\n[VM %s] %s\n' "$id" "$state"
    qm config "$id" </dev/null 2>/dev/null |
      grep -E '^(name|cores|memory|cpu|ostype|onboot):' | indent
    [ "$state" = running ] || continue
    if timeout 10 qm agent "$id" ping </dev/null >/dev/null 2>&1; then
      # Reply is JSON with \n escapes: pull out out-data and unescape newlines.
      timeout 40 qm guest exec "$id" --timeout 30 -- sh -c "$PROBE" </dev/null 2>/dev/null |
        sed -n 's/^ *"out-data" *: *"\(.*\)",\{0,1\}$/\1/p' |
        awk '{gsub(/\\n/, "\n"); print}' | sed '/^$/d' | indent
    else
      echo "    guest agent not answering: cannot look inside from here"
    fi
  done

  section "For a new container, if we need one"
  echo "next free id: $(pvesh get /cluster/nextid </dev/null 2>/dev/null)"
  echo "debian templates already downloaded:"
  for st in $(pvesm status -content vztmpl </dev/null 2>/dev/null | awk 'NR>1 {print $1}'); do
    pveam list "$st" </dev/null 2>/dev/null | awk '/debian/ {print "    " $1}'
  done

  section "Done (nothing was changed)"
}

main "$@"
