#!/bin/sh
# Applies the router's D1 migrations to the local SQLite file in /data.
# Safe to repeat: wrangler skips migrations it has already applied.
set -eu
mkdir -p /tmp/work && cd /tmp/work
cp -R /src/wrangler.jsonc /src/migrations .
exec /app/node_modules/.bin/wrangler d1 migrations apply REGISTRY_DB --local --persist-to /data
