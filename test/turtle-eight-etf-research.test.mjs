import assert from "node:assert/strict";
import test from "node:test";
import { runTurtleResearch, turtleFeatures, turtleResearchSpec } from "../scripts/research-turtle-eight-etf.mjs";
import { turtleDailyFeature } from "../src/turtle-paper.mjs";

function fixture() {
  return Object.fromEntries(turtleResearchSpec.symbols.map(symbol => [symbol, Array.from({ length: 180 }, (_, i) => {
    const close = i < 100 ? 100 + i / 10 : 110 - (i - 100) / 3;
    const bar = { date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), open: close, high: close + 0.1, low: close - 0.1, close };
    return { ...bar, raw: { ...bar }, factor: 1 };
  })]));
}
const settings = { rule: "TURTLE_SINGLE", policy: "ENTRY_50", cost: 0.8, start: "2020-03-10", end: "2020-06-28" };

test("frozen research breakout/ATR equals the existing Paper rule and strict ties do not trigger", () => {
  const data = fixture().SPY;
  for (let i = 64; i < data.length; i++) {
    const paper = turtleDailyFeature(data.slice(0, i + 1).map((b, j) => ({ ...b, openTime: j * 86400000 })));
    const research = turtleFeatures(data)[i];
    assert.equal(research.entry, paper.entryBreakout);
    assert.equal(research.exit, paper.exitBreakout);
    assert.ok(Math.abs(research.risk * 100 - paper.initialRiskPct) < 1e-12);
  }
});

test("one strongest position, deterministic ties, no same-day reentry and fee-inclusive cash reconciliation", () => {
  const result = runTurtleResearch(fixture(), settings);
  assert.equal(result.trades[0].symbol, "SPY");
  assert.equal(result.trades[0].signalDate, "2020-03-09");
  let cash = turtleResearchSpec.initialCapital;
  const holdings = new Map();
  for (const t of result.trades) {
    assert.ok(Math.abs(t.cashBefore - cash) < 1e-9);
    if (t.side === "BUY") {
      assert.ok(Math.abs(t.budget - t.quantity * t.price - t.fee) < 1e-9);
      cash -= t.budget; holdings.set(t.symbol, t.quantity);
      assert.equal(holdings.size, 1);
    } else { cash += t.quantity * t.price - t.fee; holdings.delete(t.symbol); }
  }
  assert.equal(holdings.size, 0);
  assert.ok(Math.abs(result.curve.at(-1).equity - cash) < 1e-9);
  assert.ok(Math.abs(result.metrics.returnPct - (cash / turtleResearchSpec.initialCapital - 1) * 100) < 1e-9);
  for (const t of result.trades.filter(t => t.side === "SELL")) assert.equal(result.trades.some(b => b.side === "BUY" && b.date === t.date), false);
});

test("entry and resize buys charge the purchased notional plus gas within the budget", () => {
  const result = runTurtleResearch(fixture(), { ...settings, rule: "SPY_HOLD", policy: "VOL5_MONTHLY_CAP50" });
  const buys = result.trades.filter(t => t.side === "BUY");
  assert.ok(buys.some(t => t.reason === "ENTRY") && buys.some(t => t.reason === "RESIZE"));
  for (const trade of buys) {
    const notional = trade.price * trade.quantity;
    assert.ok(Math.abs(trade.fee - (notional * settings.cost / 200 + turtleResearchSpec.gasPerOrder)) < 1e-9, trade.reason);
    assert.ok(Math.abs(trade.budget - notional - trade.fee) < 1e-9);
  }
});

test("gap through 2N fills at open, never at the better stop price", () => {
  const data = fixture();
  for (const bars of Object.values(data)) { bars[70] = { ...bars[70], open: 80, high: 81, low: 79, close: 80 }; }
  const result = runTurtleResearch(data, settings);
  const stop = result.trades.find(t => t.reason === "2N_INTRADAY_PROXY");
  assert.equal(stop.price, 80);
});

test("future prices cannot change prior trades or risk sizing", () => {
  const data = fixture(), changed = structuredClone(data);
  for (const bars of Object.values(changed)) for (let i = 130; i < bars.length; i++) {
    for (const f of ["open", "high", "low", "close"]) { bars[i][f] *= 3; bars[i].raw[f] *= 3; }
  }
  for (const policy of turtleResearchSpec.policies) {
    const before = runTurtleResearch(data, { ...settings, policy });
    const after = runTurtleResearch(changed, { ...settings, policy });
    assert.deepEqual(before.trades.filter(t => t.date < "2020-05-10"), after.trades.filter(t => t.date < "2020-05-10"));
    assert.deepEqual(before.curve.filter(t => t.date < "2020-05-10"), after.curve.filter(t => t.date < "2020-05-10"));
  }
});

test("common risk policy caps entry at half capital; eight-ETF benchmark pays sixteen terminal/entry gas fees", () => {
  const data = fixture();
  const fixed = runTurtleResearch(data, { ...settings, rule: "EIGHT_EQUAL_HOLD" });
  assert.equal(fixed.trades.length, 16);
  assert.ok(fixed.metrics.totalCost >= 16 * 0.05);
  for (const rule of turtleResearchSpec.rules) {
    const result = runTurtleResearch(data, { ...settings, rule, policy: "VOL5_MONTHLY_CAP50" });
    assert.ok(result.curve[0].exposure <= 0.501);
    assert.ok(result.trades.every(t => t.fee >= 0.05));
    assert.equal(result.metrics.profitFactor, null);
  }
});

test("refuses a missing overlapping trading date instead of compressing all signal windows", () => {
  const data = fixture();
  data.DBC.splice(80, 1);
  assert.throws(() => runTurtleResearch(data, settings), /calendar|date|align/i);
});

test("monthly risk resize trades only the difference, never a full sell-buy roundtrip", () => {
  const result = runTurtleResearch(fixture(), { ...settings, rule: "SPY_HOLD", policy: "VOL5_MONTHLY_CAP50" });
  const counts = new Map();
  for (const trade of result.trades.filter(t => t.reason === "RESIZE")) {
    const key = trade.date + trade.symbol;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  assert.ok(counts.size > 0);
  assert.ok([...counts.values()].every(v => v === 1));
});
