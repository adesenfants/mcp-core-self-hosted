// Talks to the router from inside its own container, so the admin token never
// appears on a command line or leaves the server.
// usage: registry.mjs add URL | remove URL | list | locked
import { readFileSync } from "node:fs";

const base = "http://127.0.0.1:8787";
const [action, url] = process.argv.slice(2);
const token = readFileSync("/run/secrets/core.env", "utf8").match(/^PLUGIN_REGISTER_TOKEN=(.+)$/m)[1].trim();
const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

async function call(method, path, body) {
  const r = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) { console.error(j.error || `HTTP ${r.status}`); process.exit(1); }
  return j;
}
const plugins = async () => (await call("GET", "/.well-known/mcp-catalog.json")).plugins;

if (action === "add") {
  const r = await call("POST", "/registry/discover", { url });
  console.log(`${r.plugin_id} ${r.version}`);
} else if (action === "remove") {
  for (const p of (await plugins()).filter((p) => p.base_url === url)) {
    await call("DELETE", `/registry/plugins/${encodeURIComponent(p.plugin_id)}`);
  }
} else if (action === "list") {
  for (const p of await plugins()) console.log(`${p.plugin_id} ${p.version} ${p.tools.length} tools`);
} else if (action === "locked") {
  // Guards against running an mcp-core that ignores MCP_ACCESS_TOKEN.
  const r = await fetch(`${base}/mcp`, { method: "POST", body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
  if (r.status !== 401) { console.error(`/mcp answered ${r.status} without a token`); process.exit(1); }
} else {
  console.error("usage: registry.mjs add URL | remove URL | list | locked");
  process.exit(2);
}
