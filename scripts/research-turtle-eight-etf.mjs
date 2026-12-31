// Offline research only. No wallet, Bot, approval or production-state imports.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const turtleResearchSpec = {
  version: 2, cutoff: "2026-11-13",
  symbols: ["SPY", "QQQ", "IWM", "EFA", "EEM", "TLT", "GLD", "DBC"],
  rules: ["TURTLE_SINGLE", "SPY_HOLD", "QQQ_HOLD", "EIGHT_EQUAL_HOLD"],
  policies: ["ENTRY_50", "VOL5_MONTHLY_CAP50"],
  costs: [0.35, 0.8, 1], gasPerOrder: 0.05, initialCapital: 435.32,
  periods: { full: ["2007-01-01", "2026-11-13"], crisis2008: ["2007-01-01", "2009-12-31"], decade2010: ["2010-01-01", "2019-12-31"], since2020: ["2020-01-01", "2026-11-13"], year2022: ["2022-01-01", "2022-12-31"] },
  stopModels: ["DAILY_LOW_STOP", "CLOSE_NEXT_OPEN"],
  prices: ["ADJUSTED", "RAW_SIGNALS_ADJUSTED_RETURNS"],
  entry: "Prior completed high > prior55 highs; highest percentage breakout wins; tie uses frozen symbol order; next open; one position, no add-ons",
  exit: "Prior completed low < prior20 lows -> next open; fixed 2ATR20 entry risk; daily stop model fills at open if gap below stop, else stop; close model prior close -> next open; no same-day reentry",
  riskPolicy: "ENTRY_50 uses 50% net equity at entry then drifts. VOL5 uses prior63 equal-weight portfolio simple-return volatility, annualized sqrt252, target5% capped50%; new entries plus first trading day of month resize; trade only market-value difference, skip a difference unable to cover its fee; same policy on all baselines. Cash zero return, no leverage. Not exactly equal realized risk.",
  accounting: "Buy budget inclusive of fee; fee rate=roundtripPct/200 each side +0.05 fixed gas each order. EOD curve uses liquidation value incl estimated exit fee; forced terminal liquidation is separate from completed rule exits.",
  limitations: ["Daily underlying ETF proxy, not token or executable fill history", "Current-vintage adjusted OHLC; raw signal sensitivity is not point-in-time corporate-action reconstruction", "No production 250U cap, 20U loss sizing or daily-loss gate; not deployable Live implementation", "Eight survivors were selected previously; not a survivorship-free discovery universe", "All historical periods already observable, no untouched out-of-sample claim", "Daily stop approximation cannot resolve five-minute liquidity, slippage or token multiplier/basis"],
  automaticTradingEligible: false
};
const sha = value => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
export const annualVol = a => a.length < 2 ? null : Math.sqrt(a.reduce((s, v) => s + (v - mean(a)) ** 2, 0) / (a.length - 1) * 252);

export function parseTurtleHistory(raw, symbol, cutoff) {
  const result = JSON.parse(raw).chart?.result?.[0];
  if (result?.meta?.symbol !== symbol || result.meta.currency !== "USD" || result.meta.instrumentType !== "ETF") throw new Error("History identity mismatch: " + symbol);
  const quote = result.indicators?.quote?.[0], adjusted = result.indicators?.adjclose?.[0]?.adjclose;
  if (!quote || !adjusted || adjusted.length !== result.timestamp?.length) throw new Error("Missing OHLC or adjustment: " + symbol);
  const bars = result.timestamp.flatMap((t, i) => {
    const date = new Date(t * 1000).toISOString().slice(0, 10);
    if (date > cutoff) return [];
    const ohlc = [quote.open[i], quote.high[i], quote.low[i], quote.close[i], adjusted[i]];
    if (ohlc.some(v => typeof v !== "number" || !Number.isFinite(v) || v <= 0)) throw new Error("Invalid OHLC: " + symbol + "/" + date);
    const [open, high, low, close, adj] = ohlc, factor = adj / close;
    if (high < Math.max(open, close) - 1e-8 || low > Math.min(open, close) + 1e-8 || high < low) throw new Error("Inconsistent OHLC");
    return [{ date, open: open * factor, high: high * factor, low: low * factor, close: adj, raw: { open, high, low, close }, factor }];
  });
  if (bars.some((b, i) => i && b.date <= bars[i - 1].date)) throw new Error("Unordered or duplicate history");
  return bars;
}

