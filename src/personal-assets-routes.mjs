import { readAssetFundStatus, configureAssetFund } from "./personal-assets-funds.mjs";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { personalAssetsHtml, statementPasswordsHtml, refreshScheduleHtml, operationsHtml, fixedExpensesHtml, expenseCategories, expenseUsdCny } from "./personal-assets-html.mjs";
import { readPersonalAssets, savePersonalAssets, createPersonalAssetsSnapshot, readPersonalAssetsComparison, readStatementPasswordStatus, configureStatementPassword, readAssetRefreshSchedule, configureAssetRefreshSchedule } from "./personal-assets.mjs";
import { valuePersonalAssetState } from "./personal-assets-fx.mjs";
import { readAssetSyncStatus, performAssetSyncAction, completeFutuAuthorization } from "./personal-assets-sync.mjs";
import { loadCryptoWatch } from "./crypto-watch.mjs";
import { MACRO_ASSETS, loadMarketOverview } from "./market-overview.mjs";
import { loadLandingReports, marketOverviewHtml } from "./market-overview-html.mjs";
import { loadBtcRadarView } from "./btc-radar.mjs";
import { digitalCurrencyHtml } from "./digital-currency-html.mjs";
import { loadOkxDeskLedger, syncOkxDeskStore } from "./okx-desk-ledger.mjs";
import { okxDeskHtml } from "./okx-desk-html.mjs";
import { loadOkxAgenticStatus, projectOkxAgenticAssets } from "./okx-agentic-status.mjs";
import { okxAgenticHtml } from "./okx-agentic-html.mjs";
import { projectAgenticWallets, readWalletPreferences, saveWalletPreference } from "./agentic-wallet-overview.mjs";
import { agenticWalletHtml } from "./agentic-wallet-html.mjs";
import { readDashboardSafety, safetyStatusHtml, safetyRenewal } from "./dashboard-safety.mjs";
import { liveDashboardHtml } from "./live-dashboard-html.mjs";
import { THEME_COOKIE, safeReturnPath, themeFromCookie } from "./site-shell.mjs";

const sourceFile = (name) => fileURLToPath(new URL(name, import.meta.url));
const files = new Map([
  ["/assets/app.mjs", { path: sourceFile("personal-assets-client.mjs"), type: "text/javascript; charset=utf-8" }],
  ["/assets/core.mjs", { path: sourceFile("personal-assets-core.mjs"), type: "text/javascript; charset=utf-8" }]
]);
for (const name of ["dashboard-navigation.mjs", "personal-assets-insights.mjs"]) files.set(`/assets/${name}`, { path: sourceFile(name), type: "text/javascript; charset=utf-8" });
for (const name of [
  "tesseract.min.js", "tesseract.min.js.LICENSE.txt", "worker.min.js", "worker.min.js.LICENSE.txt", "NOTICE.txt",
  "core/LICENSE", "core/tesseract-core-lstm.wasm.js", "core/tesseract-core-simd-lstm.wasm.js", "core/tesseract-core-relaxedsimd-lstm.wasm.js",
  "lang/eng.traineddata.gz", "lang/chi_sim.traineddata.gz", "lang/chi_tra.traineddata.gz"
]) {
  files.set(`/assets/ocr/${name}`, {
    path: sourceFile(`../assets/personal-assets/ocr/${name}`),
    type: name.endsWith(".js") ? "text/javascript; charset=utf-8" : name.endsWith(".gz") ? "application/gzip" : "text/plain; charset=utf-8"
  });
}

function requestError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

function json(response, data, status = 200) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(data));
}

function sessionBinding(request) {
  const session = String(request.headers.cookie || "").split(";").map((part) => part.trim()).find((part) => part.startsWith("dashboard_session="));
  return session || request.headers.authorization || "";
}

async function assetView(state, options) {
  const [valued, sync, refreshSchedule] = await Promise.all([valuePersonalAssetState(state, options), readAssetSyncStatus({ stateDir: options.stateDir }).catch(() => ({
    status: "unavailable", error: "同步状态暂不可用，请检查同步配置；已保存资产仍可查看。", providers: {},
  })), readAssetRefreshSchedule({ stateDir: options.stateDir }).catch(() => ({ status: "unavailable" }))]);
  const funds = await readAssetFundStatus({ stateDir: options.stateDir, state }).catch(() => ({ status: "unavailable", bindings: [] }));
  return { ...valued, funds, refreshSchedule, sync: { ...sync, providers: Object.fromEntries(Object.entries(sync.providers).map(([name, details]) => {
    const { preview, accounts, selectedAccountId, wallets, ...summary } = details;
    return [name, summary];
  })) } };
}

async function readAssetBody(request) {
  if (!String(request.headers["content-type"] || "").startsWith("application/json")) {
    throw requestError("请使用 JSON 格式提交资产。", 415);
  }
  const body = await new Promise((resolve, reject) => {
    let chunks = [];
    let size = 0;
    let oversized = false;
    request.on("data", (chunk) => {
      if (oversized) return;
      size += chunk.length;
      if (size > 1_500_000) {
        oversized = true;
        chunks = [];
        reject(requestError("资产数据过大，请减少本次记录数量。", 413));
      } else chunks.push(chunk);
    });
    request.once("end", () => { if (!oversized) resolve(Buffer.concat(chunks).toString("utf8")); });
    request.once("error", reject);
  });
  try {
    const data = JSON.parse(body);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw requestError("无法读取资产数据，请检查格式。", 400);
  }
}

