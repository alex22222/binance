import assert from "node:assert/strict";
import test from "node:test";
import { assetSleeve, emptyPortfolio, summarize } from "../src/personal-assets-core.mjs";
import { portfolioCoverage, portfolioRisk } from "../src/personal-assets-insights.mjs";
import { reconcileAssetPeriod } from "../src/personal-assets-reconciliation.mjs";

test("coverage preserves unknown amounts and original dates; confirmation is not reconciliation", () => {
  const portfolio = emptyPortfolio(); portfolio.accounts[0].basis = "holdings";
  portfolio.entries = [{ id: "a", accountId: portfolio.accounts[0].id, kind: "holding", category: "股票ETF", name: "SPY", amount: 10, currency: "CNY", asOf: "2026-11-01", source: "manual" },
    { id: "b", accountId: portfolio.accounts[1].id, kind: "total", category: "现金", name: "cash", amount: 20, currency: "USD", asOf: "2026-11-01", asOfBasis: "imported", source: "api" }];
  const state = { portfolio, sync: { providers: { wallet: { targetAccountId: portfolio.accounts[0].id, lastValuationComplete: false, lastAppliedAt: "2026-12-04T01:00:00Z", lastFetchedAt: "2026-12-04T01:00:00Z" } } } };
  const before = JSON.stringify(state), summary = summarize(portfolio), coverage = portfolioCoverage(state, summary, new Date("2026-12-04T02:00:00Z"));
  assert.equal(coverage.countedAmount, 10); assert.equal(coverage.reconciledAmount, null);
  assert.equal(coverage.returnPct, null); assert.equal(coverage.missingFxCount, 1);
  assert.equal(coverage.missingPricesUnknown, true); assert.equal(coverage.unknownDateCount, 1);
  assert.equal(coverage.dates.to, "2026-11-01"); assert.equal(coverage.accounts[0].stale, true);
  assert.equal(coverage.accounts[1].amount, null); assert.equal(JSON.stringify(state), before);
});

test("SPY, VOO and SPYon share a risk cluster while product, custody and token identities remain separate", () => {
  const portfolio = emptyPortfolio();
  portfolio.accounts.slice(0, 4).forEach(row => { row.basis = "holdings"; });
  portfolio.entries = ["SPY", "VOO", "SPYon", "net equity"].map((name, i) => ({ id: String(i), accountId: portfolio.accounts[i].id, kind: "holding", category: i === 3 ? "永续合约" : "股票ETF", name, amount: 100, currency: "CNY", asOf: "2026-11-01", source: "manual" }));
  const risk = portfolioRisk(portfolio, summarize(portfolio), assetSleeve);
  assert.equal(risk.clusters.find(row => row.name === "标普500").amount, 300);
  assert.equal(risk.clusters.find(row => row.name === "标普500").rows.length, 3);
  assert.equal(risk.clusters.find(row => row.name === "标普500").rows[2].tokenized, true);
  assert.equal(risk.clusters.find(row => row.name.includes("衍生品")).amount, 100);
  assert.equal(risk.derivativeNotionalLong, null); assert.equal(risk.leverage, null);
  assert.equal(risk.equityDown20PctImpact, -60);
});

test("an unsplit account total cannot become an index exposure just because of its name", () => {
  const portfolio = emptyPortfolio();
  portfolio.entries = [{ id: "total", accountId: portfolio.accounts[0].id, kind: "total", category: "股票ETF", name: "SPY 证券账户总额", amount: 100, currency: "CNY", asOf: "2026-11-01", source: "manual" }];
  const risk = portfolioRisk(portfolio, summarize(portfolio), assetSleeve);
  assert.equal(risk.clusters[0].name, "未穿透组合"); assert.equal(risk.equityDown20PctImpact, null);
});

