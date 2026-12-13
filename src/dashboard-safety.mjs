// Dashboard-only projection: reads existing evidence, never changes a gate.
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { execFile } from "node:child_process";

const renewalStatusPath = "/var/lib/binance-agentic-authorization/public-status.json";
const escape = value => String(value ?? "未核实").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const timestamp = value => typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
const fresh = (value, now, age) => timestamp(value) && Date.parse(value) <= now && now - Date.parse(value) <= age;

// Same public evidence contract as the renewal status reader, not a new grant.
export function safetyRenewal(raw, nowMs) {
  const unknown = { verified: false, state: null, reason: "STATUS_UNVERIFIED", checkedAt: null };
  const date = value => {
    if (typeof value !== "string") return NaN;
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
    if (!match) return NaN;
    const [, y, m, d, hh, mm, ss, zone, , oh, om] = match;
    if (+y < 2000 || new Date(`${y}-${m}-${d}T00:00:00Z`).toISOString().slice(0, 10) !== `${y}-${m}-${d}` || +hh > 23 || +mm > 59 || +ss > 59 ||
      (zone !== "Z" && (+oh > 14 || +om > 59 || (+oh === 14 && +om !== 0)))) return NaN;
    return Date.parse(value);
  };
  if (!raw || raw.schemaVersion !== 1 || raw.strategyId !== "weekly-etf-dual-momentum-defense" ||
    typeof raw.authorizationAllowed !== "boolean" || typeof raw.entryControlsOpen !== "boolean" || typeof raw.reason !== "string" ||
    !["ACTIVE", "HALTED", "EXPIRED", "ERROR"].includes(raw.autoRenewalState) || !Number.isSafeInteger(raw.generation) || raw.generation < 0 || !Number.isFinite(nowMs)) return unknown;
  let checked, lease, deadline;
  try { [checked, lease, deadline] = [raw.checkedAt, raw.leaseExpiresAt, raw.hardDeadline].map(date); } catch { return unknown; }
  if (![checked, lease, deadline].every(Number.isFinite) || checked > nowMs || nowMs - checked > 180000) return unknown;
  const authorizationAllowed = raw.authorizationAllowed && raw.autoRenewalState !== "EXPIRED" && nowMs < lease && nowMs < deadline;
  if (authorizationAllowed && raw.entryControlsOpen && raw.autoRenewalState === "ERROR") return unknown;
  return { verified: true, state: raw.autoRenewalState, checkedAt: raw.checkedAt,
    authorizationAllowed, entryControlsOpen: raw.entryControlsOpen,
    leaseExpiresAt: raw.leaseExpiresAt, hardDeadline: raw.hardDeadline,
    reason: /^[A-Z][A-Z0-9_]{0,95}$/.test(raw.reason) ? raw.reason : "REASON_WITHHELD" };
}

