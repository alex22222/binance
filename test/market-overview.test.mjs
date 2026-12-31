import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ASSETS, MACRO_ASSETS, collectMarketOverview, loadMarketOverview, runMarketOverview } from "../src/market-overview.mjs";

const NOW = Date.parse("2026-11-08T12:00:00Z");
const DAY = 86_400_000;
function chart(asset, { closes, adjusted, intraday = false } = {}) {
  const crypto = asset.symbol === "BTC-USD", vix = ["^VIX", "^TNX"].includes(asset.symbol), future = ["CL=F", "BZ=F"].includes(asset.symbol);
  const stamps = [];
  let date = Date.parse(crypto ? "2026-11-08T00:00:00Z" : intraday ? "2026-11-09T14:30:00Z" : "2026-11-06T14:30:00Z");
  while (stamps.length < 260) {
    if (crypto || ![0, 6].includes(new Date(date).getUTCDay())) stamps.unshift(date / 1000);
    date -= DAY;
  }
  const values = closes || stamps.map((_, index) => asset.symbol === "^TNX" ? 4 + index / 1000 : 100 + index);
  const periodStart = stamps.at(-1), periodEnd = periodStart + (crypto ? DAY - 60_000 : 6.5 * 3_600_000) / 1000;
  return { chart: { result: [{ meta: { symbol: asset.symbol, currency: "USD", instrumentType: crypto ? "CRYPTOCURRENCY" : vix ? "INDEX" : future ? "FUTURE" : "ETF",
    exchangeTimezoneName: crypto ? "UTC" : vix ? "America/Chicago" : "America/New_York", regularMarketPrice: values.at(-1),
    regularMarketTime: crypto ? NOW / 1000 : intraday ? periodStart + 3_600 : periodEnd,
    currentTradingPeriod: { regular: { start: periodStart, end: periodEnd } } }, timestamp: stamps,
    indicators: { quote: [{ close: values }], adjclose: [{ adjclose: adjusted || values }] } }], error: null } };
}
function responses(overrides = {}) {
  let active = 0, maximum = 0;
  const fetchImpl = async (href, options) => {
    assert.equal(options.method, "GET");
    const parsed = new URL(href);
    active += 1; maximum = Math.max(maximum, active);
    await new Promise(resolve => setTimeout(resolve, 1));
    active -= 1;
    if (["https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"].includes(parsed.origin)) {
      const symbol = decodeURIComponent(parsed.pathname.split("/").at(-1));
      const asset = [...ASSETS, ...MACRO_ASSETS].find(row => row.symbol === symbol);
      assert.ok(asset, "only the fixed universe is queried");
      const interval = parsed.searchParams.get("interval");
      assert.ok(["1d", "1h"].includes(interval));
      if (interval === "1h") {
        const hourly = overrides[`${symbol}#1h`];
        if (hourly === undefined || hourly === "FAIL") throw new Error("offline");
        const payload = typeof hourly === "function" ? hourly(asset) : hourly;
        return new Response(JSON.stringify(payload));
      }
      if (overrides[symbol] === "FAIL" || (parsed.hostname === "query1.finance.yahoo.com" && overrides[`${symbol}#query1`] === "FAIL")) {
        if (parsed.hostname === "query1.finance.yahoo.com" && overrides[`${symbol}#query1`] === "FAIL" && overrides[symbol] !== "FAIL") {
          return new Response("blocked", { status: 403 });
        }
        throw new Error("offline");
      }
      const payload = typeof overrides[symbol] === "function" ? overrides[symbol](chart(asset), asset) : overrides[symbol] || chart(asset);
      return new Response(JSON.stringify(payload));
    }
    if (parsed.href === "https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400") {
      if (overrides["BTC-USD#fallback"] !== "OK") throw new Error("offline");
      const candles = Array.from({ length: 40 }, (_, index) => {
        const time = Date.parse("2026-11-08T00:00:00Z") / 1000 - (39 - index) * 86_400;
        return [time, 90, 110, 100, 100 + index, 1];
      });
      return new Response(JSON.stringify(candles));
    }
    if (parsed.href === "https://api.exchange.coinbase.com/products/BTC-USD/ticker") {
      if (overrides["BTC-USD#fallback"] !== "OK") throw new Error("offline");
      return new Response(JSON.stringify({ price: "139", time: new Date(NOW).toISOString() }));
    }
    if (parsed.href === "https://cdn-api.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv") {
      if (overrides["^VIX#fallback"] !== "OK") throw new Error("offline");
      const rows = ["DATE,OPEN,HIGH,LOW,CLOSE"];
      for (let index = 0; index < 40; index += 1) {
        const date = new Date(Date.parse("2026-11-06T00:00:00Z") - (39 - index) * 86_400_000);
        rows.push(`${date.getUTCMonth() + 1}/${date.getUTCDate()}/${date.getUTCFullYear()},15,16,14,${15 + index / 10}`);
      }
      return new Response(rows.join("\n"));
    }
    if (parsed.origin === "https://home.treasury.gov") {
      if (overrides["^TNX#fallback"] !== "OK") throw new Error("offline");
      const rows = ['Date,"10 Yr"'];
      for (let index = 0; index < 40; index += 1) {
        const date = new Date(Date.parse("2026-11-06T00:00:00Z") - (39 - index) * 86_400_000);
        rows.push(`${date.getUTCMonth() + 1}/${date.getUTCDate()}/${date.getUTCFullYear()},${(4 + index / 100).toFixed(2)}`);
      }
      return new Response(rows.join("\n"));
    }
    if (parsed.hostname === "api.nasdaq.com") {
      const symbol = decodeURIComponent(parsed.pathname.split("/")[3] || "");
      if (overrides[`${symbol}#fallback`] !== "OK") throw new Error("offline");
      const rows = [];
      for (let index = 0; index < 40; index += 1) {
        const date = new Date(Date.parse("2026-11-06T00:00:00Z") - index * 86_400_000);
        rows.push({ date: `${date.getUTCMonth() + 1}/${date.getUTCDate()}/${date.getUTCFullYear()}`, close: String(139 - index) });
      }
      return new Response(JSON.stringify({ data: { tradesTable: { rows } } }));
    }
    throw new Error(`unexpected url ${href}`);
  };
  fetchImpl.maximum = () => maximum;
  return fetchImpl;
}

