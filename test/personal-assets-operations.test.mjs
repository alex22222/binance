import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { OPERATIONS_TASKS, readOperationsOverview, handlePersonalAssetsRequest } from "../src/personal-assets-routes.mjs";
import { operationsHtml } from "../src/personal-assets-html.mjs";

const now = new Date("2026-10-25T13:30:00Z");
const stateDir = "/state";
const renewalPath = "/renewal/public-status.json";
const macroAssets = ["^TNX", "CL=F", "BZ=F"].map(symbol => ({ symbol, asOf: "2026-10-23T20:00:00Z", fetchedAt: "2026-10-25T13:29:00Z", status: "OK" }));
const unix = (iso) => `@${Date.parse(iso) / 1000}`;
const textTime = (iso) => { const date = new Date(iso); return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getUTCDay()]} ${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`; };

function fakeSystem({ services = {}, timers = {}, extraTimers = [], fail = false, failList = false } = {}) {
  const block = (fields) => Object.entries(fields).map(([key, value]) => `${key}=${value}`).join("\n");
  return async (args) => {
    if (fail) throw Error("systemctl unavailable");
    if (args[0] === "list-timers") {
      if (failList) throw Error("list-timers unavailable");
      return [...OPERATIONS_TASKS.map((task) => task.unit), ...extraTimers].map((unit) => `Mon 2026-10-26 13:00:00 UTC 23h Fri 2026-10-23 21:55:00 UTC 1 day ago ${unit}.timer ${unit}.service`).join("\n");
    }
    return args.filter((arg) => /\.(service|timer)$/.test(arg)).map((id) => {
      const unit = id.replace(/\.(service|timer)$/, "");
      if (id.endsWith(".timer")) return block({ Id: id, LoadState: "loaded", ActiveState: "active", LastTriggerUSec: textTime("2026-10-25T12:00:00Z"), NextElapseUSecRealtime: textTime("2026-10-26T13:00:00Z"), ...timers[unit] });
      return block({ Id: id, LoadState: "loaded", ActiveState: "inactive", Result: "success", ExecMainStatus: "0", ExecMainStartTimestamp: unix("2026-10-25T12:00:00Z"), ExecMainExitTimestamp: unix("2026-10-25T12:00:30Z"), ...services[unit] });
    }).join("\n\n");
  };
}

function fakeFiles(extra = {}) {
  const files = {
    [renewalPath]: { schemaVersion: 1, strategyId: "weekly-etf-dual-momentum-defense", checkedAt: "2026-10-25T13:29:02.000Z", authorizationAllowed: true, entryControlsOpen: true, leaseExpiresAt: "2026-10-29T02:36:49.374Z", hardDeadline: "2026-11-21T04:00:49.002Z", autoRenewalState: "ACTIVE", reason: "VALID", generation: 0 },
    [join(stateDir, "market-overview/state.json")]: { lastRunAt: "2026-10-25T13:29:00Z" },
    [join(stateDir, "market-overview/latest.json")]: { macroAssets, assets: [{ symbol: "SPY", asOf: "2026-10-23T20:00:00Z", fetchedAt: "2026-10-25T13:29:00Z", status: "OK" }] },
    [join(stateDir, "btc-radar/state.json")]: { lastRunAt: "2026-10-25T12:43:01.158Z" },
    [join(stateDir, "crypto/state.json")]: { lastRunAt: "2026-10-25T00:00:02.000Z" },
    [join(stateDir, "trade-reviews/premarket/2026-10-22.json")]: { tradingDate: "2026-10-22" },
    [join(stateDir, "trade-reviews/premarket/2026-10-23.json")]: { tradingDate: "2026-10-23" },
    [join(stateDir, "trade-reviews/latest.json")]: { tradingDate: "2026-10-23", generatedAt: "2026-10-24T12:01:00.614Z" },
    [join(stateDir, "strategy-validation/reports/2026-10-24.json")]: { generatedAt: "2026-10-24T22:57:28.962Z" },
    [join(stateDir, "strategy-evidence/aaaa.json")]: { generatedAt: "2026-10-20T00:00:00.000Z" },
    [join(stateDir, "strategy-evidence/ffff.json")]: { generatedAt: "2026-10-24T23:30:00.000Z" },
    [join(stateDir, "shadow-outcomes/latest.json")]: { generatedAt: "2026-10-23T22:25:00.588Z" },
    [join(stateDir, "turtle-paper/latest.json")]: { lastObservation: { sessionDate: "2026-10-23" } },
    [join(stateDir, "weekly-etf-rotation-paper/latest.json")]: { lastObservation: { sessionDate: "2026-10-23" } },
    [join(stateDir, "weekly-etf-dual-momentum-paper/latest.json")]: { lastObservation: { sessionDate: "2026-10-23" } },
    [join(stateDir, "etf-frequency-paper/latest.json")]: { lastObservation: { sessionDate: "2026-10-23" } },
    [join(stateDir, "personal-assets-sync.json")]: { providers: { okx: { lastFetchedAt: "2026-10-25T01:00:08.260Z" }, futu: { lastFetchedAt: "2026-10-25T01:00:12.000Z" }, broken: null } },
    [join(stateDir, "personal-assets.json")]: { snapshots: [{ at: "2026-10-25T00:00:05.000Z" }] },
    ...extra
  };
  const mtimes = { [join(stateDir, "strategy-evidence/aaaa.json")]: 1, [join(stateDir, "strategy-evidence/ffff.json")]: 2 };
  return {
    readText: async (path) => { if (!(path in files)) throw Object.assign(Error("missing"), { code: "ENOENT" }); return typeof files[path] === "string" ? files[path] : JSON.stringify(files[path]); },
    listDirectory: async (directory) => Object.keys(files).filter((path) => path.startsWith(directory + "/")).map((path) => path.slice(directory.length + 1)),
    statFile: async (path) => ({ mtimeMs: mtimes[path] ?? 0 })
  };
}

const overview = (options = {}, files = {}) => readOperationsOverview({ stateDir, now, renewalPath, systemctl: fakeSystem(options), ...fakeFiles(files) });
const row = (result, unit) => result.tasks.find((task) => task.unit === unit);

test("the run overview reports every timer's last run, next run, data date and a healthy renewal", async () => {
  const result = await overview({ services: { "binance-agentic-spy-open-check": { LoadState: "not-found", ExecMainStartTimestamp: "", ExecMainExitTimestamp: "" } }, timers: { "binance-agentic-spy-open-check": { NextElapseUSecRealtime: "" } } });
  assert.equal(result.systemdError, null);
  assert.equal(result.tasks.length, 18);
  const radar = row(result, "binance-agentic-btc-radar");
  assert.deepEqual([radar.status, radar.startedAt, radar.finishedAt, radar.nextRunAt, radar.dataAsOf], ["ok", "2026-10-25T12:00:00.000Z", "2026-10-25T12:00:30.000Z", "2026-10-26T13:00:00.000Z", "2026-10-25T12:43:01.158Z"]);
  assert.equal(radar.group, "数字货币");
  const crypto = row(result, "binance-agentic-crypto-watch");
  assert.deepEqual([crypto.group, crypto.status, crypto.dataAsOf], ["数字货币", "ok", "2026-10-25T00:00:02.000Z"]);
  assert.equal(row(result, "binance-agentic-premarket-brief").dataAsOf, "2026-10-23");
  assert.equal(row(result, "binance-agentic-strategy-evidence").dataAsOf, "2026-10-24T23:30:00.000Z");
  assert.equal(row(result, "binance-personal-assets-sync").dataAsOf, "2026-10-25T01:00:12.000Z");
  assert.equal(row(result, "binance-agentic-turtle-paper").status, "ok");
  assert.equal(row(result, "binance-agentic-spy-open-check").status, "finished");
  for (const unit of ["binance-agentic-offhours-research", "binance-agentic-monthly-research"]) {
    assert.equal(row(result, unit).dataAsOf, null);
    assert.match(row(result, unit).dataNote, /仅研究账户可读/);
  }
  const renewal = row(result, "binance-agentic-authorization");
  assert.equal(renewal.status, "ok");
  assert.equal(renewal.dataNote, "续签 ACTIVE · VALID");
  assert.deepEqual([result.renewal.verified, result.renewal.state, result.renewal.authorizationAllowed], [true, "ACTIVE", true]);
});

test("the issues panel distinguishes an unreadable schedule from an uninstalled timer", async () => {
  const outage = operationsHtml(await overview({ fail: true }));
  assert.match(outage, /无法读取 systemd 运行状态/);
  assert.doesNotMatch(outage, /<(?:li|tr) data-status="missing"|当前问题 · 0|此刻没有失败/);
  assert.match(outage, /失败 \/ 未安装<\/span><strong>—<\/strong>/);
  assert.match(outage, /<tr data-status="unknown">.*?未核实/);
  const known = operationsHtml(await overview({ timers: { "binance-agentic-monthly-research": { LoadState: "not-found" } } }));
  assert.match(known, /<li data-status="missing">.*?未安装/);
});

test("a timer-list failure still reports statuses that systemctl show could read", async () => {
  const result = await overview({
    failList: true,
    services: { "binance-agentic-trade-review": { Result: "exit-code", ExecMainStatus: "1" } },
    timers: { "binance-agentic-monthly-research": { LoadState: "not-found" } }
  });
  assert.equal(result.systemdError, "无法读取 systemd 定时任务列表");
  assert.equal(result.scheduleReadable, true);
  assert.equal(row(result, "binance-agentic-trade-review").status, "failed");
  assert.equal(row(result, "binance-agentic-monthly-research").status, "missing");
  assert.equal(result.counts.failed, 1);
  assert.equal(result.counts.missing, 1);
  assert.equal(result.counts.unknown, 0);
  const html = operationsHtml(result);
  assert.match(html, /无法读取 systemd 定时任务列表/);
  assert.match(html, /已知任务仍按已读取的运行状态显示/);
  assert.doesNotMatch(html, /下表的运行时间与状态不可用|当前问题 · 0/);
  assert.match(html, /<li data-status="failed">.*?交易复盘/);
  assert.match(html, /<li data-status="missing">.*?未安装/);
  assert.match(html, /失败 \/ 未安装<\/span><strong>2<\/strong>/);
});

test("failures, running jobs, stale data, unknown timers and unreadable outputs are each called out", async () => {
  const result = await overview({
    services: { "binance-agentic-trade-review": { Result: "exit-code", ExecMainStatus: "1" }, "binance-agentic-strategy-validation": { ActiveState: "activating" } },
    timers: { "binance-agentic-monthly-research": { LoadState: "not-found" } },
    extraTimers: ["binance-agentic-new-job"]
  }, {
    [join(stateDir, "turtle-paper/latest.json")]: { lastObservation: { sessionDate: "2026-10-19" } },
    [join(stateDir, "shadow-outcomes/latest.json")]: "{not json",
    [join(stateDir, "btc-radar/state.json")]: { lastRunAt: "not a date" }
  });
  assert.equal(row(result, "binance-agentic-trade-review").status, "failed");
  assert.equal(row(result, "binance-agentic-trade-review").exitStatus, "1");
  assert.equal(row(result, "binance-agentic-strategy-validation").status, "running");
  assert.equal(row(result, "binance-agentic-turtle-paper").status, "stale");
  assert.equal(row(result, "binance-agentic-monthly-research").status, "missing");
  assert.match(row(result, "binance-agentic-shadow-outcomes").dataNote, /无法读取/);
  assert.match(row(result, "binance-agentic-btc-radar").dataNote, /没有可核验的数据时间/);
  const added = row(result, "binance-agentic-new-job");
  assert.deepEqual([added.group, added.label, added.status], ["其他", "binance-agentic-new-job", "ok"]);
  assert.equal(result.counts.failed, 1);
  assert.equal(result.counts.stale, 1);
});

test("renewal that is halted, stale or malformed is never shown as healthy", async () => {
  const base = JSON.parse(await fakeFiles().readText(renewalPath));
  const halted = await overview({}, { [renewalPath]: { ...base, autoRenewalState: "HALTED", reason: "CODE_OR_IDENTITY_CHANGED" } });
  assert.equal(row(halted, "binance-agentic-authorization").status, "attention");
  assert.equal(halted.renewal.reason, "CODE_OR_IDENTITY_CHANGED");
  const stale = await overview({}, { [renewalPath]: { ...base, checkedAt: "2026-10-25T13:20:00.000Z" } });
  assert.equal(stale.renewal.verified, false);
  assert.equal(row(stale, "binance-agentic-authorization").status, "failed");
  const leaked = await overview({}, { [renewalPath]: { ...base, reason: "/etc/secret path" } });
  assert.equal(leaked.renewal.reason, "REASON_WITHHELD");
  const missing = await overview({}, { [renewalPath]: "nope" });
  assert.equal(missing.renewal.reason, "STATUS_UNVERIFIED");
});

test("small renewal clock differences require attention without implying failure or permission", async () => {
  const base = JSON.parse(await fakeFiles().readText(renewalPath));
  for (const [seconds, expected] of [[1, "attention"], [60, "attention"], [61, "failed"]]) {
    const checkedAt = new Date(now.getTime() + seconds * 1000).toISOString();
    const result = await overview({}, { [renewalPath]: { ...base, checkedAt } });
    assert.equal(result.renewal.verified, false);
    assert.notEqual(result.renewal.authorizationAllowed, true);
    assert.equal(row(result, "binance-agentic-authorization").status, expected);
  }
});

test("an unreadable systemd is reported instead of inventing run results", async () => {
  const result = await overview({ fail: true });
  assert.match(result.systemdError, /systemd/);
  assert.equal(result.tasks.length, 18);
  assert.ok(result.tasks.every((task) => task.startedAt === null && task.nextRunAt === null));
  assert.ok(result.tasks.every((task) => task.status === "unknown"));
  assert.equal(result.counts.missing, 0);
  assert.equal(result.counts.unknown, 18);
  const halted = await overview({ fail: true }, {
    [renewalPath]: { schemaVersion: 1, strategyId: "weekly-etf-dual-momentum-defense", checkedAt: "2026-10-25T13:29:02.000Z", authorizationAllowed: false, entryControlsOpen: false, leaseExpiresAt: "2026-10-29T02:36:49.374Z", hardDeadline: "2026-11-21T04:00:49.002Z", autoRenewalState: "HALTED", reason: "STRATEGY_CONTROL_CHANGED", generation: 0 }
  });
  assert.equal(row(halted, "binance-agentic-authorization").status, "attention");
  assert.equal(halted.tasks.filter((task) => task.status === "unknown").length, 17);
  assert.equal(halted.counts.missing, 0);
  const html = operationsHtml(halted);
  assert.match(html, /<li data-status="attention">.*?交易授权续签/);
  assert.doesNotMatch(html, /<(?:li|tr) data-status="missing"|当前问题 · 0/);
});

test("the page is server-rendered with readonly safety polling, escapes values and refreshes itself", async () => {
  const result = await overview({ extraTimers: ["binance-x"] });
  result.tasks[0].dataNote = '<img src=x onerror="alert(1)">';
  result.tasks[0].label = "<b>续签</b>";
  const html = operationsHtml(result);
  assert.doesNotMatch(html, /<script(?! nonce=")|<img src=x|<b>续签/);
  assert.equal(html.match(/<script\b/g)?.length, 1);
  assert.match(html, /&lt;b&gt;续签&lt;\/b&gt;/);
  assert.match(html, /<meta http-equiv="refresh" content="60">/);
  assert.match(html, /<a href="\/operations" aria-current="page" class="site-ops">运行总览<\/a>/);
  assert.match(html, /系统功能监控与维护 · 19 个定时任务/);
  assert.match(html, /当前问题 · 0/);
  for (const group of ["市场总览", "交易与风控", "数字货币", "策略研究", "纸面模拟", "个人资产", "研究", "其他"]) assert.match(html, new RegExp(`<tr class="op-group"><th colspan="5">${group}</th>`));
  assert.match(html, /交易授权续签<\/h2><span class="op-pill ok">ACTIVE<\/span>/);
  assert.match(html, /2026-10-23 交易日/);
  assert.match(html, /24 小时后/);
  assert.doesNotMatch(html, /\b0 分钟前|-\d+ 分钟/);
});

test("current issues surface failed auth and stale collection first", async () => {
  const result = await overview({
    services: { "binance-agentic-trade-review": { Result: "exit-code", ExecMainStatus: "1" } },
    timers: { "binance-agentic-monthly-research": { LoadState: "not-found" } }
  }, {
    [renewalPath]: { schemaVersion: 1, strategyId: "weekly-etf-dual-momentum-defense", checkedAt: "2026-10-25T13:29:02.000Z", authorizationAllowed: false, entryControlsOpen: false, leaseExpiresAt: "2026-10-29T02:36:49.374Z", hardDeadline: "2026-11-21T04:00:49.002Z", autoRenewalState: "HALTED", reason: "STRATEGY_CONTROL_CHANGED", generation: 0 },
    [join(stateDir, "turtle-paper/latest.json")]: { lastObservation: { sessionDate: "2026-10-19" } }
  });
  const html = operationsHtml(result);
  assert.match(html, /当前问题 · [1-9]/);
  assert.match(html, /aria-label="当前问题"/);
  assert.match(html, /交易授权续签/);
  assert.match(html, /STRATEGY_CONTROL_CHANGED|续签 HALTED/);
  assert.match(html, /data-status="failed"/);
  assert.match(html, /data-status="attention"/);
  assert.match(html, /data-status="stale"/);
  assert.match(html, /data-status="missing"/);
  const issues = html.match(/<section class="op-issues"[\s\S]*?<\/section>/)[0];
  assert.ok(issues.indexOf("交易授权续签") < issues.indexOf("月度研究"));
  assert.match(issues, /href="\/dashboard\?view=execution#execution-status"/);
  assert.match(issues, /任务成功，数据仍截至原时点/);
  assert.match(issues, /href="\/strategies"/);
});

test("successful collectors never hide missing or stale valuation and market inputs", async () => {
  const result = await overview({}, {
    [join(stateDir, "market-overview/state.json")]: { lastRunAt: "2026-10-25T13:29:00Z" },
    [join(stateDir, "market-overview/latest.json")]: { generatedAt: "2026-10-25T13:29:00Z", macroAssets, assets: [
      { symbol: "SPY", asOf: "2026-10-23T20:00:00Z", fetchedAt: "2026-10-25T13:29:00Z", status: "OK" },
      { symbol: "BTC-USD", asOf: "2026-10-23T20:00:00Z", fetchedAt: "2026-10-23T20:00:00Z", status: "CACHED" }] },
    [join(stateDir, "personal-assets-sync.json")]: { providers: {
      okx: { connected: true, lastFetchedAt: "2026-10-25T13:29:00Z" },
      futu: { connected: true, lastFetchedAt: "2026-10-20T01:00:00Z", lastError: "failed" } } }
  });
  const html = operationsHtml(result);
  assert.match(html, /BTC-USD.*行情|行情.*BTC-USD/);
  assert.match(html, /futu.*估值|估值.*futu/);
  assert.match(html, /采集完成不代表来源已更新/);
});

test("stored source failures and overdue enabled accounts survive a more recent sync", async () => {
  const result = await overview({}, {
    [join(stateDir, "personal-assets-sync.json")]: { schemaVersion: 1, providers: {
      okx: { enabled: true, lastFetchedAt: "2026-10-25T13:29:00Z" },
      futu: { enabled: true, lastFetchedAt: "2026-10-20T13:29:00Z" },
      okxweb3: { enabled: false, lastError: "private detail", lastFetchedAt: "invalid" },
      tokenpocket: { enabled: false }
    } }
  });
  assert.deepEqual(result.dataGaps.map(gap => gap.label), ["futu 估值来源", "okxweb3 估值来源"]);
  assert.equal(result.dataGaps[1].dataAsOf, null);
  assert.doesNotMatch(operationsHtml(result), /private detail/);
  assert.equal(row(result, "binance-personal-assets-sync").status, "attention");
});

test("bad quote dates never break the issues panel or conceal the next quote", async () => {
  const result = await overview({}, {
    [join(stateDir, "market-overview/latest.json")]: { macroAssets, assets: [
      { symbol: "BAD", asOf: "not-a-date", status: "FAILED" },
      { symbol: "BTC-USD", asOf: "2026-10-25T11:00:00Z", fetchedAt: "2026-10-25T13:29:00Z", status: "OK" }
    ] }
  });
  assert.match(operationsHtml(result), /BAD 行情输入[\s\S]*BTC-USD 行情输入/);
  assert.equal(result.dataGaps[0].dataAsOf, null);
  assert.equal(row(result, "binance-agentic-market-overview").status, "stale");
});

test("successful market collections still report failed and missing macro quotes", async () => {
  const latest = join(stateDir, "market-overview/latest.json");
  const assets = [{ ...macroAssets[0], symbol: "SPY", asOf: "2026-10-25T13:28:00Z" }];
  const result = await overview({}, { [latest]: { assets, macroAssets: [macroAssets[0], { symbol: "CL=F", status: "FAILED" }] } });
  const market = row(result, "binance-agentic-market-overview");
  assert.deepEqual(result.dataGaps.map(gap => gap.label), ["CL=F 行情输入", "BZ=F 行情输入"]);
  assert.equal(market.status, "stale");
  assert.equal(market.dataAsOf, macroAssets[0].asOf);
  const html = operationsHtml(result);
  assert.match(html, /CL=F 行情输入/);
  assert.match(html, /BZ=F 行情输入/);
  const legacy = await overview({}, { [latest]: { assets } });
  assert.deepEqual(legacy.dataGaps.map(gap => gap.label), ["^TNX 行情输入", "CL=F 行情输入", "BZ=F 行情输入"]);
});

test("market task keeps the collector clock separate from quotes and reports gaps", async () => {
  const market = result => row(result, "binance-agentic-market-overview");
  const healthy = market(await overview());
  assert.equal(healthy.status, "ok");
  assert.equal(healthy.collectedAt, "2026-10-25T13:29:00Z");
  assert.equal(healthy.dataAsOf, "2026-10-23T20:00:00Z");
  for (const report of ["broken", { assets: [] }]) {
    const task = market(await overview({}, { [join(stateDir, "market-overview/latest.json")]: report }));
    assert.equal(task.status, "attention");
    assert.equal(task.dataAsOf, null);
    assert.equal(task.collectedAt, healthy.collectedAt);
  }
  const state = join(stateDir, "market-overview/state.json");
  assert.equal(market(await overview({}, { [state]: { lastRunAt: "2026-10-25T11:30:00Z" } })).status, "stale");
  assert.equal(market(await overview({}, { [state]: { lastRunAt: healthy.collectedAt, lastAttempt: { status: "FAILED" } } })).status, "attention");
});

test("malformed or future quote rows remain visible gaps and cannot hide later inputs", async () => {
  const result = await overview({}, {
    [join(stateDir, "market-overview/latest.json")]: { macroAssets, assets: [null,
      { symbol: "FUTURE", asOf: "2026-10-26T20:00:00Z", fetchedAt: "2026-10-25T13:29:00Z", status: "OK" },
      { symbol: "BTC-USD", asOf: "2026-10-23T20:00:00Z", fetchedAt: "2026-10-25T13:29:00Z", status: "OK" },
      { symbol: "STALE", asOf: "2026-10-23T20:00:00Z", fetchedAt: "2026-10-23T20:00:00Z", status: "CACHED" }] }
  });
  assert.equal(result.dataGaps.filter(item => item.unit === "market-input").length, 4);
  assert.equal(row(result, "binance-agentic-market-overview").dataAsOf, "2026-10-23T20:00:00Z");
});

test("only same-origin settings navigation can open the automatic sign-out page", async () => {
  for (const site of ["same-origin", "cross-site", "same-site", "none", undefined]) {
    const response = { writeHead(status) { this.status = status; }, end() {} };
    const request = { method: "GET", url: "/assets?settings=logout", headers: { "sec-fetch-site": site } };
    await handlePersonalAssetsRequest({ request, response, stateDir });
    assert.equal(response.status, site === "same-origin" ? 200 : 403);
  }
});

test("the overview routes nonce only the safety reader and leave other paths alone", async () => {
  const call = async (url) => {
    const response = { headers: null, body: "", status: null, writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
    const handled = await handlePersonalAssetsRequest({ request: { method: "GET", url, headers: {} }, response, stateDir: "/nonexistent-state", requireAllowedOrigin() {} });
    return { handled, response };
  };
  const page = await call("/operations");
  assert.equal(page.handled, true);
  assert.equal(page.response.status, 200);
  assert.match(page.response.headers["Content-Security-Policy"], /^default-src 'none';/);
  assert.match(page.response.headers["Content-Security-Policy"], /style-src 'unsafe-inline'/);
  const nonce = page.response.headers["Content-Security-Policy"].match(/script-src 'nonce-([^']+)'/)[1];
  assert.ok(page.response.body.includes(`<script nonce="${nonce}">`));
  assert.match(page.response.headers["Content-Security-Policy"], /connect-src 'self'/);
  assert.match(page.response.body, /运行总览/);
  const api = await call("/api/operations");
  assert.equal(api.response.headers["Content-Type"], "application/json; charset=utf-8");
  assert.equal(JSON.parse(api.response.body).tasks.length >= 16, true);
  assert.equal((await call("/operationsx")).handled, false);
});