export function buildDashboardSafety({ config, state, control, approval, renewal, emergency, service, now = new Date() } = {}) {
  const readAt = now.toISOString(), nowMs = now.getTime();
  const fact = (label, source, observedAt, reason = "", status = "unknown") => ({ label, source, observedAt: timestamp(observedAt), readAt, reason, status });
  const heartbeat = fresh(state?.updatedAt, nowMs, Math.max(15000, (Number(config?.pollSeconds) || 60) * 3000));
  const running = service === "active" && heartbeat;
  const halted = emergency?.active === true || (heartbeat && state?.emergencyStop?.active === true);
  const process = fact(service === "inactive" || service === "failed" ? "进程已停止" : running ? "进程运行 · 心跳有效" : "进程状态未核实",
    "Bot 服务 / 循环心跳", state?.updatedAt, "进程运行不代表买入获准或退出成交", running ? "observed" : "unknown");
  const approvalFact = fact(typeof approval?.enabled === "boolean" ? approval.enabled ? "开" : "关" : "未核实",
    "自动审批设置", approval?.updatedAt, "仅为设置，不等于订单获准", typeof approval?.enabled === "boolean" ? "observed" : "unknown");
  const walletFresh = heartbeat && fresh(state?.walletSession?.checkedAt, nowMs,
    Math.max(300000, (Number(config?.settingsCheckIntervalMinutes) || 0) * 120000));
  const walletConnected = walletFresh && ["CONNECTED", "EXPIRING"].includes(state?.walletSession?.status);
  const authorization = safetyRenewal(renewal, nowMs);
  const validRenewal = authorization.verified && renewal.strategyId === control?.strategyId;
  const reasons = [];
  if (halted) reasons.push("急停生效");
  if (control?.entriesPaused === true) reasons.push("新增买入已暂停");
  if (["inactive", "failed"].includes(service)) reasons.push("交易进程停止");
  if (walletFresh && ["EXPIRED", "DISCONNECTED"].includes(state.walletSession.status)) reasons.push("钱包会话断连或到期");
  if (config?.mode && config.mode !== "live") reasons.push("非实盘模式");
  if (validRenewal && (!authorization.authorizationAllowed || !authorization.entryControlsOpen)) reasons.push(`买入授权或开仓控制已阻断 · ${authorization.state} / ${authorization.reason}`);
  const complete = validRenewal && ["ACTIVE", "HALTED"].includes(renewal.autoRenewalState) && running && walletConnected && control?.entriesPaused === false && emergency?.active === false && config?.mode === "live" && !state?.lastError;
  const entry = fact(reasons.length ? "新增买入已阻断" : complete ? "授权及开仓控制允许，仍需交易风控" : "新增买入状态未核实",
    "公开授权状态 / 策略控制 / 急停 / 钱包会话", validRenewal ? renewal.checkedAt : null,
    reasons.join("；") || (complete ? `${authorization.state === "HALTED" ? "续签已停止，现有租约仅在截止前有效；" : ""}行情、成本、额度等下单前检查仍由原交易体系执行` : "证据缺失、过期或来源异常；不推断可买入"), reasons.length ? "blocked" : complete ? "conditional" : "unknown");
  const positions = heartbeat && Array.isArray(state?.positions) ? `${state.positions.length} 个持仓` : "持仓未核实";
  const stopped = halted || ["inactive", "failed"].includes(service);
  const exit = fact(stopped ? "自动退出评估已停止" : `退出执行未核实 · ${positions}`,
    "Bot 循环心跳 / 持仓快照 / 急停", state?.updatedAt,
    stopped ? halted ? "急停阻断自动退出评估" : "交易进程停止，自动退出评估不再运行" : "仅暂停买入或授权到期，不因此停止保护性退出评估；心跳不证明退出成交", stopped ? "blocked" : "unknown");
  const recovery = fact(stopped ? "在途自动恢复已停止" : !heartbeat ? "在途状态未核实" : state.pendingOrder ? "存在在途订单 · 需核对回执" : state.approvalRequest ? "存在待审批请求 · 需人工核对" : Object.hasOwn(state, "pendingOrder") ? "快照无在途订单" : "在途状态未核实",
    "Bot 在途订单快照 / 急停", state?.updatedAt, "不撤回已提交的订单，不自动平仓；页面不恢复或补发订单", stopped ? "blocked" : "unknown");
  return { checkedAt: readAt, process, entry, approval: approvalFact, exit, recovery };
}

const readService = () => new Promise((done, reject) => execFile("systemctl", ["show", "binance-agentic-stock-bot.service", "-p", "ActiveState", "--value"],
  { timeout: 3000, maxBuffer: 4096 }, (error, output) => error ? reject(error) : done(output.trim())));

export async function readDashboardSafety({ stateDir, now = new Date(), readText = readFile, readService: serviceReader = readService, renewalPath = renewalStatusPath } = {}) {
  const root = dirname(resolve(stateDir));
  const json = async path => { try { return JSON.parse(await readText(path, "utf8")); } catch { return null; } };
  const config = await json(resolve(root, process.env.BOT_CONFIG || "config.json"));
  const [state, control, approval, renewal, service] = await Promise.all([
    json(config?.stateFile ? resolve(root, config.stateFile) : join(stateDir, "bot-state.json")),
    json(config?.strategyControlFile ? resolve(root, config.strategyControlFile) : join(stateDir, "strategy-control.json")),
    json(join(stateDir, "approval-control.json")), json(renewalPath), serviceReader().catch(() => null)
  ]);
  let emergency = null;
  if (config?.emergencyStopFile) {
    try { emergency = JSON.parse(await readText(resolve(root, config.emergencyStopFile), "utf8")); }
    catch (error) { if (error.code === "ENOENT") emergency = { active: false }; }
  }
  return buildDashboardSafety({ config, state, control, approval, renewal, emergency, service, now });
}