test("collects every fixed asset with explicit source times, adjusted returns and bounded concurrency", async () => {
  const fetchImpl = responses();
  const report = await collectMarketOverview({ fetchImpl, now: NOW });
  assert.equal(report.status, "OK");
  assert.equal(report.assets.length, 17);
  assert.equal(report.signals.length, 3);
  assert.ok(fetchImpl.maximum() <= 3);
  const spy = report.assets.find(row => row.symbol === "SPY");
  assert.equal(spy.price, 359);
  assert.equal(spy.asOf, "2026-11-06T21:00:00.000Z");
  assert.equal(spy.fetchedAt, new Date(NOW).toISOString());
  assert.equal(spy.returnBasis, "adjusted_total_return");
  assert.equal(spy.sessionState, "CLOSED");
  assert.ok(Math.abs(spy.change5d - (359 / 354 - 1) * 100) < 1e-9);
  assert.equal(report.assets.find(row => row.id === "btc").intraday, true);
  assert.equal(report.assets.find(row => row.id === "btc").returnBasis, "price_return");
});

test("a split or dividend never appears as an artificial loss in ETF strength", async () => {
  const split = await collectMarketOverview({ now: NOW, fetchImpl: responses({ SPY: (body) => {
    const row = body.chart.result[0];
    row.indicators.quote[0].close = row.timestamp.map((_, index) => index < 259 ? 100 : 50);
    row.indicators.adjclose[0].adjclose = row.timestamp.map(() => 50);
    row.meta.regularMarketPrice = 50;
    return body;
  }, QQQ: body => {
    const row = body.chart.result[0];
    row.indicators.quote[0].close = row.timestamp.map((_, index) => index < 259 ? 100 : 99);
    row.indicators.adjclose[0].adjclose = row.timestamp.map(() => 99);
    row.meta.regularMarketPrice = 99;
    return body;
  } }) });
  for (const symbol of ["SPY", "QQQ"]) assert.equal(split.assets.find(row => row.symbol === symbol).change1d, 0);
});

