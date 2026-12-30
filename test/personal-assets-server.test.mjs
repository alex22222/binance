import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { emptyPortfolio, PLATFORMS } from "../src/personal-assets-core.mjs";
import { dashboardLoginLocation } from "../src/dashboard-navigation.mjs";

import { fixedExpensesHtml } from "../src/personal-assets-html.mjs";

test("monthly budget chart shows the whole ledger, excludes unbudgeted and inactive costs, and links to category details", () => {
  const items = [
    { id: "food", name: "咖啡样例", category: "餐饮美食", amount: 90000, cycle: "variable", currency: "CNY", status: "active" },
    { id: "house", name: "物业样例", category: "居住", amount: 360000, cycle: "yearly", currency: "CNY", status: "active" },
    { id: "car", name: "待确认样例", category: "爱车养车", amount: 250000, cycle: "monthly", currency: "CNY", status: "pending" },
    { id: "phone", name: "已停用样例", category: "通讯物流", amount: 50000, cycle: "monthly", currency: "CNY", status: "paused" },
    { id: "unknown", name: "未设预算样例", category: "其他", amount: null, cycle: "monthly", currency: "CNY", status: "active" },
  ];
  const month = "2026-12";
  const ledger = { items, payments: { [month]: { car: { amount: 8000, currency: "CNY" } } } };
  const html = fixedExpensesHtml({ month, ledger, category: "餐饮美食" });
  const chart = html.slice(html.indexOf('<section id="expense-breakdown"'), html.indexOf('<section class="expense-panel expense-table"'));
  assert.match(chart, /月均预算构成/);
  assert.match(chart, /餐饮美食[\s\S]*?¥900\.00[\s\S]*?75\.0%[\s\S]*?住房缴费[\s\S]*?¥300\.00[\s\S]*?25\.0%/);
  assert.doesNotMatch(chart, /爱车养车|通讯物流|其他|¥80\.00/);
  assert.match(chart, /<rect width="75\.0000%"/);
  assert.match(chart, new RegExp(`month=2026-12&amp;category=${encodeURIComponent("餐饮美食")}#expense-breakdown" aria-current="true"`));
  assert.match(html, /¥1,200\.00/);
  assert.match(html, /¥80\.00/);
  assert.match(html, /餐饮美食明细/);
  assert.doesNotMatch(html, /物业样例/);
  const empty = fixedExpensesHtml({ month, ledger: { items: [], payments: {} } });
  assert.match(empty, /目前没有大于零的月均预算/);
  assert.doesNotMatch(empty, /<ul class="expense-chart-list">/);
});

