import assert from "node:assert/strict";
import test from "node:test";
import { siteHeader, SITE_CSS } from "../src/site-shell.mjs";
import { marketOverviewHtml } from "../src/market-overview-html.mjs";
import { fundManagerHtml } from "../src/fund-manager-html.mjs";

test("external tools live in an accessible More group with unchanged destinations", () => {
  const html = siteHeader("/market");
  assert.match(html, /<summary>更多<\/summary><div class="site-submenu">/);
  for (const url of ["https://poly.spaceflag.site/future-btc5m-bridge", "https://polym.trade/perps", "https://spaceflag.site/multiedge/"]) assert.ok(html.includes(`href="${url}"`));
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /class="site-group site-more"/);
  assert.match(SITE_CSS, /\.site-more \.site-submenu\{left:auto;right:0\}/);
});

test("market period, real quote cutoff and formal report link precede extended observations", () => {
  const html = marketOverviewHtml({ period: "20d", now: new Date("2026-12-04T02:00:00Z"), market: { generatedAt: "2026-12-04T01:59:00Z", assets: [{ id: "spy", symbol: "SPY", group: "equity", asOf: "2026-12-03T21:00:00Z", status: "OK" }] }, reports: { latest: { date: "2026-12-03", summary: "历史结论" } } });
  assert.ok(html.indexOf('aria-label="收益观察区间"') < html.indexOf('<details class="observation-details"'));
  assert.ok(html.indexOf('id="latest-report-link"') < html.indexOf('<details class="observation-details"'));
  assert.match(html, /行情截止.*2026-12-04 05:00/s);
  assert.match(html, /固定 5 日观察 · 不随所选区间变化/);
  assert.match(html, /今日正式日报尚未生成/);
});

test("letter foregrounds dated manager judgement and risk with full details retained", () => {
  const html = fundManagerHtml({ date: "2026-12-03", now: new Date("2026-12-04T02:00:00Z"), text: "## 经理结论\n\n结论" + "很长".repeat(250) + "\n\n## 风险与行动\n\n不要追涨\n\n## 数据与来源\n\n仍保留" });
  assert.ok(html.indexOf('id="manager-takeaway"') < html.indexOf('class="contents"'));
  assert.match(html, /<summary>目录与历史报告<\/summary>/);
  assert.match(html, /历史日报.*不是今日判断/);
  assert.match(html, /不要追涨/);
  assert.match(html, /仍保留/);
});
