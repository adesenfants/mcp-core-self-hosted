# Shared by the router and every plugin. Worker code is mounted at /src, not copied.
# Debian, not Alpine: Cloudflare's workerd needs glibc.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
RUN apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --silent && npm cache clean --force >/dev/null 2>&1
COPY run.mjs registry.mjs migrate.sh ./
USER node
CMD ["node", "run.mjs"]
