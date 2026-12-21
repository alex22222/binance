import assert from "node:assert/strict";
import test from "node:test";
import { Script, runInNewContext } from "node:vm";
import { buildDashboardSafety, readDashboardSafety, safetyStatusHtml, safetyStatusClient, safetyRenewal } from "../src/dashboard-safety.mjs";
import { publicStatus } from "../ops/auth-renewal/public-status.mjs";
import { personalAssetsHtml } from "../src/personal-assets-html.mjs";
import { agenticWalletHtml } from "../src/agentic-wallet-html.mjs";
import { liveDashboardHtml } from "../src/live-dashboard-html.mjs";
import { marketOverviewHtml } from "../src/market-overview-html.mjs";
import { operationsHtml } from "../src/personal-assets-html.mjs";

const now = new Date("2026-12-04T02:00:00Z");
const at = "2026-12-04T01:59:30Z";
const fixture = () => ({ now, config: { mode: "live", pollSeconds: 60 }, service: "active",
  state: { updatedAt: at, walletSession: { status: "CONNECTED", checkedAt: at }, positions: [], pendingOrder: null },
  control: { strategyId: "weekly-etf-dual-momentum-defense", entriesPaused: false, updatedAt: at },
  approval: { enabled: true, updatedAt: at }, emergency: { active: false },
  renewal: { schemaVersion: 1, strategyId: "weekly-etf-dual-momentum-defense", checkedAt: at, generation: 0,
    authorizationAllowed: true, entryControlsOpen: true, autoRenewalState: "ACTIVE", reason: "VALID",
    leaseExpiresAt: "2026-12-05T02:00:00Z", hardDeadline: "2026-12-20T02:00:00Z" } });

test("running and automatic approval never conceal an authorization block", () => {
  const input = fixture(); input.renewal.authorizationAllowed = false;
  const status = buildDashboardSafety(input);
  assert.equal(status.entry.status, "blocked");
  assert.match(safetyStatusHtml(status), /新增买入已阻断/);
  assert.match(status.process.label, /运行/);
  assert.equal(status.approval.label, "开");
  assert.ok(Object.values(status).filter(v => v?.source).every(v => v.readAt === now.toISOString()));
});

test("paused entries, emergency stop, stale sources and disconnected wallets remain separate facts", () => {
  const paused = fixture(); paused.control.entriesPaused = true; paused.state.positions = [{ symbol: "SPY" }];
  const a = buildDashboardSafety(paused);
  assert.match(a.entry.reason, /暂停/);
  assert.match(a.exit.label, /1 个持仓/);
  assert.doesNotMatch(a.exit.label, /已停止/);
  const stopped = buildDashboardSafety({ ...paused, emergency: { active: true } });
  assert.match(stopped.exit.label, /已停止/);
  assert.match(stopped.recovery.label, /已停止/);
  assert.match(safetyStatusHtml(stopped), /不撤回已提交的订单.*不自动平仓/);
  const offline = buildDashboardSafety({ ...paused, service: "inactive" });
  assert.equal(offline.exit.status, "blocked");
  assert.equal(offline.recovery.status, "blocked");
  assert.match(offline.exit.reason, /进程停止/);
  const stale = fixture(); stale.state.updatedAt = "2026-12-01T00:00:00Z"; stale.renewal.checkedAt = stale.state.updatedAt;
  assert.equal(buildDashboardSafety(stale).entry.status, "unknown");
  assert.match(buildDashboardSafety(stale).process.label, /未核实/);
  const disconnected = fixture(); disconnected.state.walletSession.status = "EXPIRED";
  assert.equal(buildDashboardSafety(disconnected).entry.status, "blocked");
  const pending = fixture(); pending.state.pendingOrder = { status: "SUBMITTED_UNVERIFIED" };
  assert.match(buildDashboardSafety(pending).recovery.label, /在途.*核对/);
});

test("malformed, future, wrong-strategy and missing evidence cannot grant entry", () => {
  for (const patch of [{ state: null }, { control: null }, { service: null }, { renewal: null },
    { renewal: { ...fixture().renewal, strategyId: "other" } },
    { renewal: { ...fixture().renewal, checkedAt: "2026-12-04T03:00:00Z" } }]) {
    assert.equal(buildDashboardSafety({ ...fixture(), ...patch }).entry.status, "unknown");
  }
  const allowed = buildDashboardSafety(fixture());
  assert.equal(allowed.entry.status, "conditional");
  assert.match(allowed.entry.label, /仍需交易风控/);
  assert.doesNotMatch(allowed.entry.label, /可成交|可买入/);
});