test("model averages use closed adjusted observations and expose a capped hypothetical volatility budget", async () => {
  const closes = Array.from({ length: 260 }, (_, index) => 100 * Math.exp(index * 0.001 + (index % 2 ? 0.01 : 0)));
  closes[259] *= 0.90;
  const report = await collectMarketOverview({ now: NOW, fetchImpl: responses({ SPY: chart(ASSETS[0], { closes }) }) });
  const signal = report.signals.find(row => row.symbol === "SPY");
  assert.equal(signal.modelOnly, true);
  assert.equal(signal.targetVolPct, 10);
  assert.ok(signal.RV20Pct > signal.RV20PreviousPct);
  assert.ok(signal.targetExposurePct < signal.previousExposurePct);
  assert.ok(signal.targetExposurePct >= 0 && signal.targetExposurePct <= 100);
  assert.ok(Math.abs(signal.RV20ChangePp - (signal.RV20Pct - signal.RV20PreviousPct)) < 1e-9);
  assert.ok(Math.abs(signal.ma20 - closes.slice(-20).reduce((sum, value) => sum + value, 0) / 20) < 1e-9);
  assert.equal(signal.direction20, "DOWN");
  const flat = await collectMarketOverview({ now: NOW, fetchImpl: responses({ SPY: chart(ASSETS[0], { closes: Array(260).fill(100) }) }) });
  assert.equal(flat.signals[0].targetExposurePct, null, "zero measured risk cannot imply a meaningful risk budget");
});

test("an unfinished session may update strength but cannot enter the closed-day model", async () => {
  const monday = Date.parse("2026-11-09T16:00:00Z");
  const report = await collectMarketOverview({ now: monday, fetchImpl: responses(Object.fromEntries(ASSETS.filter(row => row.symbol !== "BTC-USD").map(asset => [asset.symbol, () => {
    const body = chart(asset, { intraday: true });
    body.chart.result[0].meta.regularMarketTime = monday / 1000;
    body.chart.result[0].indicators.quote[0].close[259] = 1000;
    body.chart.result[0].indicators.adjclose[0].adjclose[259] = 1000;
    return body;
  }]))) });
  const spy = report.assets.find(row => row.symbol === "SPY"), signal = report.signals[0];
  assert.equal(spy.intraday, true);
  assert.equal(spy.sessionState, "REGULAR");
  assert.equal(signal.asOf, spy.history.at(-2).time);
  assert.ok(signal.ma20 < 400, "the 1000 unfinished quote is excluded");
});

test("a new quote cannot relabel previous-session daily returns as current strength", async () => {
  const monday = Date.parse("2026-11-09T16:00:00Z");
  const report = await collectMarketOverview({ now: monday, fetchImpl: responses({ SPY: body => {
    const row = body.chart.result[0];
    row.meta.regularMarketPrice = 1000;
    row.meta.regularMarketTime = monday / 1000;
    row.meta.currentTradingPeriod.regular = { start: Date.parse("2026-11-09T14:30:00Z") / 1000, end: Date.parse("2026-11-09T21:00:00Z") / 1000 };
    return body;
  } }) });
  const spy = report.assets[0], signal = report.signals[0];
  assert.equal(spy.price, 1000);
  assert.equal(spy.asOf, new Date(monday).toISOString());
  assert.equal(spy.returnsAsOf, "2026-11-06T14:30:00.000Z");
  assert.equal(spy.status, "PARTIAL");
  assert.match(spy.error, /报价.*日线.*不同步/);
  for (const key of ["change1d", "change5d", "change20d"]) assert.equal(spy[key], null);
  assert.equal(spy.history.at(-1).close, 359);
  assert.equal(signal.asOf, spy.returnsAsOf);
  assert.ok(signal.ma20 < 400, "the historical model remains bound to Friday's confirmed close");
});