export function turtleFeatures(bars, raw = false) {
  return bars.map((_, i) => {
    if (i < 63) return null;
    const values = bars.slice(i - 55, i + 1).map(b => raw ? b.raw : b), latest = values.at(-1);
    const entryHigh = Math.max(...values.slice(0, -1).map(b => b.high));
    const exitLow = Math.min(...values.slice(-21, -1).map(b => b.low));
    const atr = mean(values.slice(-20).map((b, j) => {
      const previous = values[values.length - 21 + j].close;
      return Math.max(b.high - b.low, Math.abs(b.high - previous), Math.abs(b.low - previous));
    }));
    return { entry: latest.high > entryHigh, exit: latest.low < exitLow, strength: latest.high / entryHigh - 1, risk: 2 * atr / latest.close };
  });
}

function align(data) {
  const first = turtleResearchSpec.symbols.map(s => data[s][0].date).sort().at(-1);
  const last = turtleResearchSpec.symbols.map(s => data[s].at(-1).date).sort()[0];
  const dates = data.SPY.filter(b => b.date >= first && b.date <= last).map(b => b.date);
  for (const symbol of turtleResearchSpec.symbols) {
    const observed = data[symbol].filter(b => b.date >= first && b.date <= last).map(b => b.date);
    if (JSON.stringify(observed) !== JSON.stringify(dates)) throw new Error("Misaligned trading dates: " + symbol);
  }
  const series = Object.fromEntries(turtleResearchSpec.symbols.map(s => {
    const byDate = new Map(data[s].map(b => [b.date, b]));
    return [s, dates.map(d => byDate.get(d))];
  }));
  return { dates, series };
}

