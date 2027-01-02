import assert from "node:assert/strict";
import test from "node:test";
import { Script } from "node:vm";
import { binanceDashboardHtml } from "../src/binance-dashboard-html.mjs";
import { buildDashboardSafety } from "../src/dashboard-safety.mjs";

test("fused Binance page keeps controls, drops clutter, and parses its nonce script", () => {
  const html = binanceDashboardHtml({ nonce: "test-nonce" });
  assert.match(html, /<h1>币安钱包<\/h1>/);
  assert.match(html, /id="execution-status"/);
  assert.match(html, /id="autoApprovalToggle"/);
  assert.match(html, /id="stopButton"/);
  assert.match(html, /class="resume" id="resumeButton"/);
  assert.match(html, /\.bn-controls \.resume\{[^}]*color:var\(--green\);background:var\(--green-soft\)/);
  assert.match(html, /\/api\/snapshot/);
  assert.match(html, /\/api\/auto-approval/);
  assert.match(html, /ENABLE_AUTO_APPROVAL/);
  assert.match(html, /\/api\/wallet-login\/start/);
  assert.match(html, /<script nonce="test-nonce">/);
  assert.match(html, /href="\/dashboard\?wallet=okx"/);
  assert.doesNotMatch(html, /id="signalTicker"|id="nasdaqIndex"|id="assetTrendChart"|id="strategyChoice"|id="wallet-okx"|强信号速览|动作记录|查看币安执行/);
  assert.doesNotMatch(html, /id="walletAssets"|待启用策略|仅保存方案/);
  for (const [, attributes, script] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (script.trim()) assert.doesNotThrow(() => new Script(script), attributes);
  }
});

test("execution summary keeps status inline, separates refresh and shows entry controls only in safety", () => {
  const safety = buildDashboardSafety();
  safety.entry = { ...safety.entry, status: "conditional", label: "授权及开仓控制允许，仍需交易风控" };
  const html = binanceDashboardHtml({ safety });
  const main = html.split("<main>")[1].split("</main>")[0];
  const [summary, panel] = main.split('id="dashboardSafety"');
  const status = summary.match(/<h1>币安钱包<\/h1>\s*<p class="bn-status">(.*?)<\/p>/);
  assert.match(status?.[1] || "", /statusHealthValue.*statusModeValue.*statusWalletValue/);
  assert.doesNotMatch(summary, /bn-chip|statusEntry|授权及开仓控制允许，仍需交易风控/);
  assert.match(panel, /授权及开仓控制允许，仍需交易风控/);
  const controls = summary.match(/<div class="bn-controls">(.*?)<\/div>/)[1];
  assert.match(controls, /id="stopButton".*id="resumeButton"/);
  assert.doesNotMatch(controls, /refreshButton/);
  assert.match(summary, /id="statusHeartbeat".*id="refreshButton"/);
  assert.match(main, /id="estimateMetric" hidden.*id="metricEstimate"/);
  assert.ok(summary.indexOf('id="metricEstimate"') < summary.indexOf('id="nextStep"'));
});
