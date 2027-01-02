import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { binanceDashboardClient } from "../src/binance-dashboard-client.mjs";

const settle = () => new Promise((done) => setImmediate(done));

function browser(snapshot, { fail = false, confirm = () => true } = {}) {
  const nodes = new Map();
  const element = (id) => {
    if (!nodes.has(id)) {
      nodes.set(id, {
        textContent: "", hidden: false, disabled: false, href: "", className: "",
        dataset: {}, attributes: {}, events: {}, children: [],
        classList: { toggle() {} },
        addEventListener(event, fn) { this.events[event] = fn; },
        setAttribute(key, value) { this.attributes[key] = value; },
        replaceChildren() { this.children = []; this.textContent = ""; },
        append(...items) { this.children.push(...items); this.textContent = items.map((item) => item.textContent || "").join(" "); }
      });
    }
    return nodes.get(id);
  };
  const calls = [];
  runInNewContext(`(${binanceDashboardClient.toString()})();`, {
    document: {
      hidden: false,
      getElementById: element,
      createElement: (tag) => {
        const node = { tag, className: "", textContent: "", children: [], append(...items) { node.children.push(...items); node.textContent = [node.textContent, ...items.map((item) => item.textContent || "")].filter(Boolean).join(" "); }, addEventListener() {} };
        return node;
      },
      createTextNode: (text) => ({ textContent: text })
    },
    location: { assign() {} },
    window: { confirm, alert() {} },
    Date, Intl, AbortSignal, setInterval() {}, clearInterval() {},
    async fetch(url, options = {}) {
      calls.push({ url, options });
      if (fail) return { status: 500, ok: false, json: async () => ({}) };
      if (url === "/api/dashboard-safety") return { status: 200, ok: true, json: async () => ({ entry: { status: "conditional", label: "新增买入仍需交易风控", reason: "授权允许" } }) };
      return { status: 200, ok: true, json: async () => structuredClone(snapshot) };
    }
  });
  return { element, calls };
}

test("fused client shows the live holding and never treats a failed read as empty", async () => {
  const at = new Date().toISOString();
  const ui = browser({
    mode: "live",
    health: { status: "RUNNING", updatedAt: at, walletSession: { status: "CONNECTED" } },
    autoApproval: { enabled: true },
    walletBalance: { totalUsd: 400, checkedAt: at, availableUsdt: 200, availableUsdtCheckedAt: at },
    strategy: { activeStrategyId: "weekly-etf-dual-momentum-defense" },
    weeklyEtfDecision: { decision: { target: "QQQ" } },
    risk: { realizedPnlUsdt: 1.2, dailyLossRemainingUsdt: 20, maxTradeUsdt: 100, disasterStopLossPct: 8 },
    positions: [{ symbol: "QQQ", quantity: 0.16, costBasisUsdt: 107.28, executableMarketPriceUsdt: 680, unrealizedPnlUsdt: 1.1, returnPct: 1.02, strategyId: "weekly-etf-dual-momentum-defense" }],
    recentActions: [{ event: "buy_submission", status: "succeeded", timestamp: at, details: { symbol: "QQQ" } }]
  });
  assert.equal(ui.element("headline").textContent, "");
  await settle(); await settle();
  assert.match(ui.element("headline").textContent, /当前持有 QQQ/);
  assert.equal(ui.element("metricPosition").textContent, "QQQ");
  assert.equal(ui.element("metricTotal").textContent, "$400.00");
  assert.equal(ui.element("metricCash").textContent, "200.00 USDT");
  assert.match(ui.element("position").textContent, /买入成本 107\.28 USDT 可卖价 680\.00 USDT/);
  assert.equal(ui.element("metricPnl").textContent, "+1.20 USDT");
  assert.equal(ui.element("metricEstimate").textContent, "+1.10 USDT");
  assert.match(ui.element("metricEstimate").className, /bn-result/);
  assert.doesNotMatch(ui.element("metricTotal").className, /bn-result/);
  assert.deepEqual(["statusHealthValue", "statusModeValue", "statusWalletValue"].map((id) => ui.element(id).textContent), ["运行中", "实盘", "已连接"]);
  assert.equal(ui.element("statusEntryValue").textContent, "");
  assert.equal(ui.element("strategyTarget").textContent, "QQQ");
  assert.equal(ui.element("autoApprovalToggle").textContent, "自动审批：开");
  assert.ok(ui.calls.every((call) => !call.options.method || call.options.method === "GET"));
});

