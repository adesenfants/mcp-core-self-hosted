# mcp-core-self-hosted

Run [mcp-core](https://github.com/mdesenfants/mcp-core) and its plugins at home with Docker. No Cloudflare account. Claude Code on every PC uses them through one address.

- The router is the only thing on your network. Plugins sit on an internal Docker network with no internet access.
- `/mcp` needs a token. Admin actions and `/marketplace` need a different one.
- Every service has a CPU and memory limit, and every repo is pinned to a commit.
- Only plugins that store nothing are supported so far. Those that need a database or Cloudflare's AI services are refused.

It applies two small [patches](patches) to mcp-core, both offered to the project:

- `ALLOW_PRIVATE_PLUGINS` lets the router use plugins on a private network ([pull request 2](https://github.com/mdesenfants/mcp-core/pull/2)).
- `MCP_ACCESS_TOKEN` puts a token on `/mcp` ([pull request 3](https://github.com/mdesenfants/mcp-core/pull/3)).

mcp-core and its plugins are by [mdesenfants](https://github.com/mdesenfants). This project only runs them. It was written with help from Claude Code.

## Install

You need a Linux machine with Docker, Compose v2, git and curl. Allow about 150 MB of memory per service: 1.5 GB is plenty for the first three, 3 GB for the router and all 13 plugins in `pins.txt`.

```sh
git clone https://github.com/adesenfants/mcp-core-self-hosted && cd mcp-core-self-hosted
sh scripts/install.sh        # router, maker and qr
```

**Proxmox:** this creates a small capped container with Docker in it, then copies this folder there and installs it. Nothing is installed on the Proxmox host. The settings are at the top of the first script. For all 13 plugins, raise the limit with `pct set 116 --memory 3072`.

```sh
ssh root@HOST env CTID=116 sh -s < scripts/proxmox-create.sh
git archive HEAD | ssh root@HOST "pct exec 116 -- sh -c 'mkdir -p /opt/mcp && tar -xf - -C /opt/mcp && sh /opt/mcp/scripts/install.sh'"
```

Reserve the machine's address in your router, so it does not change.

## Connect a PC

```sh
sh scripts/connect.sh http://SERVER:8787
```

It asks for `MCP_ACCESS_TOKEN`, tests it and adds the server to Claude Code. Traffic is plain HTTP, so use this on a network you trust and do not forward the port.

## Everyday use

Run these in the install folder (`/opt/mcp` on Proxmox, after `pct enter 116`).

| Task | Command |
| :--- | :--- |
| Status | `docker compose ps` |
| Stop / start | `docker compose stop` / `docker compose start` |
| Logs | `docker compose logs --tail 50 core` (or a plugin name) |
| Memory and CPU | `docker stats --no-stream` |
| Add or remove a plugin | `sh scripts/plugin.sh add calc` / `remove calc` / `list` |
| See updates | `sh scripts/update.sh` |
| Apply updates | `sh scripts/update.sh --apply` (backs up first, undoes a failed one) |
| Back up | `sh scripts/backup.sh` |
| Restore | `sh scripts/backup.sh restore state/backups/FILE.tar.gz` |
| Check everything | `node tests/verify.mjs http://SERVER:8787 SECRETS_FILE`, after `npm ci` in `tests/` |
| Check every tool | `node tests/tools.mjs http://SERVER:8787 SECRETS_FILE`, with all 13 plugins installed |

Everything starts again by itself after a reboot.

## Where things are

- `state/secrets/core.env`: both tokens, readable only by the service and root. To change them, move the file away and run `install.sh`; it makes new ones. Then reconnect each PC.
- `state/data/core`: the database, listing registered plugins and marketplace feeds.
- `state/backups`: backups, without tokens. Nothing deletes old ones.
- `state/installed.txt`: the commit each service runs. `pins.txt` holds the tested commits.
- `.env`: port, address and where to download from.

## Known problems

- STL files that the 3d plugin makes by cutting or joining shapes have [mismatched edges](https://github.com/mdesenfants/mcp-plugin-3d/issues/2), and [round holes come out slightly small](https://github.com/mdesenfants/mcp-plugin-3d/issues/3). Check a part before you print or make it.
- A plugin that is down [still shows as healthy](https://github.com/mdesenfants/mcp-core/issues/5) in `/marketplace`. `docker compose ps` shows the truth.
- The Deploy buttons in `/marketplace` install to Cloudflare. Use `scripts/plugin.sh` instead.
- Claude Code may answer by itself instead of using the tools. A line in your `~/.claude/CLAUDE.md` such as "Prefer the mcp-core tools for exact maths, cut lists and QR codes" helps.

## Uninstall

`docker compose down`, then delete the folder. On Proxmox, delete the container instead: `pct stop 116`, then `pct destroy 116`. Either way the database, backups and tokens go too. On each PC: `claude mcp remove --scope user mcp-core`.

## Development

`sh tests/e2e.sh` installs a scratch copy on this machine under its own name and port, tests all of the above, and removes it. Lint with `pre-commit run --all-files`.