test("identity, future, duplicate, reversed and missing-adjustment data fail visibly", async () => {
  const invalid = [body => { body.chart.result[0].meta.symbol = "OTHER"; return body; }, body => { body.chart.result[0].meta.regularMarketTime = NOW / 1000 + 301; return body; }, body => { body.chart.result[0].timestamp[2] = body.chart.result[0].timestamp[1]; return body; }, body => { body.chart.result[0].timestamp.reverse(); return body; }, body => { delete body.chart.result[0].indicators.adjclose; return body; }, body => { body.chart.result[0].indicators.quote[0].close[10] = -1; return body; }];
  for (const corrupt of invalid) {
    const report = await collectMarketOverview({ now: NOW, fetchImpl: responses({ SPY: corrupt }) });
    const row = report.assets[0];
    assert.equal(row.status, "FAILED");
    assert.equal(row.price, null);
    assert.equal(row.history.length, 0);
    assert.equal(report.status, "PARTIAL");
  }
});

test("old missing points are retained without a permanent warning, while an affected current window is partial", async () => {
  const old = await collectMarketOverview({ now: NOW, fetchImpl: responses({ "^VIX": body => { body.chart.result[0].indicators.quote[0].close[0] = null; return body; } }) });
  const row = old.assets.find(row => row.symbol === "^VIX");
  assert.equal(row.history[0].close, null);
  assert.equal(row.missingHistoryCount, 1);
  assert.equal(row.status, "OK");
  const current = await collectMarketOverview({ now: NOW, fetchImpl: responses({ SPY: body => { body.chart.result[0].indicators.adjclose[0].adjclose[258] = null; return body; } }) });
  assert.equal(current.assets[0].status, "PARTIAL");
  assert.equal(current.assets[0].change1d, null);
  assert.equal(current.signals[0].ma200, null, "a missing model observation is never silently dropped");
});

test("a cash-market holiday null close is retained but does not block VIX returns", async () => {
  const now = Date.parse("2025-12-26T22:00:00Z");
  const report = await collectMarketOverview({ now, fetchImpl: responses({ "^VIX": () => {
    const stamps = [];
    let date = Date.parse("2025-12-26T14:30:00Z");
    while (stamps.length < 40) {
      if (![0, 6].includes(new Date(date).getUTCDay())) stamps.unshift(date / 1000);
      date -= DAY;
    }
    const holiday = Date.parse("2025-12-25T14:30:00Z") / 1000;
    const closes = stamps.map((stamp, index) => stamp === holiday ? null : 15 + index / 10);
    const periodStart = Date.parse("2025-12-26T14:30:00Z") / 1000, periodEnd = periodStart + 6.5 * 3_600;
    return { chart: { result: [{ meta: { symbol: "^VIX", currency: "USD", instrumentType: "INDEX", exchangeTimezoneName: "America/Chicago",
      regularMarketPrice: closes.at(-1), regularMarketTime: periodEnd, currentTradingPeriod: { regular: { start: periodStart, end: periodEnd } } },
      timestamp: stamps, indicators: { quote: [{ close: closes }] } }], error: null } };
  } }) });
  const row = report.assets.find(asset => asset.symbol === "^VIX");
  assert.equal(row.history.some(bar => bar.time.startsWith("2025-12-25") && bar.close === null), true);
  assert.equal(row.missingHistoryCount, 1);
  assert.equal(row.status, "OK");
  assert.equal(typeof row.change5d, "number");
  const tradingGap = await collectMarketOverview({ now: NOW, fetchImpl: responses({ "^VIX": body => {
    body.chart.result[0].indicators.quote[0].close[258] = null;
    return body;
  } }) });
  assert.equal(tradingGap.assets.find(asset => asset.symbol === "^VIX").status, "PARTIAL");
});