export function runTurtleResearch(data, { rule, policy, cost, start, end, stopModel = "DAILY_LOW_STOP", priceMode = "ADJUSTED" }) {
  if (!turtleResearchSpec.rules.includes(rule) || !turtleResearchSpec.policies.includes(policy) || !Number.isFinite(cost) || cost < 0 || cost >= 100) throw new Error("Invalid research settings");
  const { dates, series } = align(data), symbols = turtleResearchSpec.symbols;
  const features = Object.fromEntries(symbols.map(s => [s, turtleFeatures(series[s], priceMode !== "ADJUSTED")]));
  const rate = cost / 200, gas = turtleResearchSpec.gasPerOrder, capital = turtleResearchSpec.initialCapital;
  const buyFee = budget => (budget - gas) / (1 + rate) * rate + gas;
  let cash = capital, positions = [], lastMonth = null;
  const trades = [], curve = [], rounds = [];
  const equity = (i, field, liquidation = false) => cash + positions.reduce((v, p) => {
    const gross = p.quantity * series[p.symbol][i][field];
    return v + gross - (liquidation ? gross * rate + gas : 0);
  }, 0);
  function sell(p, i, price, reason) {
    const gross = p.quantity * price, fee = gross * rate + gas;
    trades.push({ side: "SELL", date: dates[i], symbol: p.symbol, price, quantity: p.quantity, fee, cashBefore: cash, reason, pnl: gross - fee - p.budget });
    cash += gross - fee;
    if (!["RESIZE", "TERMINAL"].includes(reason)) rounds.push(gross - fee - p.budget);
  }
  function weight(targets, i) {
    if (policy === "ENTRY_50") return 0.5;
    const returns = Array.from({ length: 63 }, (_, j) => {
      const k = i - 63 + j;
      return mean(targets.map(s => series[s][k].close / series[s][k - 1].close - 1));
    });
    const vol = annualVol(returns);
    return vol > 0 ? Math.min(0.5, 0.05 / vol) : 0.5;
  }
  function buy(targets, i) {
    const target = equity(i, "open") * weight(targets, i) / targets.length;
    for (const symbol of targets) {
      const fee = buyFee(target);
      if (target <= fee || cash + 1e-9 < target) throw new Error("Insufficient research cash");
      const price = series[symbol][i].open, quantity = (target - fee) / price;
      const risk = features[symbol][i - 1].risk;
      const stop = price * (1 - risk);
      positions.push({ symbol, quantity, budget: target, stop, risk });
      trades.push({ side: "BUY", date: dates[i], signalDate: dates[i - 1], symbol, price, quantity, budget: target, fee, cashBefore: cash, reason: "ENTRY" });
      cash -= target;
    }
  }
  function resize(i) {
    const targets = positions.map(p => p.symbol);
    const targetValue = equity(i, "open") * weight(targets, i) / targets.length;
    // Sell differences first; buys then draw on that cash. Never reset the original stop.
    for (const p of [...positions].sort((a, b) => b.quantity * series[b.symbol][i].open - a.quantity * series[a.symbol][i].open)) {
      const price = series[p.symbol][i].open, difference = targetValue - p.quantity * price;
      const value = Math.abs(difference), fee = difference < 0 ? value * rate + gas : buyFee(value);
      if (value <= fee) continue;
      if (difference < 0) {
        const quantity = value / price;
        trades.push({ side: "SELL", date: dates[i], symbol: p.symbol, price, quantity, fee, cashBefore: cash, reason: "RESIZE" });
        p.budget *= (p.quantity - quantity) / p.quantity;
        p.quantity -= quantity; cash += value - fee;
      } else {
        if (value > cash + 1e-9) throw new Error("Insufficient resize cash");
        const quantity = (value - fee) / price;
        trades.push({ side: "BUY", date: dates[i], signalDate: dates[i - 1], symbol: p.symbol, price, quantity, budget: value, fee, cashBefore: cash, reason: "RESIZE" });
        p.quantity += quantity; p.budget += value; cash -= value;
      }
    }
  }
  for (let i = 64; i < dates.length; i++) {
    const date = dates[i];
    if (date < start || date > end) continue;
    const month = date.slice(0, 7), monthDue = lastMonth !== null && month !== lastMonth;
    let exited = false;
    for (const p of [...positions]) {
      const b = series[p.symbol][i], prior = series[p.symbol][i - 1], f = features[p.symbol][i - 1];
      const closeStop = stopModel === "CLOSE_NEXT_OPEN" && prior.close <= p.stop;
      if (rule === "TURTLE_SINGLE" && (f.exit || closeStop)) {
        sell(p, i, b.open, closeStop ? "2N_CLOSE" : "20D_EXIT");
        positions = positions.filter(v => v !== p); exited = true;
      }
    }
    if (policy === "VOL5_MONTHLY_CAP50" && monthDue && positions.length) {
      resize(i);
    }
    if (!positions.length && !exited) {
      let targets = [];
      if (rule === "TURTLE_SINGLE") targets = symbols.filter(s => features[s][i - 1]?.entry)
        .sort((a, b) => features[b][i - 1].strength - features[a][i - 1].strength).slice(0, 1);
      else if (!curve.length) targets = rule === "EIGHT_EQUAL_HOLD" ? symbols : [rule.split("_")[0]];
      if (targets.length) buy(targets, i);
    }
    if (rule === "TURTLE_SINGLE" && stopModel === "DAILY_LOW_STOP") for (const p of [...positions]) {
      const b = series[p.symbol][i];
      if (b.low <= p.stop) { sell(p, i, Math.min(b.open, p.stop), "2N_INTRADAY_PROXY"); positions = positions.filter(v => v !== p); }
    }
    const grossEquity = equity(i, "close");
    curve.push({ date, equity: equity(i, "close", true), cash, exposure: positions.reduce((v, p) => v + p.quantity * series[p.symbol][i].close, 0) / grossEquity, holdings: positions.map(p => ({ symbol: p.symbol, quantity: p.quantity })) });
    lastMonth = month;
  }
  if (!curve.length) throw new Error("Empty evaluation window");
  const lastIndex = dates.indexOf(curve.at(-1).date);
  for (const p of positions) sell(p, lastIndex, series[p.symbol][lastIndex].close, "TERMINAL");
  positions = []; curve.at(-1).equity = cash;
  let peak = capital, dd = 0, prior = capital;
  const returns = curve.map(p => { peak = Math.max(peak, p.equity); dd = Math.max(dd, 1 - p.equity / peak); const r = p.equity / prior - 1; prior = p.equity; return r; });
  const years = (Date.parse(curve.at(-1).date) - Date.parse(curve[0].date)) / (365.2425 * 86400000);
  const profits = rounds.reduce((s, v) => s + Math.max(v, 0), 0), losses = rounds.reduce((s, v) => s - Math.min(v, 0), 0), vol = annualVol(returns);
  return { settings: { rule, policy, cost, start, end, stopModel, priceMode }, metrics: { from: curve[0].date, to: curve.at(-1).date, returnPct: (cash / capital - 1) * 100, cagrPct: ((cash / capital) ** (1 / years) - 1) * 100, maxDrawdownPct: dd * 100, annualVolPct: vol * 100, sharpeZeroCash: vol ? mean(returns) * 252 / vol : null, averageExposurePct: mean(curve.map(p => p.exposure)) * 100, closedSegments: rounds.length, profitFactor: policy === "ENTRY_50" && losses ? profits / losses : null, totalCost: trades.reduce((s, t) => s + t.fee, 0), orders: trades.length }, trades, curve };
}

