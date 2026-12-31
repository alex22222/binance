import assert from "node:assert/strict";
import test from "node:test";
import { btcRadarHtml } from "../src/btc-radar-html.mjs";
import { dashboardLoginHtml } from "../src/dashboard-login-html.mjs";
import { fundManagerHtml } from "../src/fund-manager-html.mjs";
import { liveDashboardHtml } from "../src/live-dashboard-html.mjs";
import { SITE_CSS, SITE_NAV, safeReturnPath, siteHeader, themeFromCookie, themeToggleHref } from "../src/site-shell.mjs";
import { personalAssetsHtml } from "../src/personal-assets-html.mjs";
import { strategyLabHtml } from "../src/strategy-lab-html.mjs";
import { tradeReviewHtml } from "../src/trade-review-html.mjs";
import { weeklyResearchHtml } from "../src/weekly-research-html.mjs";

test("the shared header marks only the active page and needs no image", () => {
  const html = siteHeader("/btc-radar", '<span id="slot">x</span>');
  const nav = html.match(/<nav class="site-nav"[^>]*>[\s\S]*?<\/nav>/)[0];
  assert.deepEqual([...nav.matchAll(/<a href="([^"]+)"/g)].map(([, href]) => href), SITE_NAV.map(([href]) => href));
  assert.deepEqual([...html.matchAll(/aria-current="page">([^<]+)</g)].map(([, label]) => label), ["BTC 与收藏"]);
  assert.match(html, /<div class="site-actions"><span id="slot">x<\/span><details class="site-group site-settings">/);
  assert.match(siteHeader("/"), /site-settings/);
  assert.doesNotMatch(html + SITE_CSS, /<img|url\(/);
});

test("light is the default theme, dark stays behind data-theme, and brand hue stays indigo", () => {
  assert.match(SITE_CSS, /:root\{color-scheme:light;/);
  assert.match(SITE_CSS, /:root\[data-theme=dark\]\{color-scheme:dark;/);
  assert.match(SITE_CSS, /--brand:#5266eb/);
  assert.match(SITE_CSS, /:root\[data-theme=dark\]\{[^}]*--brand:#7b8cff/);
  assert.match(SITE_CSS, /--nav-width:1280px/);
  assert.match(SITE_CSS, /--font:ui-sans-serif/);
  assert.doesNotMatch(SITE_CSS, /Inter,/);
  const fixes = SITE_CSS.split("\n").filter((line) => line.includes("body:has("));
  assert.ok(fixes.length >= 10);
  const radar = fixes.find(line => line.includes('[href="/crypto"]'));
  assert.match(radar, /--track:var\(--surface-3\);--warn:var\(--gold\)/);
  for (const line of fixes) {
    assert.match(line, /^html:not\(\[data-theme=dark\]\) body:has\((\.site-nav a\[aria-current\]\[href="\/(?:dashboard|crypto)"\]|form\[action="\/login"\])\)/, line);
  }
});

test("theme helpers read the cookie and build a safe toggle link", () => {
  assert.equal(themeFromCookie(""), "light");
  assert.equal(themeFromCookie("hq-theme=dark"), "dark");
  assert.equal(themeFromCookie("a=1; hq-theme=light; b=2"), "light");
  assert.equal(themeToggleHref("dark", "/crypto"), "/api/theme?set=dark&next=%2Fcrypto");
  assert.equal(themeToggleHref("dark", "/market?period=5d"), "/api/theme?set=dark&next=%2Fmarket%3Fperiod%3D5d");
  assert.equal(themeToggleHref("light", "//evil"), "/api/theme?set=light&next=%2F");
  assert.equal(safeReturnPath("/crypto/desk?shift=2026-11-12T09:00"), "/crypto/desk?shift=2026-11-12T09:00");
  assert.equal(safeReturnPath("https://evil.example/"), "/");
  assert.match(siteHeader("/strategies"), /site-theme"[\s\S]*深色模式</);
  assert.match(siteHeader("/market", "", { returnTo: "/market?period=1d" }), /next=%2Fmarket%3Fperiod%3D1d/);
});

test("navigation leads with market overview and groups the wallet pages in one Chinese dropdown", () => {
  for (const active of ["/", "/dashboard"]) {
    const html = siteHeader(active);
    const links = [...html.matchAll(/<a href="([^"]+)"(?: aria-current="page"| class="[^"]*")*>([^<]+)<\/a>/g)]
      .map(([, href, label]) => [href, label]);
    assert.deepEqual(links.slice(0, 4), [["/market", "市场总览"], ["/assets", "个人资产"], ["/operations", "运行总览"], ["/dashboard", "钱包总览"]], active);
    assert.match(html, /<a href="\/dashboard" aria-current="page">钱包总览<\/a>/, active);
    assert.equal(html.match(/aria-current="page"/g)?.length, 1, active);
  }
  const top = (html) => [...html.split("</nav>")[0].replace(/<div class="site-submenu">[\s\S]*?<\/div>/g, "").matchAll(/<a href="([^"]+)"[^>]*>|<summary>([^<]+)<\/summary>/g)].map(([, href, group]) => href || group);
  assert.deepEqual(top(siteHeader("/assets")), ["/market", "/assets", "/operations", "智能钱包", "数字货币", "头脑风暴", "更多"]);
  const menu = siteHeader("/assets").match(/<details class="site-group"><summary>智能钱包<\/summary><div class="site-submenu">([\s\S]*?)<\/div><\/details>/)[1];
  assert.deepEqual([...menu.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(([, href, label]) => [href, label]),
    [["/dashboard", "钱包总览"], ["/agentic-wallet/okx", "OKX 钱包"], ["/strategies", "策略"], ["/reviews", "复盘"], ["/fund-manager", "基金经理"]]);
  assert.doesNotMatch(menu, /\/operations|运行总览/);
  for (const active of ["/agentic-wallet/okx", "/strategies", "/reviews", "/fund-manager"]) {
    assert.match(siteHeader(active), new RegExp(`<details class="site-group is-current"><summary>智能钱包</summary>[^]*<a href="${active}" aria-current="page">`), active);
  }
  const ops = siteHeader("/operations");
  assert.match(ops, /<a href="\/operations" aria-current="page" class="site-ops">运行总览<\/a>/);
  assert.doesNotMatch(ops, /site-group is-current/);
  assert.match(SITE_CSS, /\.site-nav a\.site-ops\{font-weight:700\}/);
  assert.doesNotMatch(SITE_CSS, /\.site-nav\{[^}]*overflow/);
  const html = siteHeader("/assets");
  assert.match(html, /<a class="site-brand" href="\/"><span class="site-mark" aria-hidden="true">H<\/span><span class="site-name">HQ Capital<\/span><\/a>/);
  assert.doesNotMatch(html, /Agentic Wallet<\/span>/);
  assert.match(html, /site-theme"[\s\S]*深色模式</);
});

test("digital currency groups the combined BTC and favorites page with GMGN", () => {
  const menu = siteHeader("/assets").match(/<details class="site-group"><summary>数字货币<\/summary><div class="site-submenu">([\s\S]*?)<\/div><\/details>/)?.[1];
  assert.ok(menu);
  assert.deepEqual([...menu.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(([, href, label]) => [href, label]),
    [["/crypto", "BTC 与收藏"], ["/crypto/desk", "数字货币投研组"], ["/gmgn/", "GMGN"]]);
  for (const active of ["/crypto", "/crypto/desk", "/gmgn/"]) {
    const html = siteHeader(active);
    assert.match(html, new RegExp(`<details class="site-group is-current"><summary>数字货币</summary>[^]*<a href="${active}" aria-current="page">`), active);
    assert.equal(html.match(/site-group is-current/g)?.length, 1, active);
    assert.equal(html.match(/aria-current="page"/g)?.length, 1, active);
  }
});

test("Poly follow, Polymtrade and MultiEdge open new tabs while internal navigation stays in this tab", () => {
  const html = siteHeader("/assets");
  assert.ok(html.includes('<a href="https://poly.spaceflag.site/future-btc5m-bridge" class="site-external" target="_blank" rel="noopener noreferrer">Poly 跟单 ↗</a>'));
  assert.doesNotMatch(html, /polyhermes\.107-191-42-75\.sslip\.io/);
  assert.equal(html.match(/>Poly 跟单 ↗<\/a>/g)?.length, 1);
  assert.ok(html.includes('<a href="https://polym.trade/perps" class="site-external" target="_blank" rel="noopener noreferrer">Polymtrade ↗</a>'));
  assert.equal(html.match(/>Polymtrade ↗<\/a>/g)?.length, 1);
  assert.ok(html.includes('<a href="https://spaceflag.site/multiedge/" class="site-external" target="_blank" rel="noopener noreferrer">研究工作台 ↗</a>'));
  assert.equal(html.match(/>研究工作台 ↗<\/a>/g)?.length, 1);
  assert.equal(html.match(/target="_blank"/g)?.length, 7);
  const lab = html.match(/<details class="site-group"><summary>头脑风暴<\/summary><div class="site-submenu">([\s\S]*?)<\/div><\/details>/)[1];
  assert.deepEqual([...lab.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)</g)].map(([, href, label]) => [href, label.replace(" ↗", "")]),
    [["https://spaceflag.site/multiedge/#brainstorm", "候选池回测"], ["https://spaceflag.site/multiedge/brainstorm-returns.html", "收益率报告"], ["https://spaceflag.site/multiedge/#candidates", "候选池"], ["https://spaceflag.site/multiedge/#experiments", "指标实验"], ["https://spaceflag.site/multiedge/", "研究工作台"]]);
  assert.match(html, /<a href="\/assets" aria-current="page">个人资产<\/a>/);
  assert.doesNotMatch(html, /<iframe|<script|onclick=|data-token|Authorization/i);
  assert.deepEqual([...html.matchAll(/aria-current="page">([^<]+)</g)].map(([, label]) => label), ["个人资产"]);
});

test("every dashboard page uses the shared shell with the right section highlighted", () => {
  const pages = [
    ["/dashboard", liveDashboardHtml()],
    ["/strategies", strategyLabHtml()],
    ["/reviews", tradeReviewHtml()],
    ["/fund-manager", fundManagerHtml({ date: null })],
    ["/fund-manager", weeklyResearchHtml({ report: null, history: [], lastCompleteId: null })],
    ["/crypto", btcRadarHtml({ nonce: "n" })]
  ];
  for (const [active, html] of pages) {
    assert.equal(html.match(/class="site-header"/g)?.length, 1, active);
    assert.ok(html.includes(SITE_CSS), active);
    assert.match(html, new RegExp(`<a href="${active}" aria-current="page">`), active);
    assert.equal(html.match(/aria-current="page"/g)?.length, 1, active);
  }
  const login = dashboardLoginHtml();
  assert.ok(login.includes(SITE_CSS));
  assert.match(login, /class="site-mark"[^>]*>H</);
  assert.match(login, /HQ Capital/);
  assert.match(login, /<title>登录 · HQ Capital</);
  assert.doesNotMatch(login, /Agentic Wallet/);
  assert.match(strategyLabHtml(), /<title>策略研究 · HQ Capital/);
});

test("live-served pages apply the theme cookie and keep query strings on toggle", () => {
  assert.match(strategyLabHtml({ theme: "dark" }), /<html lang="zh-CN" data-theme="dark">/);
  assert.match(liveDashboardHtml({ theme: "dark" }), /<html lang="zh-CN" data-theme="dark">/);
  assert.match(liveDashboardHtml(), /next=%2Fdashboard%3Fview%3Dexecution/);
  assert.match(tradeReviewHtml({ nonce: "n", theme: "dark", returnTo: "/reviews?period=7d" }), /data-theme="dark"/);
  assert.match(tradeReviewHtml({ nonce: "n", returnTo: "/reviews?period=7d" }), /next=%2Freviews%3Fperiod%3D7d/);
  assert.match(btcRadarHtml({ nonce: "n", theme: "dark" }), /data-theme="dark"/);
  assert.match(btcRadarHtml({ nonce: "n" }), /next=%2Fbtc-radar%3Fview%3Ddetail/);
  assert.match(weeklyResearchHtml({ report: null, history: [], lastCompleteId: null }, { theme: "dark", returnTo: "/weekly-strategy?week=2026-09-07" }), /data-theme="dark"/);
  assert.match(weeklyResearchHtml({ report: null, history: [], lastCompleteId: null }, { returnTo: "/weekly-strategy?week=2026-09-07" }), /next=%2Fweekly-strategy%3Fweek%3D2026-09-07/);
  assert.match(fundManagerHtml({ date: null, theme: "dark" }), /data-theme="dark"/);
  assert.match(fundManagerHtml({ date: null }), /site-theme/);
});

test("every page keeps the same gear menu beside its own actions", () => {
  const menu = (html) => html.match(/<details class="site-group site-settings">[\s\S]*?<\/details>/)[0].replace(/href="\/api\/theme\?[^"]+"/, 'href="/api/theme"');
  const labels = (html) => [...menu(html).matchAll(/>([^<]+)</g)].map(([, label]) => label);
  const expected = ["导入资产", "只读同步", "自动更新", "固定支出", "结单密码", "导出备份", "深色模式", "退出登录"];
  const canonical = menu(siteHeader("/market"));
  for (const active of ["/", "/market", "/assets", "/crypto", "/dashboard", "/agentic-wallet/okx", "/strategies", "/reviews", "/fund-manager", "/operations"]) {
    const html = siteHeader(active);
    assert.equal(menu(html), canonical, active);
    assert.deepEqual(labels(html), expected, active);
    assert.match(html, /<summary aria-label="设置">/);
    assert.match(html, /href="\/assets\?settings=logout"/);
    assert.doesNotMatch(html, /<form|type="submit"|<script|onclick=/);
  }
  const owned = siteHeader("/assets", '<button id="asset-actions">资产操作</button>');
  assert.match(owned, /<div class="site-actions"><button id="asset-actions">资产操作<\/button><details class="site-group site-settings">/);
  assert.equal(menu(owned), canonical);
  assert.equal(menu(liveDashboardHtml()), canonical);
  assert.equal(menu(strategyLabHtml()), canonical);
  assert.equal(menu(personalAssetsHtml({ nonce: "n" })), canonical);
});