test("failed sources retain exact previous times and never replace a good asset with a fabricated zero", async () => {
  const first = await collectMarketOverview({ now: NOW, fetchImpl: responses() });
  const second = await collectMarketOverview({ now: NOW + 900_000, previous: first, fetchImpl: responses({ SPY: "FAIL" }) });
  assert.equal(second.assets[0].status, "CACHED");
  assert.equal(second.assets[0].asOf, first.assets[0].asOf);
  assert.equal(second.assets[0].fetchedAt, first.assets[0].fetchedAt);
  assert.equal(second.assets[0].lastAttemptAt, new Date(NOW + 900_000).toISOString());
  assert.equal(second.signals[0].status, "CACHED");
  const bad = structuredClone(first);
  bad.assets[0].symbol = "OTHER";
  const rejected = await collectMarketOverview({ now: NOW, previous: bad, fetchImpl: responses({ SPY: "FAIL" }) });
  assert.equal(rejected.assets[0].status, "FAILED");
  assert.equal(rejected.assets[0].price, null);
});

test("stale observations and oversized responses cannot look current", async () => {
  const stale = await collectMarketOverview({ now: NOW + 10 * DAY, fetchImpl: responses() });
  assert.equal(stale.status, "FAILED");
  assert.ok(stale.assets.every(row => row.status === "FAILED"));
  const tooLarge = await collectMarketOverview({ now: NOW, fetchImpl: async () => new Response("x".repeat(2_000_001)) });
  assert.equal(tooLarge.status, "FAILED");
});

test("persistence preserves latest on total failure, reports the failed attempt and detects missing/corrupt state", async () => {
  const directory = await mkdtemp(join(tmpdir(), "market-overview-"));
  assert.equal((await loadMarketOverview(directory, { now: NOW })).status, "MISSING");
  const first = await runMarketOverview({ directory, now: NOW, fetchImpl: responses() });
  const saved = await readFile(join(directory, "latest.json"), "utf8");
  assert.equal((await loadMarketOverview(directory, { now: NOW })).assets.length, 17);
  const allFailures = Object.fromEntries([...ASSETS,...MACRO_ASSETS].map(row => [row.symbol, "FAIL"]));
  await runMarketOverview({ directory, now: NOW + 900_000, fetchImpl: responses(allFailures) });
  assert.equal(await readFile(join(directory, "latest.json"), "utf8"), saved);
  const view = await loadMarketOverview(directory, { now: NOW + 900_000 });
  assert.equal(view.status, "FAILED");
  assert.equal(view.generatedAt, first.generatedAt);
  assert.equal(view.lastAttempt.status, "FAILED");
  assert.equal(view.assets[0].status, "CACHED");
  assert.equal(view.assets[0].fetchedAt, first.assets[0].fetchedAt);
  assert.equal((await loadMarketOverview(directory, { now: NOW + 3_600_000 })).stale, true);
  await writeFile(join(directory, "latest.json"), "{");
  assert.equal((await loadMarketOverview(directory, { now: NOW })).status, "ERROR");
});

test("the whole collector is locked before issuing any network requests", async () => {
  const directory = await mkdtemp(join(tmpdir(), "market-overview-lock-"));
  await writeFile(join(directory, "collector.lock"), JSON.stringify({ pid: process.pid, owner: "another-run" }));
  let calls = 0;
  await assert.rejects(runMarketOverview({ directory, now: NOW, fetchImpl: async () => { calls += 1; } }), /already running/);
  assert.equal(calls, 0);
});


test("new macro assets preserve raw futures prices and yield basis points, and old 17-asset snapshots migrate without zero filling", async () => {
  const directory = await mkdtemp(join(tmpdir(), "market-migration-"));
  const report = await runMarketOverview({directory, now:NOW, fetchImpl:responses()});
  const yieldRow=report.macroAssets.find(r=>r.symbol==="^TNX");
  assert.ok(Math.abs(yieldRow.price-4.259)<1e-10);
  assert.ok(Math.abs(yieldRow.change5dBp-0.5)<1e-10);
  assert.equal(report.macroAssets.find(r=>r.symbol==="CL=F").returnBasis,"price_return");
  const old={...report};delete old.macroAssets;
  await writeFile(join(directory,"latest.json"),JSON.stringify(old));
  const view=await loadMarketOverview(directory,{now:NOW});
  assert.equal(view.status,"PARTIAL");assert.equal(view.assets.length,17);assert.equal(view.macroAssets.length,3);
  assert.equal(view.assets[0].price,report.assets[0].price);
  for(const row of view.macroAssets){assert.equal(row.price,null);assert.equal(row.status,"FAILED");assert.match(row.error,/等待首次采集/);}
});