export async function main(directory) {
  await mkdir(resolve(directory, "raw"), { recursive: true });
  await mkdir(resolve(directory, "runs"), { recursive: true });
  await writeFile(resolve(directory, "specification.json"), JSON.stringify(turtleResearchSpec, null, 2), { flag: "wx" });
  const data = {}, sources = [];
  for (const symbol of turtleResearchSpec.symbols) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?period1=1104537600&period2=1794614400&interval=1d&events=div%2Csplits&includePrePost=false`;
    const attempts = []; let raw;
    for (let n = 0; n < 3; n++) {
      const at = new Date().toISOString();
      try {
        raw = execFileSync("curl", ["-fsSL", "--compressed", "--max-time", "20", "-A", "Mozilla/5.0", url], { timeout: 25000, maxBuffer: 10 << 20 }).toString();
        data[symbol] = parseTurtleHistory(raw, symbol, turtleResearchSpec.cutoff);
        if (data[symbol].at(-1).date !== turtleResearchSpec.cutoff || data[symbol][0].date > "2006-07-01") throw new Error("Insufficient boundary coverage");
        attempts.push({ at, status: "AVAILABLE" }); break;
      } catch (e) { attempts.push({ at, status: "FAILED", error: String(e.message).slice(0, 200) }); raw = null; }
    }
    if (!raw) { await writeFile(resolve(directory, "collection-failure.json"), JSON.stringify({ symbol, url, attempts })); throw new Error("History unavailable: " + symbol); }
    await writeFile(resolve(directory, "raw", symbol + ".json"), raw, { flag: "wx" });
    sources.push({ symbol, url, sha256: sha(raw), attempts, first: data[symbol][0].date, last: data[symbol].at(-1).date, rows: data[symbol].length });
    console.log(JSON.stringify(sources.at(-1)));
  }
  await writeResults(directory, data, sources);
}

async function writeResults(directory, data, sources, frozenInputDirectory = null) {
  const matrix = [];
  for (const rule of turtleResearchSpec.rules) for (const policy of turtleResearchSpec.policies) for (const cost of turtleResearchSpec.costs)
    for (const [period, [start, end]] of Object.entries(turtleResearchSpec.periods))
      for (const stopModel of rule === "TURTLE_SINGLE" ? turtleResearchSpec.stopModels : ["DAILY_LOW_STOP"])
        for (const priceMode of rule === "TURTLE_SINGLE" ? turtleResearchSpec.prices : ["ADJUSTED"]) {
          const result = runTurtleResearch(data, { rule, policy, cost, start, end, stopModel, priceMode });
          const id = [rule, policy, cost, period, stopModel, priceMode].join("-");
          await writeFile(resolve(directory, "runs", id + ".json"), JSON.stringify(result), { flag: "wx" });
          matrix.push({ id, ...result.settings, period, ...result.metrics });
        }
  await writeFile(resolve(directory, "manifest.json"), JSON.stringify({ generatedAt: new Date().toISOString(), specificationHash: sha(turtleResearchSpec), codeHash: sha(await readFile(fileURLToPath(import.meta.url), "utf8")), frozenInputDirectory, sources, automaticTradingEligible: false }, null, 2), { flag: "wx" });
  await writeFile(resolve(directory, "summary.json"), JSON.stringify({ matrix, automaticTradingEligible: false }, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ runs: matrix.length, automaticTradingEligible: false }));
}
export async function replay(directory, frozenInputDirectory) {
  await mkdir(resolve(directory, "runs"), { recursive: true });
  await writeFile(resolve(directory, "specification.json"), JSON.stringify(turtleResearchSpec, null, 2), { flag: "wx" });
  const manifest = JSON.parse(await readFile(resolve(frozenInputDirectory, "manifest.json"), "utf8")), data = {};
  for (const symbol of turtleResearchSpec.symbols) {
    const raw = await readFile(resolve(frozenInputDirectory, "raw", symbol + ".json"), "utf8");
    if (sha(raw) !== manifest.sources.find(s => s.symbol === symbol)?.sha256) throw new Error("Frozen input hash mismatch: " + symbol);
    data[symbol] = parseTurtleHistory(raw, symbol, turtleResearchSpec.cutoff);
  }
  await writeResults(directory, data, manifest.sources, frozenInputDirectory);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw new Error("Supply an isolated research output directory");
  if (process.argv[3]) await replay(resolve(process.argv[2]), resolve(process.argv[3]));
  else await main(resolve(process.argv[2]));
}