test("only verified empty positions promote total assets, and refresh clears the old estimate", async () => {
  const at = new Date().toISOString();
  const data = {
    health: { status: "RUNNING", updatedAt: at },
    walletBalance: { totalUsd: 1234.56, checkedAt: at },
    positions: [{ symbol: "QQQ", unrealizedPnlUsdt: -2.31 }, { symbol: "SPY", unrealizedPnlUsdt: 4 }],
    risk: { realizedPnlUsdt: -0.6 }
  };
  const ui = browser(data);
  await settle();
  assert.match(ui.element("estimateLabel").textContent, /QQQ/);
  assert.equal(ui.element("metricEstimate").textContent, "-2.31 USDT");
  assert.equal(ui.element("metricPnl").textContent, "-0.60 USDT");
  assert.match(ui.element("position").children[1].textContent, /\+4\.00 USDT/);
  data.positions = [{ symbol: "QQQ", unrealizedPnlUsdt: null }];
  await ui.element("refreshButton").events.click();
  assert.match(ui.element("metricEstimate").textContent, /等待.*报价/);
  assert.doesNotMatch(ui.element("metricTotal").className, /bn-result/);
  data.positions = [];
  await ui.element("refreshButton").events.click();
  assert.equal(ui.element("estimateMetric").hidden, true);
  assert.equal(ui.element("metricTotal").textContent, "$1,234.56");
  assert.match(ui.element("metricTotal").className, /bn-result/);
  delete data.positions;
  await ui.element("refreshButton").events.click();
  assert.equal(ui.element("metricPosition").textContent, "未核实");
  assert.doesNotMatch(ui.element("metricTotal").className, /bn-result/);
});

test("recent actions group only adjacent matching skipped exits before limiting the list", async () => {
  const skip = { event: "exit_decision", status: "skipped", details: { symbol: "QQQ", reason: "dynamic_exit_not_triggered" } };
  const buy = { event: "buy_submission", status: "succeeded" };
  const ui = browser({ recentActions: [
    ...Array.from({ length: 8 }, (_, index) => ({ ...skip, timestamp: new Date(Date.UTC(2026, 11, 30, 1, 8 - index)).toISOString() })),
    buy, buy, skip, { ...skip, details: { ...skip.details, symbol: "SPY" } },
    { ...skip, details: { symbol: "SPY", reason: "no_loss_floor" } }, buy
  ] });
  await settle();
  const rows = ui.element("recentActions").children;
  assert.equal(rows.length, 6);
  assert.match(rows[0].textContent, /09:08:00.*退出判断.*QQQ.*跳过.*8 次/);
  assert.match(rows[1].textContent, /买入提交/);
  assert.match(rows[2].textContent, /买入提交/);
  assert.match(rows[3].textContent, /QQQ.*跳过$/);
  assert.match(rows[4].textContent, /SPY.*跳过$/);
  assert.match(rows[5].textContent, /SPY.*跳过$/);
});

test("refresh only reads and the stop control still requires confirmation", async () => {
  let confirmed = false;
  const ui = browser({}, { confirm: () => confirmed });
  await settle();
  await ui.element("refreshButton").events.click();
  await ui.element("stopButton").events.click();
  assert.ok(ui.calls.every(({ options }) => !options.method || options.method === "GET"));
  confirmed = true;
  await ui.element("stopButton").events.click();
  const posts = ui.calls.filter(({ options }) => options.method === "POST");
  assert.deepEqual(posts.map(({ url }) => url), ["/api/emergency-stop"]);
});

test("stale heartbeat and failed refresh cannot claim an empty wallet", async () => {
  const ui = browser({
    mode: "live",
    health: { status: "RUNNING", updatedAt: "2026-01-01T00:00:00Z", walletSession: { status: "CONNECTED" } },
    walletBalance: { totalUsd: 400, checkedAt: "2026-01-01T00:00:00Z", availableUsdt: 200, availableUsdtCheckedAt: "2026-01-01T00:00:00Z" },
    positions: [],
    strategy: { activeStrategyId: "weekly-etf-dual-momentum-defense" },
    risk: {}
  });
  await settle(); await settle();
  assert.match(ui.element("headline").textContent, /未核实/);
  assert.equal(ui.element("metricPosition").textContent, "未核实");
  assert.doesNotMatch(ui.element("metricTotal").textContent, /400/);
  const failed = browser({}, { fail: true });
  assert.doesNotMatch(failed.element("headline").textContent, /读取失败/);
  await settle(); await settle();
  assert.match(failed.element("headline").textContent, /读取失败/);
  assert.equal(failed.element("metricPosition").textContent, "未核实");
});