const expensePath = "fixed-expenses.json";
const expenseId = /^[a-z0-9-]{1,48}$/;
const expenseMonth = /^(20[0-9]{2})-(0[1-9]|1[0-2])$/;
const expenseCurrency = (value) => value === "USD" || value === "CNY";
function thisExpenseMonth() {
  const values = new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit" }).formatToParts();
  return values.find(({ type }) => type === "year").value + "-" + values.find(({ type }) => type === "month").value;
}
async function readExpenseLedger(stateDir) {
  let parsed;
  try { parsed = JSON.parse(await readFile(join(stateDir, expensePath), "utf8")); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { schemaVersion: 1, items: [], payments: {} };
  }
  if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.items) || !parsed.payments || typeof parsed.payments !== "object") {
    throw new Error("Invalid expense ledger");
  }
  return parsed;
}
function expenseAmount(raw) {
  if (!raw) return null;
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(raw) || Number(raw) > 100_000_000) throw requestError("请输入有效金额，最多两位小数。", 400);
  return Math.round(Number(raw) * 100);
}
async function readExpenseForm(request) {
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers["content-type"] || "")) throw requestError("请从固定支出表单提交。", 415);
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > 8192) throw requestError("提交内容过长。", 413);
  }
  return new URLSearchParams(body);
}
const expenseWrites = new Map();
async function changeExpenseLedger(stateDir, month, form) {
  const prior = expenseWrites.get(stateDir) || Promise.resolve();
  const write = prior.catch(() => {}).then(async () => {
    const ledger = await readExpenseLedger(stateDir);
    const id = form.get("id") || "";
    if (id && !expenseId.test(id)) throw requestError("支出项目编号无效。", 400);
    const index = ledger.items.findIndex((item) => item.id === id);
    if (id && index === -1) throw requestError("未找到支出项目。", 404);
    if (form.get("action") === "item") {
      const name = form.get("name")?.trim();
      const note = form.get("note")?.trim() || "";
      const category = form.get("category");
      const currency = form.get("currency");
      const cycle = form.get("cycle");
      const status = form.get("status");
      if (!name || name.length > 60 || note.length > 180 || !expenseCategories.includes(category) || !expenseCurrency(currency)
        || !["monthly", "yearly", "variable"].includes(cycle) || !["active", "pending", "paused"].includes(status)) {
        throw requestError("请检查项目名称、类别、币种及付款周期。", 400);
      }
      const item = { id: id || randomBytes(12).toString("hex"), name, category, currency, cycle, status, amount: expenseAmount(form.get("amount")), note };
      if (index === -1) {
        if (ledger.items.length >= 200) throw requestError("支出项目已达上限。", 400);
        ledger.items.push(item);
      } else ledger.items[index] = item;
    } else if (form.get("action") === "category" && index >= 0) {
      const category = form.get("category");
      if (!expenseCategories.includes(category)) throw requestError("请选择有效的支出类别。", 400);
      ledger.items[index].category = category;
    } else if (form.get("action") === "payment" && index >= 0) {
      const amount = expenseAmount(form.get("paid"));
      const currency = form.get("paidCurrency");
      if (!expenseCurrency(currency)) throw requestError("请选择实付币种。", 400);
      if (amount == null) {
        if (ledger.payments[month]) {
          delete ledger.payments[month][id];
          if (!Object.keys(ledger.payments[month]).length) delete ledger.payments[month];
        }
      } else {
        const payment = { amount, currency };
        if (currency === "USD") {
          const existing = ledger.payments[month]?.[id];
          const fx = existing?.currency === "USD" && existing.fx ? existing.fx : expenseUsdCny;
          payment.fx = fx;
          payment.cnyAmount = Math.round(amount * fx.rate);
        }
        (ledger.payments[month] ??= {})[id] = payment;
      }
    } else throw requestError("无法识别支出操作。", 400);
    await mkdir(stateDir, { recursive: true, mode: 0o700 });
    const temporary = join(stateDir, `.${expensePath}.${randomBytes(8).toString("hex")}`);
    try {
      await writeFile(temporary, JSON.stringify(ledger, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      await rename(temporary, join(stateDir, expensePath));
    } finally { await rm(temporary, { force: true }); }
  });
  expenseWrites.set(stateDir, write);
  try { await write; } finally { if (expenseWrites.get(stateDir) === write) expenseWrites.delete(stateDir); }
}
async function handleFixedExpenses({ request, response, url, stateDir, theme, requireAllowedOrigin }) {
  const requested = url.searchParams.get("month") || thisExpenseMonth();
  if (!expenseMonth.test(requested)) throw requestError("请选择有效月份。", 400);
  const filter = url.searchParams.get("category") || "";
  const category = expenseCategories.includes(filter) ? filter : "";
  let error;
  let status = 200;
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
  if (request.method === "POST") {
    if (!request.headers.origin) throw requestError("请从固定支出页面提交。", 403);
    requireAllowedOrigin(request);
    try {
      await changeExpenseLedger(stateDir, requested, await readExpenseForm(request));
      response.writeHead(303, { ...headers, Location: `/assets?settings=fixed-expenses&month=${requested}${category ? `&category=${encodeURIComponent(category)}` : ""}&saved=1` });
      response.end();
      return;
    } catch (failure) {
      if (!failure.statusCode || failure.statusCode >= 500) throw failure;
      error = failure.message;
      status = failure.statusCode;
    }
  } else if (request.method !== "GET") throw requestError("不支持这个请求方法。", 405);
  const ledger = await readExpenseLedger(stateDir);
  response.writeHead(status, { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" });
  response.end(fixedExpensesHtml({ ledger, theme, month: requested, category, editId: url.searchParams.get("edit"), error, saved: url.searchParams.get("saved") === "1" }));
}

// Called only after the Dashboard's shared authentication gate.
// Run overview. This module is already in the Dashboard-only release, so the
// overview lives here rather than in a new module the release loader would have
// to admit. Each binance* systemd timer reports its last run, result and next
// trigger; where its output is readable by the Dashboard user, the page also
// shows the date that output's data runs to. Nothing here writes or triggers.
const RENEWAL_STATUS_PATH = "/var/lib/binance-agentic-authorization/public-status.json";
const latestTime = (values) => values.filter((value) => typeof value === "string" && Number.isFinite(Date.parse(value)))
  .sort((a, b) => Date.parse(b) - Date.parse(a))[0] || null;
const sessionDate = (json) => json.lastObservation?.sessionDate;
export const OPERATIONS_TASKS = Object.freeze([
  { unit: "binance-agentic-market-overview", group: "市场总览", label: "资本市场热图", cadence: "每15分钟", file: "market-overview/state.json", asOf: (json) => json.lastRunAt, staleHours: 1 },
  { unit: "binance-agentic-authorization", group: "交易与风控", label: "交易授权续签", cadence: "每分钟", renewal: true },
  { unit: "binance-agentic-btc-radar", group: "数字货币", label: "BTC 风控雷达", cadence: "约每 4 小时", file: "btc-radar/state.json", asOf: (json) => json.lastRunAt, staleHours: 12 },
  { unit: "binance-agentic-crypto-watch", group: "数字货币", label: "OKX 收藏日报", cadence: "每天 08:00 北京时间", file: "crypto/state.json", asOf: (json) => json.lastRunAt, staleHours: 36 },
  { unit: "binance-agentic-premarket-brief", group: "交易与风控", label: "盘前简报", cadence: "交易日", dir: "trade-reviews/premarket", asOf: (json) => json.tradingDate, staleHours: 96 },
  { unit: "binance-agentic-trade-review", group: "交易与风控", label: "交易复盘", cadence: "每周", file: "trade-reviews/latest.json", asOf: (json) => json.tradingDate, staleHours: 216 },
  { unit: "binance-agentic-spy-open-check", group: "交易与风控", label: "SPY 开盘检查", cadence: "一次性" },
  { unit: "binance-agentic-strategy-validation", group: "策略研究", label: "策略验证", cadence: "每日", dir: "strategy-validation/reports", asOf: (json) => json.generatedAt, staleHours: 48 },
  { unit: "binance-agentic-strategy-evidence", group: "策略研究", label: "策略证据采集", cadence: "每日", dir: "strategy-evidence", asOf: (json) => json.generatedAt, staleHours: 48 },
  { unit: "binance-agentic-shadow-outcomes", group: "策略研究", label: "影子结果标注", cadence: "交易日", file: "shadow-outcomes/latest.json", asOf: (json) => json.generatedAt, staleHours: 96 },
  { unit: "binance-agentic-turtle-paper", group: "纸面模拟", label: "海龟纸面模拟", cadence: "交易日", file: "turtle-paper/latest.json", asOf: sessionDate, staleHours: 96 },
  { unit: "binance-agentic-weekly-etf-paper", group: "纸面模拟", label: "周度 ETF 轮动", cadence: "交易日", file: "weekly-etf-rotation-paper/latest.json", asOf: sessionDate, staleHours: 96 },
  { unit: "binance-agentic-weekly-etf-defense-paper", group: "纸面模拟", label: "双动量防守", cadence: "交易日", file: "weekly-etf-dual-momentum-paper/latest.json", asOf: sessionDate, staleHours: 96 },
  { unit: "binance-agentic-etf-frequency-paper", group: "纸面模拟", label: "ETF 调仓频率对照", cadence: "交易日", file: "etf-frequency-paper/latest.json", asOf: sessionDate, staleHours: 96 },
  { unit: "binance-personal-assets-sync", group: "个人资产", label: "资产只读同步", cadence: "每分钟检查，每日同步", file: "personal-assets-sync.json", asOf: (json) => latestTime(Object.values(json.providers || {}).map((row) => row?.lastFetchedAt)), staleHours: 36 },
  { unit: "binance-personal-assets-daily-snapshot", group: "个人资产", label: "资产每日快照", cadence: "每日", file: "personal-assets.json", asOf: (json) => json.snapshots?.[0]?.at, staleHours: 36 },
  { unit: "binance-agentic-offhours-research", group: "研究", label: "盘后研究", cadence: "交易日", restricted: true },
  { unit: "binance-agentic-monthly-research", group: "研究", label: "月度研究", cadence: "每月", restricted: true }
]);
const SERVICE_PROPERTIES = ["Id", "LoadState", "ActiveState", "Result", "ExecMainStatus", "ExecMainStartTimestamp", "ExecMainExitTimestamp"];
const TIMER_PROPERTIES = ["Id", "LoadState", "ActiveState", "LastTriggerUSec", "NextElapseUSecRealtime"];
const runSystemctl = (args) => new Promise((resolve, reject) => {
  execFile("systemctl", args, { timeout: 5000, maxBuffer: 1_000_000, env: { ...process.env, SYSTEMD_PAGER: "", LC_ALL: "C" } },
    (error, stdout) => error ? reject(error) : resolve(stdout));
});
// `--timestamp=unix` covers service timestamps ("@1792932180"); timer properties
// keep systemd's "Sun 2026-10-25 16:43:39 UTC" form on this host.
function systemdTime(value) {
  if (!value || value === "n/a" || value === "0") return null;
  const unix = /^@(\d+)$/.exec(value);
  if (unix) return new Date(Number(unix[1]) * 1000).toISOString();
  const text = /^[A-Z][a-z]{2} (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/.exec(value);
  return text ? new Date(`${text[1]}T${text[2]}Z`).toISOString() : null;
}
function parseSystemctlShow(output) {
  const units = new Map();
  for (const block of output.split(/\n\s*\n/)) {
    const fields = Object.fromEntries(block.split("\n").filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
    if (fields.Id) units.set(fields.Id, fields);
  }
  return units;
}
async function newestJson(directory, readText, listDirectory, statFile) {
  const names = (await listDirectory(directory)).filter((name) => name.endsWith(".json") && !name.startsWith("."));
  if (!names.length) return null;
  // Dated report names sort by date; content-addressed names are ordered by modification time.
  let newest = names.every((name) => /^\d{4}-\d{2}-\d{2}/.test(name)) ? names.sort().at(-1) : null;
  if (!newest) {
    const times = await Promise.all(names.map(async (name) => [name, (await statFile(join(directory, name))).mtimeMs]));
    newest = times.sort((a, b) => b[1] - a[1])[0][0];
  }
  return JSON.parse(await readText(join(directory, newest), "utf8"));
}
export async function readOperationsOverview({ stateDir, now = new Date(), systemctl = runSystemctl, readText = readFile, listDirectory = readdir, statFile = stat, renewalPath = RENEWAL_STATUS_PATH } = {}) {
  const nowMs = now.getTime();
  const known = new Set(OPERATIONS_TASKS.map((task) => task.unit));
  let timerListError = null;
  let systemdShowError = null;
  let extra = [];
  try {
    extra = [...new Set((await systemctl(["list-timers", "--all", "--no-legend", "--plain"])).match(/\bbinance[\w.-]*(?=\.timer\b)/g) || [])].filter((unit) => !known.has(unit));
  } catch { timerListError = "无法读取 systemd 定时任务列表"; }
  const tasks = [...OPERATIONS_TASKS, ...extra.map((unit) => ({ unit, group: "其他", label: unit, cadence: "—" }))];
  let units = new Map();
  try {
    units = parseSystemctlShow(await systemctl(["show", ...tasks.map((task) => `${task.unit}.service`), "--timestamp=unix", "--no-pager", "-p", SERVICE_PROPERTIES.join(",")]));
    for (const [id, fields] of parseSystemctlShow(await systemctl(["show", ...tasks.map((task) => `${task.unit}.timer`), "--no-pager", "-p", TIMER_PROPERTIES.join(",")]))) units.set(id, fields);
  } catch { systemdShowError = "无法读取 systemd 运行状态"; }
  const systemdError = systemdShowError || timerListError;
  const scheduleReadable = !systemdShowError;
  let renewal = { verified: false, state: null, reason: "STATUS_UNVERIFIED", checkedAt: null };
  let renewalClockSkew = false;
  try {
    const raw = JSON.parse(await readText(renewalPath, "utf8"));
    renewal = safetyRenewal(raw, nowMs);
    const checked = Date.parse(raw?.checkedAt);
    // A renewal can finish while systemctl is being read. Never grant against a future timestamp.
    renewalClockSkew = checked > nowMs && checked - nowMs <= 60_000 && safetyRenewal(raw, checked).verified;
  } catch {}
  const dataGaps = [];
  const observed = value => typeof value === "string" && Date.parse(value) <= nowMs ? value : null;
  let marketInputs = null;
  try {
    const report = JSON.parse(await readText(join(stateDir, "market-overview/latest.json"), "utf8"));
    marketInputs = Array.isArray(report.assets) ? [...report.assets] : null;
    if (marketInputs?.length) {
      const macro = Array.isArray(report.macroAssets) ? report.macroAssets : [];
      for (const { symbol } of MACRO_ASSETS) marketInputs.push(macro.find(row => row?.symbol === symbol) || { symbol });
    }
    if (marketInputs) for (const asset of marketInputs) {
      const age = nowMs - Date.parse(observed(asset?.fetchedAt)), quoteTime = Date.parse(observed(asset?.asOf));
      // Match the market reader: 45-minute collection/BTC freshness, five
      // calendar days for closed-market quotes; never use collection as quote time.
      const quoteLimit = asset?.symbol === "BTC-USD" ? 45 * 60000 : 5 * 86400000;
      if (!["OK", "PARTIAL"].includes(asset?.status) || asset?.stale === true || !Number.isFinite(quoteTime) || nowMs - quoteTime > quoteLimit || !Number.isFinite(age) || age > 45 * 60000) {
        dataGaps.push({ unit: "market-input", group: "市场总览", label: `${String(asset?.symbol || "未识别").slice(0, 40)} 行情输入`, status: "stale", dataAsOf: observed(asset?.asOf),
          dataNote: "采集完成不代表来源已更新；缓存、缺失或读取过期，查看该标的原始时点。" });
      }
    }
  } catch {}
  if (!marketInputs?.length) dataGaps.push({ unit: "market-input", group: "市场总览", label: "行情输入未核实", status: "attention", dataNote: "采集完成不代表来源已更新；尚无可核验的逐标的行情。" });
  try {
    const sync = JSON.parse(await readText(join(stateDir, "personal-assets-sync.json"), "utf8"));
    for (const [provider, source] of Object.entries(sync.providers || {})) {
      // The private file stores enabled. A failed attempt can also disable a source.
      if (!source?.enabled && !source?.lastError && !source?.connected) continue;
      const dataAsOf = observed(source.lastFetchedAt);
      if (source.lastError || !dataAsOf || nowMs - Date.parse(dataAsOf) > 36 * 3600000) dataGaps.push({ unit: "asset-input", group: "个人资产",
        label: `${provider.slice(0, 40)} 估值来源`, status: "attention", dataAsOf,
        dataNote: "采集完成不代表来源已更新；该账户读取失败或过期，保留上次有效估值并核对来源日期。" });
    }
  } catch {
    dataGaps.push({ unit: "asset-input", group: "个人资产", label: "账户估值覆盖未核实", status: "attention", dataNote: "无法读取来源覆盖；不能因同步任务成功就认定账户估值完整。" });
  }
  const rows = await Promise.all(tasks.map(async (task) => {
    const service = units.get(`${task.unit}.service`) || {};
    const timer = units.get(`${task.unit}.timer`) || {};
    const row = { unit: task.unit, group: task.group, label: task.label, cadence: task.cadence,
      startedAt: systemdTime(service.ExecMainStartTimestamp), finishedAt: systemdTime(service.ExecMainExitTimestamp),
      lastTriggerAt: systemdTime(timer.LastTriggerUSec), nextRunAt: systemdTime(timer.NextElapseUSecRealtime),
      result: service.Result || null, exitStatus: service.ExecMainStatus ?? null, dataAsOf: null, dataNote: null };
    const market = task.unit === "binance-agentic-market-overview";
    let collectionFailed = false;
    if (task.renewal) {
      row.dataAsOf = renewal.checkedAt;
      row.dataNote = renewal.verified ? `续签 ${renewal.state} · ${renewal.reason}` : renewalClockSkew ? "检查时间略超前，续签状态未核实" : "续签状态未核实";
    } else if (task.restricted) {
      row.dataNote = "产物目录仅研究账户可读，只显示调度状态";
    } else if (task.file || task.dir) {
      try {
        const json = task.file ? JSON.parse(await readText(join(stateDir, task.file), "utf8")) : await newestJson(join(stateDir, task.dir), readText, listDirectory, statFile);
        const value = json && task.asOf(json);
        if (market) collectionFailed = json?.lastAttempt?.status === "FAILED";
        row.dataAsOf = typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
        if (!row.dataAsOf) row.dataNote = "产物中没有可核验的数据时间";
      } catch { row.dataNote = "产物不存在或无法读取"; }
    }
    // Collection clocks and quote clocks are deliberately separate. Closed-market
    // prices can be old without a collector failure; stale fetched inputs are listed above.
    if (market) {
      row.collectedAt = observed(row.dataAsOf);
      row.dataAsOf = marketInputs?.map(asset => observed(asset?.asOf)).filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0] || null;
      row.dataNote = [collectionFailed ? "最近采集失败" : "", row.dataAsOf ? "最早行情时点（可能含休市）" : "行情时点未核实",
        row.collectedAt ? `采集于 ${row.collectedAt}` : "采集时间未核实"].filter(Boolean).join(" · ");
    }
    // A trading-session date covers that whole day, so its age counts from the day's end.
    const dataTime = row.dataAsOf ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(row.dataAsOf) ? `${row.dataAsOf}T23:59:59Z` : row.dataAsOf) : NaN;
    const running = ["active", "activating", "reloading"].includes(service.ActiveState);
    // Renewal evidence comes from the status file, not from systemctl.
    const renewalIssue = task.renewal && !(renewal.verified && renewal.state === "ACTIVE")
      ? (renewalClockSkew || renewal.verified && renewal.state !== "ERROR" ? "attention" : "failed")
      : null;
    row.status = systemdShowError ? (renewalIssue || "unknown")
      : timer.LoadState === "not-found" || !timer.Id ? "missing"
      : running ? "running"
      : service.LoadState === "not-found" && !row.nextRunAt ? "finished"
      : service.Result && service.Result !== "success" ? "failed"
      : renewalIssue ? renewalIssue
      : !row.startedAt && !row.lastTriggerAt ? "never"
      : market && (collectionFailed || !row.collectedAt || !row.dataAsOf) ? "attention"
      : market && (nowMs - Date.parse(row.collectedAt) > task.staleHours * 3_600_000 || dataGaps.some(gap => gap.unit === "market-input")) ? "stale"
      : task.unit === "binance-personal-assets-sync" && dataGaps.some(gap => gap.unit === "asset-input") ? "attention"
      : !market && task.staleHours && Number.isFinite(dataTime) && nowMs - dataTime > task.staleHours * 3_600_000 ? "stale"
      : "ok";
    return row;
  }));
  const counts = Object.fromEntries(["ok", "running", "failed", "stale", "attention", "never", "finished", "missing", "unknown"].map((status) => [status, rows.filter((row) => row.status === status).length]));
  return { generatedAt: now.toISOString(), systemdError, scheduleReadable, renewal, counts, tasks: rows, dataGaps };
}

export async function handlePersonalAssetsRequest({ request, response, stateDir, requireAllowedOrigin }) {
  const url = new URL(request.url, "http://localhost");
  const path = url.pathname;
  const theme = themeFromCookie(request.headers.cookie);
  if (path === "/api/dashboard-safety") {
    if (request.method !== "GET") { json(response, { error: "安全状态仅支持读取。" }, 405); return true; }
    const safety = await readDashboardSafety({ stateDir });
    json(response, { ...safety, html: safetyStatusHtml(safety) });
    return true;
  }
  if (request.method === "GET" && path === "/api/theme") {
    const set = url.searchParams.get("set") === "dark" ? "dark" : "light";
    const next = safeReturnPath(url.searchParams.get("next") || "/");
    response.writeHead(302, {
      Location: next,
      "Cache-Control": "no-store",
      "Set-Cookie": `${THEME_COOKIE}=${set}; Path=/; Max-Age=31536000; SameSite=Lax`,
      "X-Content-Type-Options": "nosniff"
    });
    response.end();
    return true;
  }
  if (["/api/agentic-wallets", "/api/agentic-wallets/preferences"].includes(path)) {
    try {
      if (path === "/api/agentic-wallets/preferences" && request.method === "POST") {
        if (!request.headers.origin) throw requestError("请从钱包总览保存待启用方案。", 403);
        requireAllowedOrigin(request);
        json(response, await saveWalletPreference(stateDir, await readAssetBody(request)));
        return true;
      }
      if (request.method !== "GET") { json(response, { error: "钱包总览仅支持读取；方案保存请使用独立入口。" }, 405); return true; }
      if (path.endsWith("/preferences")) { json(response, await readWalletPreferences(stateDir)); return true; }
      const now = new Date();
      const [assets, sync, okxStatus, preferences] = await Promise.all([
        readPersonalAssets({ stateDir }).catch(() => ({ status: "ERROR" })),
        readAssetSyncStatus({ stateDir, now }).catch(() => null),
        loadOkxAgenticStatus(process.env.OKX_AGENTIC_STATUS_DIR || join(stateDir, "okx-agentic"), { now }),
        readWalletPreferences(stateDir).catch(() => null)
      ]);
      json(response, { ...projectAgenticWallets({ assets, sync, now }), okxStatus, preferences });
    } catch (error) {
      json(response, { error: error.statusCode && error.statusCode < 500 ? error.message : "钱包总览暂时无法读取或保存；运行策略未改变。" }, error.statusCode || 500);
    }
    return true;
  }
  if (["/agentic-wallet/okx", "/agentic-wallet/okx/", "/api/agentic-wallet/okx"].includes(path)) {
    if (request.method !== "GET") { json(response, { error: "OKX Agentic Wallet 概览仅支持读取。" }, 405); return true; }
    const now = new Date();
    const [status, assets] = await Promise.all([
      loadOkxAgenticStatus(process.env.OKX_AGENTIC_STATUS_DIR || join(stateDir, "okx-agentic"), { now }),
      readPersonalAssets({ stateDir }).then(projectOkxAgenticAssets).catch(() => ({ status: "ERROR", accounts: [], error: "已保存钱包资产暂不可读取。" }))
    ]);
    if (path === "/api/agentic-wallet/okx") { json(response, { status, assets }); return true; }
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(okxAgenticHtml({ status, assets, now, theme }));
    return true;
  }
  if (["/", "/market", "/market/", "/api/market-overview"].includes(path)) {
    if (request.method !== "GET") { json(response, { error: "市场总览仅支持读取。" }, 405); return true; }
    const period = url.searchParams.get("period") || "5d";
    if (!["1d", "5d", "20d"].includes(period)) { json(response, { error: "请选择1日、5日或20日。" }, 400); return true; }
    const now = new Date();
    const [market, reports, safety] = await Promise.all([
      loadMarketOverview(process.env.MARKET_OVERVIEW_DIR || join(stateDir, "market-overview"), { now }),
      loadLandingReports(resolve(process.env.FUND_MANAGER_DIR || join(stateDir, "fund-manager")), { now }),
      readDashboardSafety({ stateDir, now })
    ]);
    if (path === "/api/market-overview") { json(response, { market, reports }); return true; }
    const nonce = randomBytes(16).toString("base64");
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "X-Content-Type-Options": "nosniff"
    });
    response.end(marketOverviewHtml({ market, reports, period, now, theme, safety, nonce }));
    return true;
  }
  if (path === "/btc-radar" && request.method === "GET" && new URL(request.url, "http://localhost").searchParams.get("view") === "detail") {
    // Keep the deployed radar's advanced scenario UI and model pinned together.
    request.url = "/btc-radar";
    return false;
  }
  if (["/crypto/desk", "/crypto/desk/", "/api/crypto/desk"].includes(path)) {
    if (request.method !== "GET") { json(response, { error: "数字货币投研组只支持读取。" }, 405); return true; }
    const ledger = await syncOkxDeskStore(await loadOkxDeskLedger(), { stateDir });
    if (path === "/api/crypto/desk") { json(response, ledger); return true; }
    const requested = url.searchParams.get("shift") || "";
    const shiftId = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(requested) ? requested : "";
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(okxDeskHtml(ledger, { shiftId, unknown: Boolean(requested) && !shiftId, theme }));
    return true;
  }
  if (["/crypto", "/crypto/", "/btc-radar", "/api/crypto", "/api/digital-currency"].includes(path)) {
    if (request.method !== "GET") { json(response, { error: "数字货币概览仅支持读取。" }, 405); return true; }
    const status = await loadCryptoWatch({ directory: process.env.CRYPTO_WATCH_DIR || join(stateDir, "crypto") });
    if (path === "/api/crypto") { json(response, status); return true; }
    const radar = await loadBtcRadarView(process.env.BTC_RADAR_DIR || join(stateDir, "btc-radar")).catch(() => ({ status: "ERROR", latest: null, history: [], settings: {} }));
    if (path === "/api/digital-currency") { json(response, { radar, watch: status }); return true; }
    const view = url.searchParams.get("view") === "favorites" ? "favorites" : "btc";
    const sortParam = url.searchParams.get("sort");
    const sort = ["24h", "7d", "name"].includes(sortParam) ? sortParam : "24h";
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(digitalCurrencyHtml({ radar, watch: status, now: new Date(), theme, view, sort }));
    return true;
  }
  // Render execution presentation here; all actions and gates still use the
  // original server's authenticated control endpoints, unchanged.
  if (request.method === "GET" && ["/dashboard", "/dashboard/"].includes(path)) {
    if (new URL(request.url, "http://localhost").searchParams.get("view") === "execution") {
      const safety = await readDashboardSafety({ stateDir });
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      response.end(liveDashboardHtml({ safety, theme }));
      return true;
    }
    const nonce = randomBytes(16).toString("base64");
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
    });
    response.end(agenticWalletHtml({ nonce, theme, safety: await readDashboardSafety({ stateDir }) }));
    return true;
  }
  if (request.method === "GET" && ["/operations", "/operations/", "/api/operations"].includes(path)) {
    const overview = await readOperationsOverview({ stateDir });
    overview.safety = await readDashboardSafety({ stateDir });
    if (path === "/api/operations") { json(response, overview); return true; }
    const nonce = randomBytes(16).toString("base64");
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      // Only the readonly safety summary polls; task table refreshes each minute.
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "X-Content-Type-Options": "nosniff"
    });
    response.end(operationsHtml(overview, { theme, nonce }));
    return true;
  }
  const assetApi = ["/api/assets", "/api/assets/snapshots", "/api/assets/snapshots/compare", "/api/assets/rates/refresh", "/api/assets/funds/configure"].includes(path);
  const refreshApi = path === "/api/assets/refresh-schedule";
  const refreshPage = ["/assets", "/assets/"].includes(path) && url.searchParams.get("settings") === "refresh-schedule";
  const statementApi = path === "/api/assets/statement-passwords";
  const statementPage = ["/assets", "/assets/"].includes(path) && url.searchParams.get("settings") === "statement-passwords";
  const syncAction = path.match(/^\/api\/assets\/sync\/(okx|futu|polymarket|future|okxweb3|tokenpocket|binanceagentic|okxagentic)\/(bind|connect|authorize|accounts|preview|apply|resume|disconnect)$/);
  const aiApi = ["/api/assets/ai", "/api/assets/ai/review", "/api/assets/ai/configure"].includes(path);
  const syncApi = path === "/api/assets/sync" || path === "/api/assets/sync/futu/callback" || syncAction;
  const file = files.get(path);
  if (!["/assets", "/assets/"].includes(path) && !assetApi && !syncApi && !aiApi && !statementApi && !refreshApi && !file) return false;
  try {
    if (["/assets", "/assets/"].includes(path) && url.searchParams.get("settings") === "fixed-expenses") {
      await handleFixedExpenses({ request, response, url, stateDir, theme, requireAllowedOrigin });
      return true;
    }
    if (request.method === "GET" && path === "/api/assets/sync/futu/callback") {
      let success = false;
      try {
        await completeFutuAuthorization({ stateDir, query: Object.fromEntries(new URL(request.url, "http://localhost").searchParams), sessionBinding: sessionBinding(request) });
        success = true;
      } catch {}
      response.writeHead(303, { Location: `/assets?sync=${success ? "futu-authorized" : "futu-error"}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
      response.end();
      return true;
    }
    if (request.method === "GET" && ["/assets", "/assets/"].includes(path)) {
      if (url.searchParams.get("settings") === "logout" && request.headers["sec-fetch-site"] !== "same-origin") {
        throw requestError("请从本站设置菜单退出登录。", 403);
      }
      const nonce = randomBytes(16).toString("base64");
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": `default-src 'none'; script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        "X-Content-Type-Options": "nosniff"
      });
      response.end(refreshPage ? refreshScheduleHtml({ nonce, theme }) : statementPage ? statementPasswordsHtml({ nonce, theme }) : personalAssetsHtml({ nonce, theme }));
      return true;
    }
    if (request.method === "GET" && file) {
      const body = await readFile(file.path);
      response.writeHead(200, {
        "Content-Type": file.type,
        "Cache-Control": path.endsWith(".mjs") ? "no-store" : "private, max-age=86400",
        "Content-Length": body.length,
        "X-Content-Type-Options": "nosniff"
      });
      response.end(body);
      return true;
    }
    if (request.method === "GET" && path === "/api/assets") {
      json(response, await assetView(await readPersonalAssets({ stateDir }), { stateDir }));
      return true;
    }
    if (request.method === "GET" && path === "/api/assets/snapshots/compare") {
      const query = new URL(request.url, "http://localhost").searchParams;
      json(response, await readPersonalAssetsComparison({ stateDir, from: query.get("from"), to: query.get("to") }));
      return true;
    }
    if (request.method === "GET" && refreshApi) {
      json(response, await readAssetRefreshSchedule({ stateDir }));
      return true;
    }
    if (request.method === "POST" && refreshApi) {
      if (!request.headers.origin) throw requestError("请从自动更新设置页面提交。", 403);
      requireAllowedOrigin(request);
      const body = await readAssetBody(request);
      if (Object.keys(body).some(key => key !== "time")) throw requestError("自动更新配置字段无效。", 400);
      json(response, await configureAssetRefreshSchedule({ stateDir, time: body.time }));
      return true;
    }
    if (request.method === "GET" && statementApi) {
      json(response, await readStatementPasswordStatus({ stateDir }));
      return true;
    }
    if (request.method === "POST" && statementApi) {
      if (!request.headers.origin) throw requestError("请从结单密码页面提交。", 403);
      requireAllowedOrigin(request);
      const body = await readAssetBody(request);
      if (Object.keys(body).some(key => !["provider", "password", "clear"].includes(key))) throw requestError("结单密码配置字段无效。", 400);
      json(response, await configureStatementPassword({ stateDir, provider: body.provider, password: body.password, clear: body.clear }));
      return true;
    }
    if (request.method === "POST" && path === "/api/assets/funds/configure") {
      if (!request.headers.origin) throw requestError("请从资产页面提交。", 403);
      requireAllowedOrigin(request);
      const body = await readAssetBody(request);
      const assets = await configureAssetFund({ stateDir, entryId: body.entryId, isin: body.isin, symbol: body.symbol, quantity: body.quantity, quantityBasis: body.quantityBasis, confirmedOn: body.confirmedOn, revision: body.revision });
      json(response, await assetView(assets, { stateDir }));
      return true;
    }
    if (request.method === "POST" && path === "/api/assets/rates/refresh") {
      if (!request.headers.origin) throw requestError("请从资产页面提交。", 403);
      requireAllowedOrigin(request);
      await readAssetBody(request);
      json(response, await assetView(await readPersonalAssets({ stateDir }), { stateDir, force: true }));
      return true;
    }
    if (aiApi) {
      json(response, { error: "AI 资产点评已停用。" }, 410);
      return true;
    }
    if (request.method === "GET" && path === "/api/assets/sync") {
      json(response, await readAssetSyncStatus({ stateDir }));
      return true;
    }
    if (request.method === "POST" && syncAction) {
      if (!request.headers.origin) throw requestError("请从资产页面提交。", 403);
      requireAllowedOrigin(request);
      const body = await readAssetBody(request);
      const result = await performAssetSyncAction({ stateDir, provider: syncAction[1], action: syncAction[2], body, sessionBinding: sessionBinding(request) });
      if (result.assets) result.assets = await assetView(result.assets, { stateDir });
      json(response, result);
      return true;
    }
    if ((request.method === "PUT" && path === "/api/assets") || (request.method === "POST" && path === "/api/assets/snapshots")) {
      if (!request.headers.origin) throw requestError("请从资产页面提交。", 403);
      requireAllowedOrigin(request);
      const body = await readAssetBody(request);
      const current = await readPersonalAssets({ stateDir });
      let state;
      if (path === "/api/assets") {
        state = await savePersonalAssets({ stateDir, portfolio: { ...body.portfolio, rates: current.portfolio.rates }, revision: body.revision });
      } else {
        const valued = await valuePersonalAssetState(current, { stateDir });
        state = await createPersonalAssetsSnapshot({ stateDir, revision: body.revision, valuation: { rates: valued.portfolio.rates, fx: valued.fx } });
      }
      json(response, await assetView(state, { stateDir }));
      return true;
    }
    json(response, { error: "不支持这个请求方法。" }, 405);
  } catch (error) {
    const status = error.statusCode || 500;
    json(response, { error: status >= 500 && !error.assetAiError && !error.fundError ? "个人资产暂时无法读取或保存，请稍后重试。" : error.message }, status);
  }
  return true;
}