test("personal assets share Dashboard authentication and persist isolated reviewed valuations", async () => {
  const directory = await mkdtemp(join(tmpdir(), "binance-personal-assets-api-"));
  const sentinel = join(directory, "bot-state.json");
  await writeFile(sentinel, '{"position":"untouched"}\n');
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
  const storedPortfolio = emptyPortfolio();
  storedPortfolio.rates.USD = { value: 2, date, note: "旧手工合成汇率" };
  const statePath = join(directory, "personal-assets.json");
  await writeFile(statePath, JSON.stringify({ schemaVersion: 1, revision: 0, updatedAt: null, portfolio: storedPortfolio, snapshots: [] }));
  const port = 41877;
  const origin = `http://127.0.0.1:${port}`;
  const headers = { Authorization: `Basic ${Buffer.from("asset-tester:local-test-password").toString("base64")}` };
  const child = spawn(process.execPath, ["scripts/serve-live-dashboard.mjs"], {
    cwd: resolve("."),
    env: { ...process.env, DASHBOARD_PORT: String(port), PERSONAL_ASSETS_DIR: directory,
      DASHBOARD_USERNAME: "asset-tester", DASHBOARD_PASSWORD: "local-test-password",
      DASHBOARD_PUBLIC_ORIGIN: "https://assets.example.com", DASHBOARD_MARKET_INDEX_DISABLED: "1",
      DASHBOARD_STOCK_MARKET_DISABLED: "1", DASHBOARD_WALLET_BALANCE_DISABLED: "1", PERSONAL_ASSETS_FX_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try { ready = (await fetch(`${origin}/health`, { headers })).ok; } catch {}
      if (ready) break;
      await new Promise((done) => setTimeout(done, 30));
    }
    assert.equal(ready, true, stderr);
    const entry = await fetch(`${origin}/assets?view=overview`, { redirect: "manual" });
    assert.equal(entry.status, 303);
    assert.equal(entry.headers.get("location"), dashboardLoginLocation("/assets?view=overview"));
    for (const path of ["/api/assets/funds/configure", "/api/assets", "/api/assets/rates/refresh", "/api/assets/sync", "/api/assets/sync/futu/callback", "/api/assets/ai", "/api/assets/ai/review", "/api/assets/ai/configure", "/api/assets/statement-passwords", "/assets/app.mjs", "/assets/core.mjs", "/assets/ocr/worker.min.js"]) {
      assert.equal((await fetch(origin + path)).status, 401, path);
    }
    const ledgerUrl = `${origin}/assets?settings=fixed-expenses&month=2026-12`;
    const signedOutLedger = await fetch(ledgerUrl, { redirect: "manual" });
    assert.equal(signedOutLedger.status, 303);
    assert.equal(signedOutLedger.headers.get("location"), dashboardLoginLocation("/assets?settings=fixed-expenses&month=2026-12"));
    assert.doesNotMatch(await signedOutLedger.text(), /固定支出|ClashX/);
    const signedOutWrite = await fetch(ledgerUrl, { method: "POST", body: new URLSearchParams({ action: "item" }), redirect: "manual" });
    assert.equal(signedOutWrite.status, 401);
    const form = { action: "item", name: "ClashX <Pro>", category: "通讯物流", currency: "CNY", cycle: "yearly", status: "active", amount: "1100", note: "按年" };
    const post = (params, selectedOrigin = origin, target = ledgerUrl) => fetch(target, {
      method: "POST", headers: { ...headers, ...(selectedOrigin ? { Origin: selectedOrigin } : {}) },
      body: new URLSearchParams(params), redirect: "manual"
    });
    assert.equal((await post(form, "https://outside.example")).status, 403);
    assert.equal((await post(form, "null")).status, 403);
    assert.equal((await post(form, "")).status, 403);
    assert.equal((await post({ ...form, amount: "-1" })).status, 400);
    assert.equal((await post(form)).status, 303);
    assert.equal((await post({ ...form, name: "水电煤", category: "住房缴费", cycle: "variable", amount: "" })).status, 303);
    assert.equal((await post({ ...form, name: "Kimi", status: "pending", amount: "199", cycle: "monthly" })).status, 303);
    const ledgerFile = join(directory, "fixed-expenses.json");
    const ledger = JSON.parse(await readFile(ledgerFile, "utf8"));
    assert.equal((await stat(ledgerFile)).mode & 0o777, 0o600);
    assert.deepEqual(ledger.items.map((item) => item.amount), [110000, null, 19900]);
    const [clash, utilities] = ledger.items;
    const pageLedger = await fetch(ledgerUrl, { headers });
    assert.equal(pageLedger.headers.get("cache-control"), "private, no-store");
    const ledgerHtml = await pageLedger.text();
    assert.match(ledgerHtml, /<meta name="referrer" content="same-origin">/);
    assert.match(ledgerHtml, /ClashX &lt;Pro&gt;/);
    assert.doesNotMatch(ledgerHtml, /ClashX <Pro>/);
    assert.match(ledgerHtml, /¥91\.67/);
    assert.match(ledgerHtml, /尚未记录/);
    assert.match(ledgerHtml, /<th scope="col">类别<\/th>/);
    assert.match(ledgerHtml, /class="expense-category"><svg[^>]+aria-hidden="true"[^>]+><path[^>]+\/><\/svg><span>通讯物流<\/span>/);
    assert.match(ledgerHtml, /expense-kpi-icon is-paid/);
    assert.match(ledgerHtml, /expense-heading/);
    const filtered = await (await fetch(ledgerUrl + "&category=" + encodeURIComponent("住房缴费"), { headers })).text();
    assert.match(filtered, /水电煤/);
    assert.doesNotMatch(filtered, /ClashX/);
    assert.match(filtered, /全账本月均预算/);
    assert.match(filtered, /¥91\.67/);
    assert.equal((await post({ action: "category", id: clash.id, category: "伪造" })).status, 400);
    assert.equal((await post({ action: "category", id: clash.id, category: "AI 与数字订阅" })).status, 303);
    assert.deepEqual(JSON.parse(await readFile(ledgerFile, "utf8")).items[0], { ...clash, category: "AI 与数字订阅" });

    assert.equal((await post({ action: "payment", id: utilities.id, paid: "188.95", paidCurrency: "CNY" })).status, 303);
    assert.equal((await post({ action: "payment", id: clash.id, paid: "6.85", paidCurrency: "USD" })).status, 303);
    assert.match(await (await fetch(ledgerUrl, { headers })).text(), /¥234\.90/);
    assert.match(await (await fetch(ledgerUrl.replace("2026-12", "2027-01"), { headers })).text(), /尚未记录/);
    assert.equal((await post({ ...form, id: utilities.id, name: "水电煤", category: "住房缴费", cycle: "variable", amount: "", currency: "USD" })).status, 303);
    assert.match(await (await fetch(ledgerUrl, { headers })).text(), /¥234\.90/);
    assert.equal((await post({ action: "payment", id: utilities.id, paid: "", paidCurrency: "CNY" })).status, 303);
    const storedPayments = JSON.parse(await readFile(ledgerFile, "utf8")).payments["2026-12"];
    assert.equal(storedPayments[utilities.id], undefined);
    assert.deepEqual(storedPayments[clash.id], { amount: 685, currency: "USD", cnyAmount: 4595, fx: { rate: 6.7079, date: "2026-12-02" } });
    const page = await fetch(`${origin}/assets`, { headers });
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.match(page.headers.get("content-security-policy"), /worker-src 'self' blob:/);
    assert.match(page.headers.get("content-security-policy"), /wasm-unsafe-eval/);
    const html = await page.text();
    assert.match(html, /href="\/assets" aria-current="page"/);
    const landing = await fetch(`${origin}/`, { headers, redirect: "manual" });
    assert.equal(landing.status, 200);
    assert.match(await landing.text(), /资本市场温度/);
    assert.equal(landing.headers.get("cache-control"), "no-store");
    for (const userAgent of [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Lark/7.30.0 LarkLocale/zh_CN ChannelName/Feishu",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Feishu/7.30.0 Chrome/120.0 Safari/537.36"
    ]) {
      const fromFeishu = await fetch(`${origin}/`, { headers: { ...headers, "User-Agent": userAgent }, redirect: "manual" });
      assert.equal(fromFeishu.status, 200);
      assert.match(await fromFeishu.text(), /资本市场温度/, userAgent);
    }
    const fromSafari = await fetch(`${origin}/`, { headers: { ...headers, "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" }, redirect: "manual" });
    assert.equal(fromSafari.status, 200);
    assert.match(await fromSafari.text(), /资本市场温度/);
    for (const path of ["/dashboard", "/dashboard/"]) {
      const dashboard = await fetch(origin + path, { headers, redirect: "manual" });
      assert.equal(dashboard.status, 200, path);
      assert.equal(dashboard.headers.get("cache-control"), "no-store", path);
      const dashboardHtml = await dashboard.text();
      assert.match(dashboardHtml, /<summary>智能钱包<\/summary><div class="site-submenu"><a href="\/dashboard" aria-current="page">钱包总览<\/a>/, path);
      assert.match(dashboardHtml, /id="wallet-okx"/, path);
    }
    for (const path of ["/dashboard", "/dashboard/"]) {
      const anonymous = await fetch(origin + path, { redirect: "manual" });
      assert.equal(anonymous.status, 303, path);
      assert.equal(anonymous.headers.get("location"), dashboardLoginLocation(path), path);
    }
    assert.match(html, /个人资产/);
    assert.match(html, /\/assets\/app\.mjs/);
    const core = await fetch(`${origin}/assets/core.mjs`, { headers });
    assert.equal(core.status, 200);
    assert.match(await core.text(), /export function summarize/);
    const model = await fetch(`${origin}/assets/ocr/lang/chi_sim.traineddata.gz`, { headers });
    assert.equal(model.status, 200);
    assert.equal(model.headers.get("x-content-type-options"), "nosniff");
    await model.arrayBuffer();
    assert.equal((await fetch(`${origin}/assets/ocr/config.json`, { headers })).status, 404);
    const initial = await (await fetch(`${origin}/api/assets`, { headers })).json();
    assert.equal(initial.fx.mode, "automatic");
    assert.equal(initial.fx.status, "unavailable");
    assert.equal(initial.sync.providers.polymarket.connected, false);
    assert.equal(initial.sync.providers.polymarket.targetAccountId, null);
    assert.equal("preview" in initial.sync.providers.okx, false);
    assert.equal("accounts" in initial.sync.providers.futu, false);
    assert.equal("selectedAccountId" in initial.sync.providers.futu, false);
    assert.equal("wallets" in initial.sync.providers.okxweb3, false);
    assert.equal("wallets" in initial.sync.providers.tokenpocket, false);
    for(const provider of ["binanceagentic","okxagentic"]){assert.equal(initial.sync.providers[provider].connected,false);assert.equal("wallets" in initial.sync.providers[provider],false);assert.equal("credentialRef" in initial.sync.providers[provider],false);}
    assert.equal(initial.sync.developerCredentialsAvailable,false);
    assert.deepEqual(Object.keys(initial.portfolio.rates), ["CNY"]);
    assert.deepEqual(initial.funds, { status: "available", bindings: [] });
    for (const extra of [{}, { Origin: "https://attacker.example" }]) assert.equal((await fetch(`${origin}/api/assets/funds/configure`, { method: "POST", headers: { ...headers, "Content-Type": "application/json", ...extra }, body: "{}" })).status, 403);
    assert.equal((await fetch(`${origin}/api/assets/funds/configure`, { method: "POST", headers: { ...headers, Origin: origin, "Content-Type": "application/json" }, body: "{}" })).status, 400);
    const beforeRefresh = await readFile(statePath, "utf8");
    const refreshPage = "/assets?settings=refresh-schedule";
    assert.equal((await fetch(origin + refreshPage, { redirect: "manual" })).headers.get("location"), dashboardLoginLocation(refreshPage));
    const refreshResponse = await fetch(origin + refreshPage, { headers });
    assert.equal(refreshResponse.status, 200); assert.equal(refreshResponse.headers.get("cache-control"), "no-store");
    const refreshHtml = await refreshResponse.text(); assert.match(refreshHtml, /type="time"/);
    const refreshNonce = refreshResponse.headers.get("content-security-policy").match(/'nonce-([^']+)'/)[1];
    assert.ok(refreshHtml.includes(`<script nonce="${refreshNonce}">`));
    assert.doesNotMatch(refreshHtml, /\/assets\/app.mjs|\/api\/assets\/ai/);
    const refreshApi = `${origin}/api/assets/refresh-schedule`;
    assert.equal((await fetch(refreshApi)).status, 401);
    const refreshPost = (body, extra = {}) => fetch(refreshApi, { method: "POST", headers: { ...headers, Origin: origin, "Content-Type": "application/json", ...extra }, body: JSON.stringify(body) });
    for (const extra of [{ Origin: "" }, { Origin: "https://attacker.example" }]) assert.equal((await refreshPost({ time: "07:00" }, extra)).status, 403);
    for (const body of [{}, { time: "24:00" }, { time: "07:00", lastAttemptAt: null }]) assert.equal((await refreshPost(body)).status, 400);
    const refreshSave = await refreshPost({ time: "08:15" }); assert.equal(refreshSave.status, 200);
    assert.equal((await refreshSave.json()).time, "08:15");
    assert.equal((await (await fetch(`${origin}/api/assets`, { headers })).json()).refreshSchedule.time, "08:15");
    assert.equal((await (await fetch(`${origin}/api/assets/sync`, { headers })).json()).schedule, "北京时间每天 08:15");
    assert.equal((await stat(join(directory, "personal-assets-refresh.json"))).mode & 0o777, 0o600);
    assert.equal(await readFile(statePath, "utf8"), beforeRefresh);
    const passwordPage = "/assets?settings=statement-passwords";
    assert.equal((await fetch(origin + passwordPage, { redirect: "manual" })).headers.get("location"), dashboardLoginLocation(passwordPage));
    const passwordResponse = await fetch(origin + passwordPage, { headers });
    assert.equal(passwordResponse.status, 200);
    assert.equal(passwordResponse.headers.get("cache-control"), "no-store");
    const passwordHtml = await passwordResponse.text();
    assert.match(html, /<details class="site-group site-settings">[\s\S]*?<a class="site-settings-item" href="\/assets\?settings=statement-passwords"/);
    assert.match(passwordHtml, /盈立香港[\s\S]*盈立新加坡/);
    assert.match(passwordHtml, /type="password"/);
    assert.doesNotMatch(passwordHtml, /\/assets\/app\.mjs|\/api\/assets\/ai/);
    const nonce = passwordResponse.headers.get("content-security-policy").match(/'nonce-([^']+)'/)[1];
    assert.ok(passwordHtml.includes(`<script nonce="${nonce}">`));
    const passwordApi = `${origin}/api/assets/statement-passwords`;
    const passwordPost = (body, extra = {}) => fetch(passwordApi, { method: "POST", headers: { ...headers, "Content-Type": "application/json", Origin: origin, ...extra }, body: JSON.stringify(body) });
    assert.equal((await fetch(passwordApi, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}" })).status, 401);
    for (const extra of [{ Origin: "" }, { Origin: "https://attacker.example" }]) assert.equal((await passwordPost({ provider: "usmart-hk", password: "synthetic statement password" }, extra)).status, 403);
    assert.equal((await passwordPost({ provider: "usmart-hk", password: "synthetic statement password", apiKey: "unrelated" })).status, 400);
    const savedPassword = await passwordPost({ provider: "usmart-hk", password: "synthetic statement password" });
    assert.equal(savedPassword.status, 200);
    const passwordStatus = await savedPassword.text();
    assert.equal(JSON.parse(passwordStatus).providers["usmart-hk"].configured, true);
    assert.doesNotMatch(passwordStatus, /synthetic statement password|"password"/);
    const configPath = join(directory, "personal-assets-statement-passwords.json");
    assert.equal((await stat(configPath)).mode & 0o777, 0o600);
    assert.match(await readFile(configPath, "utf8"), /synthetic statement password/);
    assert.doesNotMatch(await (await fetch(`${origin}/api/assets`, { headers })).text(), /synthetic statement password|statement-passwords/);
    assert.equal((await fetch(`${origin}/state/personal-assets-statement-passwords.json`, { headers })).status, 404);
    assert.equal((await fetch(passwordApi, { method: "PUT", headers })).status, 405);
    assert.equal((await passwordPost({ provider: "usmart-hk", clear: true })).status, 200);
    assert.equal((await (await fetch(passwordApi, { headers })).json()).providers["usmart-hk"].configured, false);
    assert.doesNotMatch(await readFile(configPath, "utf8"), /synthetic statement password/);
    assert.equal(await readFile(statePath, "utf8"), beforeRefresh);
    for (const [path, method] of [["/api/assets/ai", "GET"], ["/api/assets/ai/review", "POST"], ["/api/assets/ai/configure", "POST"]]) {
      assert.equal((await fetch(`${origin}${path}`, { method })).status, 401);
      const disabled = await fetch(`${origin}${path}`, { method, headers: { ...headers, Origin: origin, "Content-Type": "application/json" }, ...(method === "POST" ? { body: "{}" } : {}) });
      assert.equal(disabled.status, 410);
      assert.match((await disabled.json()).error, /AI 资产点评已停用/);
    }
    assert.equal(await readFile(statePath,"utf8"),beforeRefresh);

    for (const extra of [{}, { Origin: "https://attacker.example" }]) {
      assert.equal((await fetch(`${origin}/api/assets/rates/refresh`, { method: "POST", headers: { ...headers, "Content-Type": "application/json", ...extra }, body: "{}" })).status, 403);
    }
    const refreshed = await fetch(`${origin}/api/assets/rates/refresh`, { method: "POST", headers: { ...headers, Origin: origin, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(refreshed.status, 200);
    const refreshState = await refreshed.json();
    assert.equal(refreshState.revision, 0);
    assert.equal(refreshState.fx.status, "unavailable");
    assert.equal(await readFile(statePath, "utf8"), beforeRefresh);
    const sync = await fetch(`${origin}/api/assets/sync`, { headers });
    assert.equal(sync.headers.get("cache-control"), "no-store");
    assert.equal((await sync.json()).providers.okx.connected, false);
    for (const provider of ["okx", "futu", "polymarket", "future", "okxweb3", "tokenpocket", "binanceagentic", "okxagentic"]) {
      for (const action of ["bind", "connect", "authorize", "preview", "apply", "disconnect"]) {
        const path = `/api/assets/sync/${provider}/${action}`;
        assert.equal((await fetch(origin + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: "{}" })).status, 401);
        assert.equal((await fetch(origin + path, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}" })).status, 403);
        assert.equal((await fetch(origin + path, { method: "POST", headers: { ...headers, Origin: "https://attacker.example", "Content-Type": "application/json" }, body: "{}" })).status, 403);
      }
    }
    const invalidKey = await fetch(`${origin}/api/assets/sync/okx/connect`, { method: "POST", headers: { ...headers, Origin: origin, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(invalidKey.status, 400);
    const invalidAddress = await fetch(`${origin}/api/assets/sync/polymarket/connect`, { method: "POST", headers: { ...headers, Origin: origin, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(invalidAddress.status, 400);
    const targetAccountId = initial.portfolio.accounts.find((account) => account.platform === "TokenPocket").id;
    const wallets = [{ chainIndex: "137", address: `0x${"ab".repeat(20)}` }];
    const bind = (body) => fetch(`${origin}/api/assets/sync/tokenpocket/bind`, { method: "POST", headers: { ...headers, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await bind({ targetAccountId, wallets, apiKey: "not-allowed-on-bind" })).status, 400);
    const binding = await bind({ targetAccountId, wallets });
    assert.equal(binding.status, 200);
    const bound = (await binding.json()).providers.tokenpocket;
    assert.deepEqual(bound.wallets, wallets);
    assert.equal(bound.connected, false);
    assert.equal(bound.enabled, false);
    assert.equal(await readFile(statePath, "utf8"), beforeRefresh);
    assert.doesNotMatch(await readFile(join(directory, "personal-assets-sync.json"), "utf8"), /not-allowed-on-bind|credentials/);
    const assetSummary = (await (await fetch(`${origin}/api/assets`, { headers })).json()).sync.providers.tokenpocket;
    assert.equal(assetSummary.targetAccountId, targetAccountId);
    assert.equal("wallets" in assetSummary, false);
    const privateStatus = await (await fetch(`${origin}/api/assets/sync`, { headers })).json();
    assert.deepEqual(privateStatus.providers.tokenpocket.wallets, wallets);
    const noDeveloper = await fetch(`${origin}/api/assets/sync/tokenpocket/connect`, { method: "POST", headers: { ...headers, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ targetAccountId }) });
    assert.equal(noDeveloper.status, 400);
    assert.equal((await fetch(`${origin}/api/assets/sync/okx/bind`, { method: "POST", headers: { ...headers, Origin: origin, "Content-Type": "application/json" }, body: "{}" })).status, 404);
    assert.equal((await fetch(`${origin}/state/personal-assets-sync.json`, { headers })).status, 404);
    const invalidCallback = await fetch(`${origin}/api/assets/sync/futu/callback?code=synthetic&state=wrong`, { headers, redirect: "manual" });
    assert.equal(invalidCallback.status, 303);
    assert.equal(invalidCallback.headers.get("location"), "/assets?sync=futu-error");
    assert.equal(invalidCallback.headers.get("referrer-policy"), "no-referrer");
    const accountRetry = "/api/assets/sync/futu/accounts";
    assert.equal((await fetch(origin + accountRetry, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}" })).status, 401);
    assert.equal((await fetch(origin + accountRetry, { method: "POST", headers: { ...headers, Origin: "https://attacker.example", "Content-Type": "application/json" }, body: "{}" })).status, 403);
    assert.equal((await fetch(origin + accountRetry, { method: "POST", headers: { ...headers, Origin: origin, "Content-Type": "application/json" }, body: "{}" })).status, 400);
    assert.equal(initial.revision, 0);
    assert.deepEqual(initial.portfolio.entries, []);
    assert.equal(initial.portfolio.accounts.length, PLATFORMS.length);
    const portfolio = initial.portfolio;
    portfolio.rates.USD = { value: 999, date, note: "客户端缓存不应入账" };
    portfolio.entries = [{ id: "test-entry", accountId: portfolio.accounts[0].id, kind: "total", name: "合成测试估值", category: "基金", currency: "CNY", amount: 100, asOf: date, source: "manual" }];
    async function put(body, extra = {}) {
      return fetch(`${origin}/api/assets`, { method: "PUT", headers: { ...headers, "Content-Type": "application/json", Origin: origin, ...extra }, body: typeof body === "string" ? body : JSON.stringify(body) });
    }
    assert.equal((await put({ portfolio, revision: 0 }, { Origin: "https://attacker.example" })).status, 403);
    const withoutOrigin = await fetch(`${origin}/api/assets`, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ portfolio, revision: 0 }) });
    assert.equal(withoutOrigin.status, 403);
    assert.equal((await put("not JSON")).status, 400);
    assert.equal((await put({ portfolio, revision: 0 }, { "Content-Type": "text/plain" })).status, 415);
    assert.equal((await put("x".repeat(1_500_001))).status, 413);
    const saved = await put({ portfolio, revision: 0 });
    assert.equal(saved.status, 200);
    const savedState = await saved.json();
    assert.equal(savedState.revision, 1);
    assert.equal(savedState.fx.status, "unavailable");
    assert.deepEqual(Object.keys(savedState.portfolio.rates), ["CNY"]);
    assert.deepEqual(JSON.parse(await readFile(statePath, "utf8")).portfolio.rates.USD, storedPortfolio.rates.USD);
    assert.equal((await put({ portfolio, revision: 0 })).status, 409);
    const latest = await (await fetch(`${origin}/api/assets`, { headers })).json();
    assert.equal(latest.portfolio.entries[0].amount, 100);
    const invalid = structuredClone(portfolio); invalid.entries[0].amount = -1;
    assert.equal((await put({ portfolio: invalid, revision: 1 })).status, 400);
    const snapshots = () => fetch(`${origin}/api/assets/snapshots`, { method: "POST", headers: { ...headers, "Content-Type": "application/json", Origin: origin }, body: '{"revision":1}' });
    const firstSnapshot = await snapshots();
    assert.equal(firstSnapshot.status, 200);
    const first = await firstSnapshot.json();
    assert.equal(first.snapshots[0].total, 100);
    assert.match(first.snapshots[0].valuationId, /^[a-f0-9]{64}$/);
    const snapshot = JSON.parse(await readFile(join(directory, "personal-assets-snapshots", `${first.snapshots[0].id}.json`), "utf8"));
    assert.equal(snapshot.fx.status, "unavailable");
    assert.deepEqual(Object.keys(snapshot.portfolio.rates), ["CNY"]);
    assert.equal("portfolio" in first.snapshots[0], false);
    assert.equal((await (await snapshots()).json()).snapshots[0].id, first.snapshots[0].id);
    const comparisonUrl = `${origin}/api/assets/snapshots/compare?from=${first.snapshots[0].id}&to=${first.snapshots[0].id}`;
    const beforeComparison = await readFile(statePath, "utf8");
    assert.equal((await fetch(comparisonUrl)).status, 401);
    const comparisonResponse = await fetch(comparisonUrl, { headers });
    assert.equal(comparisonResponse.status, 200);
    assert.equal(comparisonResponse.headers.get("cache-control"), "no-store");
    const comparison = await comparisonResponse.json();
    assert.equal(comparison.change, 0);
    assert.equal(comparison.rows[0].before, 100);
    assert.equal(comparison.rows[0].after, 100);
    assert.equal(comparison.rows[0].status, "未变化");
    assert.equal((await fetch(`${origin}/api/assets/snapshots/compare?from=../../personal-assets`, { headers })).status, 400);
    assert.equal((await fetch(comparisonUrl, { headers, method: "POST" })).status, 405);
    assert.equal(await readFile(statePath, "utf8"), beforeComparison);
    const beforeBadSync = await readFile(statePath, "utf8");
    await writeFile(join(directory, "personal-assets-sync.json"), "{", { mode: 0o600 });
    const withoutSync = await fetch(`${origin}/api/assets`, { headers });
    assert.equal(withoutSync.status, 200);
    const retained = await withoutSync.json();
    assert.equal(retained.portfolio.entries[0].amount, 100);
    assert.equal(retained.sync.status, "unavailable");
    assert.match(retained.sync.error, /同步状态暂不可用/);
    assert.deepEqual(retained.sync.providers, {});
    assert.equal((await fetch(`${origin}/api/assets/sync`, { headers })).status, 500);
    assert.equal(await readFile(statePath, "utf8"), beforeBadSync);
    assert.equal(await readFile(sentinel, "utf8"), '{"position":"untouched"}\n');
  } finally {
    child.kill("SIGTERM");
    if (child.exitCode === null) await new Promise((done) => child.once("exit", done));
  }
});