test("readonly reader consumes existing files and never needs wallet or trading APIs", async () => {
  const input = fixture(), paths = [];
  const files = { "/bot/config.json": { ...input.config, stateFile: "state/bot-state.json", emergencyStopFile: "state/emergency.json" },
    "/bot/state/bot-state.json": input.state, "/bot/state/strategy-control.json": input.control,
    "/bot/state/approval-control.json": input.approval, "/renewal.json": input.renewal };
  const result = await readDashboardSafety({ stateDir: "/bot/state", now, renewalPath: "/renewal.json",
    readText: async path => { paths.push(path); if (!(path in files)) throw Object.assign(Error("missing"), { code: "ENOENT" }); return JSON.stringify(files[path]); },
    readService: async () => "active" });
  assert.equal(result.entry.status, "conditional");
  assert.ok(paths.every(path => !/\.baw|credentials|private-state/.test(path)));
  const failed = await readDashboardSafety({ stateDir: "/missing", now, readText: async () => { throw Error("unreadable"); }, readService: async () => { throw Error("denied"); } });
  assert.equal(failed.entry.status, "unknown");
});

test("four surfaces use the same safety summary and wallet execution link precedes all assets", () => {
  const input = fixture(); input.renewal.authorizationAllowed = false;
  const safety = buildDashboardSafety(input);
  const pages = [marketOverviewHtml({ safety }), agenticWalletHtml({ safety }), liveDashboardHtml({ safety }),
    operationsHtml({ safety, generatedAt: now.toISOString(), tasks: [], counts: {}, renewal: { verified: false } })];
  for (const html of pages) assert.match(html, /新增买入已阻断/);
  assert.match(pages[1], /<small>币安安全状态<\/small>/);
  const wallet = pages[1];
  assert.match(wallet, /<h1>钱包总览<\/h1>/);
  assert.ok(wallet.indexOf('id="walletExecutionLink"') < wallet.indexOf('id="walletAssets"'));
  assert.match(pages[2], /<h1>币安执行<\/h1>/);
  assert.match(safetyStatusHtml({ ...safety, entry: { ...safety.entry, reason: "<img src=x>" } }), /&lt;img/);
});

test("actual asset inline scripts parse and apply the cookie theme without syntax errors", () => {
  for (const theme of ["light", "dark"]) {
    const html = personalAssetsHtml({ nonce: "test", theme });
    for (const [, attributes, script] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (!attributes.includes('type="module"') && script.trim()) assert.doesNotThrow(() => new Script(script));
    }
    const script = html.match(/<script nonce="test">([\s\S]*?)<\/script>/)[1];
    const document = { documentElement: { dataset: {} } }, saved = new Map();
    runInNewContext(script, { document, localStorage: { setItem: (key, value) => saved.set(key, value) } });
    assert.equal(document.documentElement.dataset.theme, theme);
    assert.equal(saved.get("hq-theme"), theme);
  }
});

test("public authorization evidence projects identically without changing renewal logic", () => {
  const base = fixture().renewal;
  for (const patch of [{}, { autoRenewalState: "EXPIRED" }, { autoRenewalState: "HALTED" }, { autoRenewalState: "ERROR" },
    { reason: "<img src=x>" }, { generation: null }, { strategyId: "other" },
    { checkedAt: "2026-12-04T02:00:01Z" }, { checkedAt: "2026-12-04T01:56:59Z" },
    { checkedAt: "2026-02-30T01:00:00Z" }, { leaseExpiresAt: "2026-12-04T02:00:00Z" }]) {
    const raw = { ...base, ...patch }, expected = publicStatus(raw, { nowMs: now.getTime() }), actual = safetyRenewal(raw, now.getTime());
    assert.equal(actual.verified, expected.reason !== "STATUS_UNVERIFIED", JSON.stringify(patch));
    if (actual.verified) {
      assert.equal(actual.authorizationAllowed, expected.authorizationAllowed);
      assert.equal(actual.entryControlsOpen, expected.entryControlsOpen);
      assert.equal(actual.reason, expected.reason);
    }
  }
});

test("safety refresh failure or malformed responses invalidate current permission and only GET is used", async () => {
  for (const failure of ["http", "malformed"]) {
    const nodes = { strong: { textContent: "授权允许" }, p: { textContent: "" } };
    const root = { dataset: {}, querySelector: query => query === "p" ? nodes.p : nodes.strong };
    const calls = [], listeners = {};
    runInNewContext(`(${safetyStatusClient.toString()})();`, {
      document: { hidden: false, getElementById: () => root, addEventListener: (name, fn) => { listeners[name] = fn; } },
      AbortSignal, setInterval() {},
      fetch: async (url, options) => { calls.push({ url, options }); return { ok: failure !== "http", json: async () => ({}) }; }
    });
    for (let n = 0; n < 3; n++) await new Promise(done => setImmediate(done));
    assert.equal(root.dataset.entry, "unknown");
    assert.match(nodes.strong.textContent, /未核实/);
    assert.ok(calls.every(row => row.url === "/api/dashboard-safety" && !row.options.method));
  }
});