export const SAFETY_CSS = `.safety-summary{box-sizing:border-box;min-width:0;padding:12px 14px;margin:0 0 18px;border:1px solid var(--line);border-left:3px solid var(--gold);border-radius:10px;background:var(--surface);font-size:12px;color:var(--text);overflow-wrap:anywhere}.safety-summary[data-entry=blocked]{border-left-color:var(--red)}.safety-top{display:flex;gap:8px 16px;align-items:baseline;justify-content:space-between;flex-wrap:wrap}.safety-top strong{font-size:16px}.safety-summary[data-entry=blocked] .safety-top strong{color:var(--red)}.safety-summary a{color:var(--brand);text-decoration:underline}.safety-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 14px;margin:10px 0 0}.safety-grid div{min-width:0}.safety-grid dt{color:var(--muted)}.safety-grid dd{margin:3px 0 0}.safety-summary details{border:0;padding:0;margin-top:8px}.safety-summary summary{cursor:pointer;color:var(--muted)}.safety-summary p{margin:5px 0}.safety-summary small{color:var(--muted)}@media(max-width:760px){.safety-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.safety-summary{padding:10px 12px}.safety-top strong{font-size:14px}}`;

export function safetyStatusHtml(status = buildDashboardSafety()) {
  const time = value => timestamp(value) ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "未核实";
  return `<section class="safety-summary" id="dashboardSafety" aria-label="币安安全状态" data-entry="${escape(status.entry.status)}"><small>币安安全状态</small><div class="safety-top"><strong>${escape(status.entry.label)}</strong><a href="/dashboard?view=execution#execution-status">查看币安执行 →</a></div><p>${escape(status.entry.reason)}</p><dl class="safety-grid">${[["进程", status.process], ["自动审批设置", status.approval], ["退出监控", status.exit], ["在途恢复", status.recovery]].map(([label, row]) => `<div><dt>${label}</dt><dd>${escape(row.label)}</dd></div>`).join("")}</dl><details><summary>来源与核验时间 · 北京时间</summary>${[status.process, status.entry, status.approval, status.exit, status.recovery].map(row => `<p>${escape(row.source)}<br><small>证据时点 ${time(row.observedAt)} · 读取 ${time(row.readAt)}</small><br>${escape(row.reason)}</p>`).join("")}<p>急停停止 Bot 自动退出监控和在途恢复；不撤回已提交的订单，不自动平仓。</p></details></section>`;
}

// Serialized client only reads the authenticated summary, never control APIs.
export function safetyStatusClient() {
  let loading = false;
  async function refresh() {
    if (loading || document.hidden) return;
    loading = true;
    try {
      const response = await fetch("/api/dashboard-safety", { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw Error("status unavailable");
      const data = await response.json();
      const root = document.getElementById("dashboardSafety");
      if (typeof data.html !== "string") throw Error("invalid status");
      if (root) root.outerHTML = data.html;
    } catch {
      const root = document.getElementById("dashboardSafety");
      if (root) { root.dataset.entry = "unknown"; root.querySelector(".safety-top strong").textContent = "新增买入状态未核实"; root.querySelector("p").textContent = "状态读取失败；以下为上次观察，不能当作当前许可。"; }
    } finally { loading = false; }
  }
  setInterval(refresh, 30000);
  document.addEventListener("visibilitychange", refresh);
  refresh();
}

export function safetyStatusScript(nonce = "") {
  return `<script nonce="${escape(nonce)}">(${safetyStatusClient.toString()})();</script>`;
}