test("a futures terminal same-session live update is not counted as an extra trading day, while other duplicate days still fail", async () => {
 const now=Date.parse("2026-11-06T20:45:00Z");
 const tail=body=>{const r=body.chart.result[0];r.timestamp.push(now/1000-60);r.indicators.quote[0].close=[...r.indicators.quote[0].close,359];r.indicators.adjclose[0].adjclose=[...r.indicators.adjclose[0].adjclose,359];r.meta.regularMarketTime=now/1000-60;return body;};
 const report=await collectMarketOverview({now,fetchImpl:responses({"CL=F":tail})});
 const oil=report.macroAssets.find(a=>a.symbol==="CL=F");assert.equal(oil.status,"OK");assert.equal(oil.history.length,260);assert.equal(oil.tailRowsIgnored,1);assert.match(oil.sourceNote,/盘中/);
 assert.ok(Math.abs(oil.change5d-(359/354-1)*100)<1e-9);
 const malformed=await collectMarketOverview({now,fetchImpl:responses({"CL=F":body=>{const r=body.chart.result[0];r.timestamp[2]=r.timestamp[1]+60;return body;}})});
 assert.equal(malformed.macroAssets.find(a=>a.symbol==="CL=F").status,"FAILED");
});

test("NYMEX weekend quotes retain the actual Friday close despite Yahoo's synthetic Saturday session", async () => {
  const cases = [
    ["2026-11-08T12:00:00Z", "2026-11-06T21:59:58Z", "2026-11-07T05:00:00Z"],
    ["2026-06-07T12:00:00Z", "2026-06-05T20:59:58Z", "2026-06-06T04:00:00Z"],
    ["2026-11-01T12:00:00Z", "2026-10-30T20:59:58Z", "2026-10-31T04:00:00Z"]
  ];
  for (const [nowText, quoteText, phantomStart] of cases) {
    const now = Date.parse(nowText), quote = Date.parse(quoteText) / 1000;
    const fixture = body => {
      const row = body.chart.result[0], shift = quote - row.timestamp.at(-1) - 7 * 3600;
      row.timestamp = row.timestamp.map(stamp => stamp + shift);
      Object.assign(row.meta, { exchangeName: "NYM", regularMarketTime: quote,
        currentTradingPeriod: { regular: { start: Date.parse(phantomStart) / 1000, end: Date.parse(phantomStart) / 1000 + 86340 } } });
      return body;
    };
    const report = await collectMarketOverview({ now, fetchImpl: responses({ "CL=F": fixture, "BZ=F": fixture }) });
    for (const asset of report.macroAssets.filter(row => ["CL=F", "BZ=F"].includes(row.symbol))) {
      assert.equal(asset.status, "OK", `${nowText} ${asset.symbol}: ${asset.error}`);
      assert.equal(asset.asOf, new Date(quote * 1000).toISOString());
      assert.equal(asset.sessionState, "CLOSED");
      assert.match(asset.sourceNote, /周末休市.*非实时/);
    }
    for (const [at, patch] of [
      [now, row => { row.meta.exchangeName = "OTHER"; }],
      [now, row => { row.meta.regularMarketTime -= 86400; }],
      [now, row => { row.meta.regularMarketTime -= 2 * 3600; }],
      [Date.parse(nowText.slice(0, 10) + "T23:59:00Z"), () => {}]
    ]) {
      const invalid = await collectMarketOverview({ now: at, fetchImpl: responses({ "CL=F": body => { fixture(body); patch(body.chart.result[0]); return body; } }) });
      assert.equal(invalid.macroAssets.find(row => row.symbol === "CL=F").status, "FAILED", "not a recent Friday close or market has reopened");
    }
  }
});

