// Acceptance checks against a running router, seen from a client PC.
// usage: node tests/verify.mjs http://HOST:8787 SECRETS_FILE
// Prints no secrets. Leaves nothing behind on the server.
import { readFileSync } from "node:fs";
import jsQR from "jsqr";
import { Resvg } from "@resvg/resvg-js";

const base = new URL(process.argv[2]).origin;
const secrets = Object.fromEntries(
  readFileSync(process.argv[3], "utf8").split("\n").filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()])
);
const { MCP_ACCESS_TOKEN: access, PLUGIN_REGISTER_TOKEN: admin } = secrets;

let failed = 0;
async function check(name, fn) {
  try { const note = await fn(); console.log(`ok    ${name}${note ? `: ${note}` : ""}`); }
  catch (e) { failed++; console.log(`FAIL  ${name}: ${e.message}`); }
}
function same(actual, expected, what) {
  if (actual !== expected) throw new Error(`${what}: expected ${expected}, got ${actual}`);
}
const http = (path, opts = {}) => fetch(base + path, { signal: AbortSignal.timeout(20000), ...opts });
const post = (path, body, token, headers = {}) => http(path, {
  method: "POST",
  headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
  body: JSON.stringify(body),
});
async function rpc(method, params = {}) {
  const r = await post("/mcp", { jsonrpc: "2.0", id: 1, method, params }, access);
  same(r.status, 200, `${method} status`);
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
const tool = async (name, args) => {
  const result = await rpc("tools/call", { name, arguments: args });
  if (result.isError) throw new Error(result.content[0].text);
  return JSON.parse(result.content[0].text);
};
function decodeQr(svg) {
  const { pixels, width, height } = new Resvg(svg, { background: "#fff" }).render();
  return jsQR(new Uint8ClampedArray(pixels), width, height)?.data;
}
const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
const links = [];

for (const path of ["/mcp", "/edge/mcp"]) {
  await check(`1. ${path} needs the token`, async () => {
    same((await post(path, ping)).status, 401, "no token");
    same((await post(path, ping, "wrong")).status, 401, "wrong token");
    same((await post(path, ping, admin)).status, 401, "admin token");
    same((await post(path, ping, access)).status, 200, "right token");
    return "401 without, 401 wrong, 200 with";
  });
}
await check("2. tools/list has core, maker and qr tools", async () => {
  const names = (await rpc("tools/list")).tools.map((t) => t.name);
  for (const want of ["core_catalog", "core_directory", "maker_cutlist", "qr_generate"]) {
    if (!names.includes(want)) throw new Error(`missing ${want}`);
  }
  return names.join(" ");
});
await check("3. maker cut list", async () => {
  const cut = await tool("maker_cutlist", {
    mode: "1d", stock_length: 96, kerf: 0.125, parts: [{ label: "shelf", length: 30, qty: 4 }],
  });
  same(cut.stocks_needed, 2, "boards needed");
  same(cut.layouts[0].used, 90.25, "inches used on board 1");
  links.push(cut.view_url, cut.svg_url);
  return "4 x 30in from 96in boards = 2 boards, 90.25in used on the first";
});
await check("3. QR code decodes back", async () => {
  const text = `self-host check ${Date.now()} é ✓`;
  const qr = await tool("qr_generate", { data: text });
  links.push(qr.view_url, qr.svg_url);
  same(decodeQr(await (await fetch(qr.svg_url)).text()), text, "decoded text");
  return JSON.stringify(text);
});
await check("4. links open and use the router's address", async () => {
  same(links.length, 4, "links found");
  for (const link of links) {
    same(new URL(link).origin, base, "link address");
    same((await fetch(link)).status, 200, link.slice(0, 60));
  }
  return `${links.length} links on ${base} returned 200`;
});
await check("5. marketplace sign-in shows both plugins", async () => {
  same((await http("/marketplace/api/overview")).status, 401, "signed out");
  same((await post("/marketplace/login", { token: "wrong" })).status, 401, "wrong token");
  const login = await post("/marketplace/login", { token: admin });
  same(login.status, 200, "sign-in");
  const cookie = login.headers.get("set-cookie").split(";")[0];
  same((await http("/marketplace", { headers: { Cookie: cookie } })).status, 200, "page");
  const view = await (await http("/marketplace/api/overview", { headers: { Cookie: cookie } })).json();
  for (const id of ["maker", "qr"]) same(view.plugins.find((p) => p.plugin_id === id)?.installed, true, `${id} installed`);
  return `installed: ${view.installed.map((p) => p.plugin_id).join(" ")}`;
});
await check("marketplace feeds still refuse private addresses", async () => {
  for (const url of ["http://example.com/feed.json", "https://192.168.1.1/feed.json"]) {
    const r = await post("/registry/markets", { url }, admin);
    same(r.status, 400, url);
    if (!/not allowed|Only https/.test((await r.json()).error)) throw new Error(`${url}: refused for another reason`);
  }
});
await check("plugin versions carry real dates", async () => {
  const { plugins } = await (await http("/.well-known/mcp-catalog.json")).json();
  for (const p of plugins) if (p.deployed_at.startsWith("1970")) throw new Error(`${p.plugin_id} reports 1970`);
});

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
