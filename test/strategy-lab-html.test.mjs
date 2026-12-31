import assert from "node:assert/strict";
import test from "node:test";
import { Script, createContext, runInContext } from "node:vm";
import { strategyLabHtml } from "../src/strategy-lab-html.mjs";
import { buildStrategyComparison, DEFAULT_STRATEGY_ID } from "../src/strategy-lab.mjs";
import { catalogFor } from "../src/strategy-research.mjs";

const annotate = (strategies) => strategies.map((strategy) => ({ ...strategy, catalog: catalogFor(strategy.id) }));

class Node {
  children = [];
  attributes = {};
  value = "";
  text = "";
  scrollTop = 0;
  constructor(tag = "div") { this.tagName = tag.toUpperCase(); }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return this.text + this.children.map((child) => child.textContent).join(" "); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren() { this.children = []; this.text = ""; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(type, listener) { if (type === "click") this.click = listener; }
  contains() { return false; }
  querySelectorAll() { return []; }
}

function page() {
  const script = strategyLabHtml().match(/<script>([\s\S]*)<\/script>/)[1];
  const nodes = new Map();
  const get = (id) => { if (!nodes.has(id)) nodes.set(id, new Node()); return nodes.get(id); };
  const fixture = {
    mode: "live", approval: { mode: "AUTO" },
    generatedAt: "2026-09-26T10:00:00Z", activeStrategyId: DEFAULT_STRATEGY_ID, control: { status: "AVAILABLE" },
    strategies: annotate(buildStrategyComparison(DEFAULT_STRATEGY_ID, [])),
    trace: { status: "AVAILABLE" }, validation: { status: "MISSING" }, shadow: { status: "MISSING" }, paper: {}
  };
  const context = createContext({ fixture, location: { hash: "" }, document: { createElement: (tag) => new Node(tag), getElementById: get }, AbortSignal, fetch: async () => ({ ok: true, json: async () => fixture }) });
  new Script(script);
  runInContext(script.slice(0, script.indexOf('    document.getElementById("strategySearch").addEventListener')), context);
  runInContext('data = fixture; selectedId = fixture.activeStrategyId; section = "performance";', context);
  return { fixture, context, get, run: (code) => runInContext(code, context) };
}

test("research shell is read-only, accessible, and uses a single saved-evidence endpoint", () => {
  const html = strategyLabHtml();
  assert.match(html, /<title>策略研究 · HQ Capital/);
  assert.match(html, /id="strategyComparison"/);
  assert.match(html, /aria-label="搜索策略"/);
  assert.match(html, /aria-controls="directoryBody"/);
  assert.match(html, /\/api\/strategy-research/);
  assert.doesNotMatch(html, /method:\s*["']POST|innerHTML|\/api\/snapshot|strategy-switch/);
  page();
});

test("missing live results render unknown instead of zero and keep the true strategy thesis", () => {
  const view = page(); view.run("renderDossier()");
  const text = view.get("dossierContent").textContent;
  assert.match(text, /当前配置策略/);
  assert.match(text, /自动审批/);
  assert.match(text, /未获新增实盘资格/);
  assert.doesNotMatch(text, /仅在人工逐笔审批/);
  assert.match(text, /这个策略没有实盘成交/);
  assert.match(text, /来自完整交易日志/);
  assert.doesNotMatch(text, /0\.00 U/);
  view.fixture.trace.status = "ERROR";
  view.run("renderDossier()");
  assert.match(view.get("dossierContent").textContent, /报告读取失败/);
  assert.doesNotMatch(view.get("dossierContent").textContent, /0 笔/);
});

test("live results come from the full ledger and show the strategy's open position", () => {
  const view = page();
  const sell = (realizedPnlUsdt, orderId, timestamp) => ({ timestamp, event: "pending_order", status: "finished", details: { side: "SELL", strategyId: DEFAULT_STRATEGY_ID, orderId, realizedPnlUsdt } });
  const position = { symbol: "QQQ", strategyId: DEFAULT_STRATEGY_ID, openedAt: "2026-09-21T13:32:31Z", costBasisUsdt: 50, lastQuoteProceedsUsdt: 51.57, lastQuoteAt: "2026-10-08T15:59:04Z", peakReturnPct: 4.53, worstReturnPct: -0.18 };
  view.fixture.trace = { status: "AVAILABLE", period: { from: "2026-07-26T12:31:20Z", to: "2026-10-08T16:03:27Z" }, scope: "FULL_TRADE_LEDGER" };
  view.fixture.strategies = annotate(buildStrategyComparison(DEFAULT_STRATEGY_ID, [], { scope: "FULL_TRADE_LEDGER", positions: [position, { ...position, strategyId: "adaptive-momentum" }] }));
  view.run("renderDossier()");
  let text = view.get("dossierContent").textContent;
  assert.match(text, /全部实盘记录：2026-07-26 — 2026-10-08/);
  assert.match(text, /当前持仓 1 笔/);
  assert.match(text, /QQQ 2026-09-21 50\.00 U 51\.57 U \+1\.57 U（\+3\.14%） 4\.53% \/ -0\.18%/);
  assert.match(text, /还没有已完成的平仓，只有持仓中的浮动盈亏/);

  view.fixture.strategies = annotate(buildStrategyComparison(DEFAULT_STRATEGY_ID, [sell(-1.5, "a", "2026-08-01T10:00:00Z"), sell(0.5, "b", "2026-08-02T10:00:00Z")], { scope: "FULL_TRADE_LEDGER" }));
  view.run("renderDossier()");
  text = view.get("dossierContent").textContent;
  assert.match(text, /-1\.00 U/);
  assert.match(text, /2 笔已完成的真实平仓/);
  assert.match(text, /全部交易日志/);
  assert.equal(view.fixture.strategies.find(({ id }) => id === DEFAULT_STRATEGY_ID).performance.scope, "FULL_TRADE_LEDGER");
});

test("historical rows keep distinct periods, fixed-notional basis, and missing-strategy state", () => {
  const view = page();
  view.fixture.validation = { status: "AVAILABLE", generatedAt: "2026-08-26", historical: { assumptions: { notionalUsdt: 50 }, dataCoverage: { from: "2026-01-01", to: "2026-06-30" }, strategies: [{ id: "adaptive-momentum", performance: { trades: 2, returnPct: 0, maxDrawdownPct: 0, pnlUsdt: 0 } }] }, forward: { assumptions: { notionalUsdt: 50 }, dataCoverage: { from: "2026-07-01", to: "2026-08-26" }, strategies: [{ id: "adaptive-momentum", performance: { trades: 1, returnPct: -2, maxDrawdownPct: 2, pnlUsdt: -1 } }] } };
  view.run('selectedId = "adaptive-momentum"; evidence = "history"; renderDossier()');
  const text = view.get("dossierContent").textContent;
  assert.match(text, /0\.00%/);
  assert.match(text, /-2\.00%/);
  assert.match(text, /2026-01-01 — 2026-06-30/);
  assert.match(text, /2026-07-01 — 2026-08-26/);
  assert.match(text, /分母 50\.00 USDT/);
  assert.match(text, /不是组合收益率/);
  view.run('selectedId = "daily-turtle-55-20"; evidence = "history"; renderDossier()');
  const daily = view.get("dossierContent").textContent;
  assert.match(daily, /不适用于这个周期/);
  assert.doesNotMatch(daily, /没有该策略的模拟结果/);
  assert.doesNotMatch(daily, /0\.00%|-2\.00%/);
});

test("experimental permission is never displayed as passed research, including after expiry", () => {
  const view = page();
  const strategy = view.fixture.strategies.find(s => s.active);
  strategy.governance = { allowed: true, authorizationType: "EXPERIMENTAL_EXCEPTION", researchQualified: false,
    approvedBy: "henry", expiresAt: "2026-10-05T14:00:00.000Z", limits: { maxTradeUsdt: 50, maxOpenPositions: 1, dailyLossLimitUsdt: 2 } };
  view.run("renderDossier()");
  let text = view.get("dossierContent").textContent;
  assert.match(text, /实验性例外授权/);
  assert.match(text, /研究未通过/);
  assert.match(text, /50/);
  assert.match(text, /2026-10-05T14:00:00.000Z/);
  assert.doesNotMatch(text, /证据门禁已通过|独立复核：null/);
  strategy.governance.allowed = false;
  view.run("renderDossier()");
  text = view.get("dossierContent").textContent;
  assert.match(text, /未获新增实盘资格/);
  assert.doesNotMatch(text, /实验性例外授权生效/);
});

test("search and stage filters combine without changing the selected dossier", () => {
  const view = page();
  view.get("strategySearch").value = "回撤";
  view.get("stageFilter").value = "closed";
  view.run("renderDirectory()");
  assert.equal(view.get("strategyComparison").children.length, 3);
  assert.equal(view.run("selectedId"), DEFAULT_STRATEGY_ID);
  view.get("strategySearch").value = "not-found";
  view.run("renderDirectory()");
  assert.match(view.get("strategyComparison").textContent, /未找到匹配策略/);
});

test("paper and shadow data never become live performance", () => {
  const view = page();
  view.fixture.paper[DEFAULT_STRATEGY_ID] = { status: "AVAILABLE", equityUsdt: 57, realizedPnlUsdt: 7, totalReturnPct: 14, closedTrades: 1 };
  view.fixture.shadow = { status: "AVAILABLE", horizons: [{ horizonMinutes: 30, strategyCohorts: { "adaptive-momentum": { samples: 2, averageNetReturnPct: 1.3 } } }] };
  view.run('evidence = "paper"; renderDossier()');
  assert.match(view.get("dossierContent").textContent, /57\.00 U/);
  assert.match(view.get("dossierContent").textContent, /PAPER_CANDLE_PROXY/);
  view.run('selectedId = "adaptive-momentum"; evidence = "shadow"; renderDossier()');
  assert.match(view.get("dossierContent").textContent, /1\.30%/);
  assert.match(view.get("dossierContent").textContent, /未完整计入卖出成本/);
  view.run('evidence = "live"; renderDossier()');
  assert.doesNotMatch(view.get("dossierContent").textContent, /57\.00|7\.00|1\.30%/);
});

test("failed refresh retains prior evidence and clearly reports it as cached", async () => {
  const view = page();
  view.context.fetch = async () => ({ ok: false, status: 401 });
  await view.run("refresh()");
  assert.match(view.get("readStatus").textContent, /登录已过期/);
  assert.match(view.get("readStatus").textContent, /保留上次成功读取/);
  assert.equal(view.get("refreshButton").disabled, false);
});

test("Paper comparison labels immediate-exit net values and never appears in Live", () => {
  const view = page();
  view.fixture.frequencyPaper = { status: "AVAILABLE", updatedAt: "2026-10-09", specificationHash: "a".repeat(64), collectionStatus: "WAITING", experiments: [
    { id: "M-252-base", eligibleFrom: "2026-11-02", liquidationEquityUsdt: 50, liquidationReturnPct: 0, maxDrawdownPct: 0, closedTrades: 0 }
  ] };
  view.run('evidence = "paper"; renderDossier()');
  assert.match(view.get("dossierContent").textContent, /M-252-base/);
  assert.match(view.get("dossierContent").textContent, /2026-11-02/);
  assert.match(view.get("dossierContent").textContent, /不签发实盘资格/);
  view.run('evidence = "live"; renderDossier()');
  assert.doesNotMatch(view.get("dossierContent").textContent, /M-252-base/);
});

test("decision header keeps frozen research separate from daily evidence scores", () => {
  const view = page();
  view.fixture.dailyJournal = { status: "AVAILABLE", errors: [], records: [{ date: "2026-11-11", capturedAt: "2026-11-10T23:35:00Z", strategies: [{
    strategyId: DEFAULT_STRATEGY_ID, primarySource: "paper", sources: { paper: {
      kind: "PAPER", status: "AVAILABLE", asOf: "2026-11-10T20:59:00Z", sourceHash: "a".repeat(64),
      score: { total: 75, components: { freshness: { label: "数据时效", points: 30, maximum: 30 } } },
      metrics: { samples: 0, cumulativeNetPnlUsdt: 1, realizedPnlUsdt: 0, equityUsdt: 51 },
      daily: { netPnlUsdt: null, returnPct: null, reason: "NO_CONSECUTIVE_BASELINE" }, warnings: ["模型价格，不是实盘"]
    } }
  }] }] };
  view.run('section = "daily"; evidence = "paper"; renderDossier(); renderDailyOverview()');
  assert.match(view.get("dailyOverview").textContent, /资金决定/);
  assert.match(view.get("dailyOverview").textContent, /3\.74%/);
  assert.doesNotMatch(view.get("dailyOverview").textContent, /75 \/ 100/);
  const text = view.get("dossierContent").textContent;
  assert.match(text, /75 \/ 100/);
  assert.match(text, /数据时效/);
  assert.match(text, /没有连续基线/);
  assert.match(text, /不是盈利概率/);
  view.run('evidence = "live"; renderDossier()');
  assert.doesNotMatch(view.get("dossierContent").textContent, /75 \/ 100|51\.00/);
});

test("capital decision header prefers the capital-layer catalog over live activeStrategyId", () => {
  const view = page();
  view.fixture.activeStrategyId = "daily-turtle-55-20";
  view.run('selectedId = "daily-turtle-55-20"; renderDailyOverview()');
  const text = view.get("dailyOverview").textContent;
  assert.match(text, /资金决定/);
  assert.match(text, /周频 ETF 双动量防守轮动/);
  assert.match(text, /3\.74%/);
  assert.match(text, /暂缓实盘/);
  assert.doesNotMatch(text, /海龟|样本仍不足|个股代币池/);
});

test("performance tab does not reset shared evidence used by daily records", () => {
  const view = page();
  view.fixture.dailyJournal = { status: "AVAILABLE", errors: [], records: [{ date: "2026-11-11", capturedAt: "2026-11-10T23:35:00Z", strategies: [{
    strategyId: "daily-turtle-55-20", primarySource: "history", sources: {
      history: {
        kind: "HISTORY", status: "AVAILABLE", asOf: "2026-11-10T20:59:00Z", sourceHash: "b".repeat(64),
        score: { total: 40, components: { freshness: { label: "数据时效", points: 10, maximum: 30 } } },
        metrics: { samples: 1, cumulativeNetPnlUsdt: -1.87, realizedPnlUsdt: -1.87, equityUsdt: null },
        daily: { netPnlUsdt: null, returnPct: null, reason: "NO_CONSECUTIVE_BASELINE" }, warnings: []
      },
      live: {
        kind: "LIVE", status: "MISSING", asOf: null, sourceHash: null,
        score: { total: null, components: {} },
        metrics: { samples: 0, cumulativeNetPnlUsdt: null, realizedPnlUsdt: null, equityUsdt: null },
        daily: { netPnlUsdt: null, returnPct: null, reason: "NO_CONSECUTIVE_BASELINE" }, warnings: []
      }
    }
  }] }] };
  view.run('selectedId = "daily-turtle-55-20"; section = "daily"; evidence = "history"; renderDossier()');
  assert.match(view.get("dossierContent").textContent, /40 \/ 100/);
  view.run('section = "performance"; renderDossier()');
  assert.equal(view.run("evidence"), "history");
  view.run('section = "daily"; renderDossier()');
  assert.match(view.get("dossierContent").textContent, /40 \/ 100/);
  assert.doesNotMatch(view.get("dossierContent").textContent, /尚无此来源的每日记录/);
});

test("clicking the selected performance fallback keeps the daily source until a different tab is chosen", () => {
  for (const source of ["history", "shadow"]) {
    const view = page();
    view.run(`selectedId = "daily-turtle-55-20"; evidence = "${source}"; renderDossier()`);
    const head = view.get("dossierContent").children.find(node => node.className === "analysis-head");
    const [live, paper] = head.children[0].children;
    assert.equal(live.attributes["aria-pressed"], "true");
    live.click();
    assert.equal(view.run("evidence"), source);
    paper.click();
    assert.equal(view.run("evidence"), "paper");
  }
});

test("missing or corrupt daily archives show a gap, not a synthetic day or score", () => {
  const view = page();
  view.fixture.dailyJournal = { status: "ERROR", errors: ["2026-11-10"], records: [] };
  view.run('section = "daily"; renderDossier(); renderDailyOverview()');
  assert.match(view.get("dossierContent").textContent, /归档校验失败/);
  assert.match(view.get("dailyOverview").textContent, /尚无每日归档/);
  assert.match(view.get("dailyOverview").textContent, /计划归档时间.*07:35.*不代表调度已启用/);
  assert.doesNotMatch(view.get("dailyOverview").textContent, /每天 07:35 留档/);
  assert.doesNotMatch(view.get("dossierContent").textContent, /0 \/ 100/);
});