function hourlyBars(asset, points) {
  const stamps = points.map(([time]) => Date.parse(time) / 1000);
  const closes = points.map(([, close]) => close);
  return { chart: { result: [{ meta: { symbol: asset.symbol, currency: "USD", regularMarketPrice: closes.at(-1) }, timestamp: stamps,
    indicators: { quote: [{ close: closes }] } }], error: null } };
}

test("an unpublished completed daily close is repaired from the same-session quote or hourly bars", async () => {
  const unpublished = body => {
    const row = body.chart.result[0];
    row.indicators.quote[0].close[259] = null;
    row.indicators.adjclose[0].adjclose[259] = null;
    return body;
  };
  const filled = await collectMarketOverview({ now: NOW, fetchImpl: responses({ SPY: unpublished }) });
  const spy = filled.assets[0];
  assert.equal(spy.status, "OK");
  assert.equal(spy.history.at(-1).close, 359);
  assert.equal(spy.change1d, (359 / 358 - 1) * 100);
  assert.match(spy.sourceNote, /回补/);
  assert.equal(filled.signals[0].status, "OK");

  const missingHourly = await collectMarketOverview({ now: NOW, fetchImpl: responses({
    SPY: body => { body.chart.result[0].indicators.adjclose[0].adjclose[258] = null; return body; }
  }) });
  assert.equal(missingHourly.assets[0].status, "PARTIAL");
  assert.equal(missingHourly.assets[0].history[258].close, null);

  const btcNow = Date.parse("2026-11-08T12:00:00Z");
  const repairedBtc = await collectMarketOverview({ now: btcNow, fetchImpl: responses({
    "BTC-USD": body => { body.chart.result[0].indicators.quote[0].close[258] = null; return body; },
    "BTC-USD#1h": asset => hourlyBars(asset, [["2026-11-07T22:00:00Z", 357.5], ["2026-11-07T23:00:00Z", 358.25], ["2026-11-08T01:00:00Z", 359]])
  }) });
  const btc = repairedBtc.assets.find(row => row.symbol === "BTC-USD");
  assert.equal(btc.history.find(bar => bar.time.startsWith("2026-11-07")).close, 358.25);
  assert.equal(btc.status, "OK");
  assert.match(btc.sourceNote, /回补/);
});

test("Yahoo query2 and independent free sources can replace a blocked primary feed", async () => {
  const query2 = await collectMarketOverview({ now: NOW, fetchImpl: responses({ "SPY#query1": "FAIL" }) });
  assert.equal(query2.assets[0].status, "OK");
  assert.equal(query2.assets[0].price, 359);

  const fallback = await collectMarketOverview({ now: NOW, fetchImpl: responses({
    "BTC-USD": "FAIL", "BTC-USD#fallback": "OK",
    "^VIX": "FAIL", "^VIX#fallback": "OK",
    "^TNX": "FAIL", "^TNX#fallback": "OK"
  }) });
  const btc = fallback.assets.find(row => row.symbol === "BTC-USD");
  const vix = fallback.assets.find(row => row.symbol === "^VIX");
  const yieldRow = fallback.macroAssets.find(row => row.symbol === "^TNX");
  assert.equal(btc.status, "OK");
  assert.equal(btc.price, 139);
  assert.match(btc.sourceUrl, /coinbase/);
  assert.match(btc.sourceNote, /Coinbase/);
  assert.equal(vix.status, "OK");
  assert.equal(vix.price, 18.9);
  assert.match(vix.sourceUrl, /cboe/);
  assert.equal(yieldRow.status, "OK");
  assert.equal(yieldRow.price, 4.39);
  assert.match(yieldRow.sourceNote, /财政部/);
  const cached = await collectMarketOverview({ now: NOW + 900_000, previous: fallback, fetchImpl: responses({
    "BTC-USD": "FAIL", "^VIX": "FAIL", "^TNX": "FAIL"
  }) });
  assert.equal(cached.assets.find(row => row.symbol === "BTC-USD").status, "CACHED");
  assert.equal(cached.assets.find(row => row.symbol === "BTC-USD").sourceUrl, btc.sourceUrl);

  const etf = await collectMarketOverview({ now: NOW, fetchImpl: responses({ SPY: "FAIL", "SPY#fallback": "OK" }) });
  assert.equal(etf.assets[0].status, "OK");
  assert.equal(etf.assets[0].price, 139);
  assert.match(etf.assets[0].sourceUrl, /nasdaq/);
  assert.match(etf.assets[0].sourceNote, /Nasdaq/);

  const repairedByFallback = await collectMarketOverview({ now: NOW, fetchImpl: responses({
    "BTC-USD": body => { body.chart.result[0].indicators.quote[0].close[258] = null; return body; },
    "BTC-USD#fallback": "OK"
  }) });
  const repairedBtc = repairedByFallback.assets.find(row => row.symbol === "BTC-USD");
  assert.equal(repairedBtc.status, "OK");
  assert.match(repairedBtc.sourceUrl, /coinbase/);
});