const start = "2026-11-01T00:00:00Z", end = "2026-12-01T00:00:00Z";
const point = (at, value) => ({ at, amount: value, currency: "USD", accountIds: ["a", "b"], evidence: ["fixture-statement"] });
const event = (type, value, extra = {}) => ({ type, amount: value, originalAmount: value, currency: "USD", originalCurrency: "USD", accountId: "a", source: "fixture", sourceId: type, at: end, firstAvailableAt: end, sourceTimeZone: "UTC", evidence: ["fixture-receipt"], ...extra });
const period = (events = [], close = "100") => ({ schemaVersion: 1, currency: "USD", accountIds: ["a", "b"], sourceComplete: true, opening: point(start, "100"), closing: point(end, close), events });

test("a pure deposit does not create profit; reliable cash-flow segmentation is required for returns", () => {
  const input = period([event("external_flow", "50")], "150");
  let result = reconcileAssetPeriod(input);
  assert.equal(result.unexplained, "0.00000000"); assert.equal(result.investmentPnl, "0.00000000"); assert.equal(result.twrPct, null);
  input.segments = [{ from: start, to: end, opening: "100", closing: "150", evidence: ["fixture-marks"] }];
  result = reconcileAssetPeriod(input); assert.equal(result.twrPct, 0); assert.equal(result.benchmarkReturnPct, null);
});

test("internal transfers net to zero and an unmatched or cross-currency pair withholds performance", () => {
  const input = period([event("internal_transfer", "-10", { sourceId: "out", transferId: "t" }), event("internal_transfer", "10", { sourceId: "in", transferId: "t", accountId: "b" })]);
  assert.equal(reconcileAssetPeriod(input).investmentPnl, "0.00000000");
  input.events.pop(); const result = reconcileAssetPeriod(input);
  assert.equal(result.status, "INCOMPLETE"); assert.equal(result.investmentPnl, null); assert.match(result.gaps.join(), /未成对/);
});

test("coverage recovery and splits never manufacture investment profit, and decimal amounts reconcile exactly", () => {
  const input = period([event("coverage", "10"), event("split", "0", { quantityBefore: "1", quantityAfter: "2" })], "110");
  assert.equal(reconcileAssetPeriod(input).investmentPnl, "0.00000000"); assert.equal(reconcileAssetPeriod(input).twrPct, null);
  const exact = period([event("price_pnl", "0.1"), event("income", "0.2")], "100.3");
  assert.equal(reconcileAssetPeriod(exact).unexplained, "0.00000000");
});

test("net dividends and fees are referenced once, not double-counted; conflicting identities are not overwritten", () => {
  const parent = event("price_pnl", "9");
  const fee = event("fee", "1", { includedIn: JSON.stringify([parent.source, parent.sourceId]) });
  const input = period([parent, fee, { ...parent }], "109"), before = JSON.stringify(input);
  assert.equal(reconcileAssetPeriod(input).investmentPnl, "9.00000000"); assert.equal(JSON.stringify(input), before);
  input.events.push({ ...parent, amount: "10", originalAmount: "10" });
  assert.match(reconcileAssetPeriod(input).gaps.join(), /冲突/);
});

test("unexplained differences, incomplete sources, mixed scopes and intrasegment cash flows never publish returns", () => {
  assert.equal(reconcileAssetPeriod(period([], "101")).unexplained, "1.00000000");
  const input = period(); input.sourceComplete = false; assert.equal(reconcileAssetPeriod(input).investmentPnl, null);
  input.sourceComplete = true; input.closing.accountIds = ["a"]; assert.equal(reconcileAssetPeriod(input).status, "INCOMPLETE");
  const flow = period([event("external_flow", "50", { at: "2026-11-15T00:00:00Z" })], "150");
  flow.segments = [{ from: start, to: end, opening: "100", closing: "150", evidence: ["fixture"] }];
  assert.equal(reconcileAssetPeriod(flow).twrPct, null);
  assert.equal(reconcileAssetPeriod(null).status, "INCOMPLETE");
});
