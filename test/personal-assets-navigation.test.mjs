import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createContext, runInContext } from "node:vm";
import test from "node:test";
import * as core from "../src/personal-assets-core.mjs";
const source = await readFile(new URL("../src/personal-assets-client.mjs", import.meta.url), "utf8");

async function mount(search) {
  const nodes = new Map(), handlers = {}, windowHandlers = {}, requests = [], addresses = [];
  const location = { href: `http://localhost/assets${search}`, origin: "http://localhost", pathname: "/assets", search, hash: "" };
  const move = value => { const next = new URL(value, location.origin); Object.assign(location, { href: next.href, search: next.search, hash: next.hash }); addresses.push(value); };
  const element = id => { if (!nodes.has(id)) nodes.set(id, { dataset: {}, hidden: false, innerHTML: "", addEventListener() {}, setAttribute() {}, removeAttribute() {}, scrollIntoView() {}, showModal() {}, close() {} }); return nodes.get(id); };
  const state = { revision: 0, schemaVersion: 1, portfolio: core.emptyPortfolio(), snapshots: [] };
  const context = createContext({ core, URL, URLSearchParams, location, history: { pushState: (_, __, value) => move(value), replaceState: (_, __, value) => move(value) },
    window: { localStorage: { getItem() {}, setItem() {} }, addEventListener: (event, fn) => { windowHandlers[event] = fn; } },
    document: { getElementById: element, querySelectorAll: () => [], addEventListener: (event, fn) => { handlers[event] = fn; } },
    setInterval() {}, setTimeout() {}, clearTimeout() {}, crypto: { randomUUID: () => "fixture-id" },
    fetch: async (url, options = {}) => { requests.push({ url, options }); return { ok: true, json: async () => state }; } });
  runInContext(source.replace(/^import \{([^}]+)\} from[^\n]+\n/, "const {$1} = core;\n"), context);
  for (let i = 0; i < 5; i++) await new Promise(done => setImmediate(done));
  return { context, nodes, requests, addresses, location, windowHandlers, run: code => runInContext(code, context),
    click: page => handlers.click({ target: { closest: () => ({ dataset: { page } }) } }) };
}

test("assets open the requested view without mutation and preserve browser history, privacy and settings", async () => {
  const ui = await mount("?view=history");
  assert.equal(ui.run("page"), "history"); assert.match(ui.nodes.get("asset-content").innerHTML, /资产时间线/);
  await ui.click("pnl"); assert.equal(ui.location.search, "?view=pnl"); assert.match(ui.nodes.get("asset-content").innerHTML, /持仓浮动盈亏/);
  ui.location.search = "?view=history"; ui.windowHandlers.popstate(); assert.equal(ui.run("page"), "history");
  ui.location.search = "?view=analysis"; ui.windowHandlers.popstate(); assert.match(ui.nodes.get("asset-content").innerHTML, /底层风险与托管分层/);
  const reloaded = await mount(ui.location.search); assert.equal(reloaded.run("page"), "analysis");
  assert.ok([...ui.requests, ...reloaded.requests].every(row => !row.options.method));
  ui.run("hidden=true; page='overview'; render()"); assert.match(ui.nodes.get("asset-content").innerHTML, /隐私模式已隐藏账户/);
  const parameters = await mount("?view=pnl&settings=ignored");
  await parameters.click("history"); assert.ok(parameters.location.search.includes("settings=ignored"));
});