test("holiday nulls stay unrepaired and delayed futures quotes remain usable within two hours", async () => {
  const holiday = await collectMarketOverview({ now: Date.parse("2025-12-26T22:00:00Z"), fetchImpl: responses({ "^VIX": () => {
    const stamps = [];
    let date = Date.parse("2025-12-26T14:30:00Z");
    while (stamps.length < 40) {
      if (![0, 6].includes(new Date(date).getUTCDay())) stamps.unshift(date / 1000);
      date -= DAY;
    }
    const holidayStamp = Date.parse("2025-12-25T14:30:00Z") / 1000;
    const closes = stamps.map((stamp, index) => stamp === holidayStamp ? null : 15 + index / 10);
    const periodStart = Date.parse("2025-12-26T14:30:00Z") / 1000, periodEnd = periodStart + 6.5 * 3_600;
    return { chart: { result: [{ meta: { symbol: "^VIX", currency: "USD", instrumentType: "INDEX", exchangeTimezoneName: "America/Chicago",
      regularMarketPrice: closes.at(-1), regularMarketTime: periodEnd, currentTradingPeriod: { regular: { start: periodStart, end: periodEnd } } },
      timestamp: stamps, indicators: { quote: [{ close: closes }] } }], error: null } };
  } }) });
  assert.equal(holiday.assets.find(asset => asset.symbol === "^VIX").history.some(bar => bar.time.startsWith("2025-12-25") && bar.close === null), true);

  const sessionNow = Date.parse("2026-11-06T18:00:00Z");
  const futures = ageMinutes => body => {
    const row = body.chart.result[0];
    row.meta.regularMarketTime = sessionNow / 1000 - ageMinutes * 60;
    row.meta.currentTradingPeriod.regular = { start: Date.parse("2026-11-06T05:00:00Z") / 1000, end: Date.parse("2026-11-07T04:59:00Z") / 1000 };
    return body;
  };
  const delayed = await collectMarketOverview({ now: sessionNow, fetchImpl: responses({ "CL=F": futures(70), "BZ=F": futures(70) }) });
  assert.equal(delayed.macroAssets.find(row => row.symbol === "CL=F").status, "OK");
  const expired = await collectMarketOverview({ now: sessionNow, fetchImpl: responses({ "CL=F": futures(130) }) });
  assert.equal(expired.macroAssets.find(row => row.symbol === "CL=F").status, "FAILED");
  const equity = await collectMarketOverview({ now: Date.parse("2026-11-06T18:00:00Z"), fetchImpl: responses({ SPY: body => {
    body.chart.result[0].meta.regularMarketTime = Date.parse("2026-11-06T16:50:00Z") / 1000;
    body.chart.result[0].meta.currentTradingPeriod.regular = { start: Date.parse("2026-11-06T14:30:00Z") / 1000, end: Date.parse("2026-11-06T21:00:00Z") / 1000 };
    return body;
  } }) });
  assert.equal(equity.assets[0].status, "FAILED", "cash equities still expire after 45 minutes in session");
});
