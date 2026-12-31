// Runs one Cloudflare Worker from /src with Miniflare. No Cloudflare account.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const PORT = 8787;
const HEALTH_PATH = process.env.HEALTH_PATH || "/.well-known/mcp-plugin.json";
const SECRETS_FILE = "/run/secrets/core.env";

const config = JSON.parse(readFileSync("/src/wrangler.jsonc", "utf8"));
const vars = { ...config.vars, ...JSON.parse(process.env.WORKER_VARS || "{}") };

// Workers report 1970 as their boot time when run locally, which would hide code
// changes from the router. Give them the date of the commit they came from.
const deployedAt = readFileSync("/src/.deployed_at", "utf8").trim();
for (const key of Object.keys(vars)) if (key.endsWith("_DEPLOYED_AT")) vars[key] = deployedAt;

if (existsSync(SECRETS_FILE)) {
  for (const line of readFileSync(SECRETS_FILE, "utf8").split("\n")) {
    const eq = line.indexOf("=");
    if (eq > 0) vars[line.slice(0, eq)] = line.slice(eq + 1).trim();
  }
}

const main = join("/src", config.main);
const root = dirname(main);
const files = readdirSync(root).filter((f) => f.endsWith(".js"));
const modules = [basename(main), ...files.filter((f) => f !== basename(main))].map((f) => ({
  type: "ESModule", path: join(root, f), contents: readFileSync(join(root, f), "utf8"),
}));

const databases = config.d1_databases || [];
const mf = new Miniflare(convertV4MiniflareOptions({
  name: config.name,
  host: "0.0.0.0",
  port: PORT,
  telemetry: { enabled: false },
  modulesRoot: root,
  modules,
  compatibilityDate: config.compatibility_date,
  compatibilityFlags: config.compatibility_flags || [],
  bindings: vars,
  ...(databases.length && {
    d1Databases: Object.fromEntries(databases.map((d) => [d.binding, d.database_id])),
    resourcePersistencePath: "/data/v3", // same folder `wrangler d1 --persist-to /data` uses
  }),
}));
await mf.ready;
console.log(`${config.name} ready, code from ${deployedAt}`);

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, async () => { await mf.dispose(); process.exit(0); });
}

// workerd is a child process. If it is killed or stuck, exit so Docker restarts us.
let misses = 0;
setInterval(async () => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${HEALTH_PATH}`, { signal: AbortSignal.timeout(10000) });
    await r.arrayBuffer();
    misses = r.ok ? 0 : misses + 1;
  } catch { misses++; }
  if (misses >= 3) { console.error("worker stopped answering, restarting"); process.exit(1); }
}, 20000);
