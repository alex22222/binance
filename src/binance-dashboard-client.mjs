// Serialized into the nonce-protected Binance page. Reads snapshot and safety;
// writes only the existing authenticated control endpoints.
export function binanceDashboardClient() {
  const $ = (id) => document.getElementById(id);
  const escape = (value) => String(value ?? "—").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const money = (value) => typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";
  const signedPnl = (value) => (value >= 0 ? "+" : "") + money(value) + " USDT";
  const qty = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString("en-US", { maximumFractionDigits: 8 }) : "—";
  };
  const pct = (value) => typeof value === "number" && Number.isFinite(value)
    ? (value >= 0 ? "+" : "") + value.toFixed(2) + "%"
    : "—";
  const time = (value) => value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })
    : "未核实";
  const fresh = (value, age) => value && Number.isFinite(Date.parse(value)) && Date.now() - Date.parse(value) <= age && Date.parse(value) <= Date.now() + 60000;
  const healthLabel = {
    RUNNING: "运行中", HALTED: "已停机", DEGRADED: "来源异常", AUTH_REQUIRED: "待登录", STALE: "心跳过期", WAITING: "等待心跳"
  };
  const strategyName = (id) => ({
    "weekly-etf-dual-momentum-defense": "周频双动量防守",
    "weekly-etf-momentum-rsi-rotation": "周频 ETF 轮动"
  }[id] || id || "未核实");
  const eventLabel = {
    buy_submission: "买入提交", sell_submission: "卖出提交", order_submission: "订单提交",
    market_order: "市场订单", position_change: "持仓变化", pending_order: "待处理订单",
    order_recovery: "订单恢复", weekly_etf_live_decision: "本周决策", entry_decision: "入场判断",
    exit_decision: "退出判断", candidate_selected: "入场候选", candidate_rejected: "候选未通过"
  };
  const usefulEvents = new Set(Object.keys(eventLabel));
  const statusLabel = { succeeded: "成功", finished: "完成", failed: "失败", submitted: "已提交", skipped: "跳过", waiting: "等待", requested: "已请求" };
  let snapshot = null, safety = null, failed = false, loading = false, autoApprovalEnabled = false;
  let submittedApprovalId = null, walletLoginPoll = null;

  async function request(url, options = {}) {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15000), ...options });
    if (response.status === 401) { location.assign("/login"); throw new Error("登录已过期"); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "请求未完成");
    return data;
  }

  function current() {
    return snapshot && !failed && fresh(snapshot.health?.updatedAt, 300000);
  }

  function positionsOf(data) {
    if (Array.isArray(data?.positions)) return data.positions;
    return data?.position ? [data.position] : null;
  }

  function headline(data) {
    if (failed) return "状态读取失败，不能判断持仓或空仓。";
    if (!data) return "正在读取运行状态…";
    if (!current()) return "心跳过期，当前状态未核实。";
    if (data.health?.status === "HALTED") return "已停机。自动退出监控和在途恢复已停止。";
    if (data.health?.status === "AUTH_REQUIRED") return "钱包需要重新授权后才能继续执行。";
    if (data.pendingOrder) return "正在处理 " + (data.pendingOrder.side || "") + " " + (data.pendingOrder.symbol || "") + "。";
    if (data.approvalRequest?.canDecide) return "有一笔 " + data.approvalRequest.side + " " + data.approvalRequest.symbol + " 等待确认。";
    if (data.approvalRequest?.automaticallyApproved) return data.approvalRequest.side + " " + data.approvalRequest.symbol + " 已自动审批，正在复核。";
    const positions = positionsOf(data);
    if (!positions) return "持仓列表缺失，不能判断空仓。";
    if (positions.length) return "当前持有 " + positions.map((row) => row.symbol).join("、") + "。";
    return "当前空仓。";
  }

  function nextStep(data) {
    if (failed) return "先重新读取。过期数据不能当作当前许可。";
    if (!data) return "读取完成后会说明下一步。";
    if (!current()) return "先重新读取。过期数据不能当作当前许可。";
    if (data.health?.status === "HALTED") return "如需恢复，先解除停机。解除后不会自动启动交易进程。";
    if (data.health?.status === "AUTH_REQUIRED") return "生成一次性授权，并在 Binance App 确认。";
    if (data.approvalRequest?.canDecide) return "核对本笔数量和报价后，确认或拒绝。";
    if (data.pendingOrder) return "等待订单结果，不要重复提交。";
    if (safety?.entry?.status === "blocked") return safety.entry.reason || "新增买入当前被阻断。";
    if (safety?.entry?.status === "unknown") return "新增买入状态未核实，不能当作可以买入。";
    const positions = positionsOf(data) || [];
    if (positions.length) return "继续监控持仓。周频策略在下周目标改变时换仓或转为现金。";
    const target = data.weeklyEtfDecision?.decision?.target;
    if (target) return "本周目标是 " + target + "。新买入仍需交易时段、授权和风控同时通过。";
    return "等待本周决策。新买入只在美股常规时段考虑。";
  }

  function setText(id, value) { const node = $(id); if (node) node.textContent = value; }

  function renderStatus(data) {
    const ok = current();
    const status = ok ? data.health.status : "STALE";
    $("statusHealth").dataset.tone = status === "RUNNING" ? "ok" : ["HALTED", "STALE", "AUTH_REQUIRED", "DEGRADED"].includes(status) ? "bad" : "warn";
    setText("statusHealthValue", ok ? (healthLabel[status] || "未核实") : "未核实");
    setText("statusModeValue", data?.mode === "live" ? "实盘" : data?.mode === "shadow" ? "模拟" : "未核实");
    const wallet = data?.health?.walletSession?.status;
    $("statusWallet").dataset.tone = wallet === "CONNECTED" ? "ok" : wallet ? "bad" : "warn";
    setText("statusWalletValue", wallet === "CONNECTED" ? "已连接" : wallet === "EXPIRING" ? "即将到期" : wallet ? "已断开" : "未核实");
    setText("statusHeartbeat", "心跳 " + time(data?.health?.updatedAt));
  }

  function renderMetrics(data) {
    const balance = data?.walletBalance;
    const balanceFresh = !failed && fresh(balance?.checkedAt, 300000) && !(balance?.lastCheckFailedAt && Date.parse(balance.lastCheckFailedAt) >= Date.parse(balance.checkedAt));
    const cashFresh = !failed && fresh(balance?.availableUsdtCheckedAt, 300000) && !balance?.availableUsdtStale;
    const positions = current() ? positionsOf(data) : null;
    const totalKnown = balanceFresh && Number.isFinite(balance.totalUsd);
    setText("metricTotal", totalKnown ? "$" + money(balance.totalUsd) : "未核实");
    $("metricTotal").className = positions?.length === 0 && totalKnown ? "bn-result" : "";
    setText("metricCash", cashFresh && Number.isFinite(balance.availableUsdt) ? money(balance.availableUsdt) + " USDT" : "未核实");
    setText("metricPosition", !positions ? "未核实" : positions.length ? positions.map((row) => row.symbol).join("、") : "空仓");
    const holding = positions?.[0];
    const estimate = holding?.unrealizedPnlUsdt;
    $("estimateMetric").hidden = !holding;
    setText("estimateLabel", positions?.length > 1 ? holding.symbol + " 预估盈亏" : "预估盈亏");
    setText("metricEstimate", Number.isFinite(estimate) ? signedPnl(estimate) : "等待首个可卖报价");
    $("metricEstimate").className = Number.isFinite(estimate) ? "bn-result " + (estimate >= 0 ? "green" : "red") : "";
    const pnl = data?.risk?.realizedPnlUsdt;
    setText("metricPnl", Number.isFinite(pnl) ? signedPnl(pnl) : "未核实");
    $("metricPnl").className = Number.isFinite(pnl) ? (pnl >= 0 ? "green" : "red") : "";
  }

  function renderPositions(data) {
    const root = $("position");
    root.replaceChildren();
    if (failed) { root.append(empty("持仓读取失败，不能判断空仓。", true)); return; }
    if (!data) { root.append(empty("正在读取持仓…")); return; }
    if (!current()) { root.append(empty("持仓时点未核实。", true)); return; }
    const positions = positionsOf(data);
    if (!positions) { root.append(empty("持仓列表缺失，不能判断空仓。", true)); return; }
    if (!positions.length) {
      root.append(empty(data.pendingOrder ? "处理中：" + data.pendingOrder.side + " " + data.pendingOrder.symbol : "当前没有策略持仓。这不代表钱包没有其他资产。"));
      return;
    }
    for (const position of positions) {
      const card = document.createElement("article");
      card.className = "bn-position";
      const title = document.createElement("h3");
      title.textContent = position.symbol + (position.shadow ? " · 模拟仓" : "");
      card.append(title);
      const grid = document.createElement("dl");
      grid.className = "bn-position-grid";
      const pnl = position.unrealizedPnlUsdt;
      const rows = [
        ["数量", qty(position.quantity)],
        ["买入成本", money(position.costBasisUsdt) + " USDT"],
        ["可卖价", position.executableMarketPriceUsdt == null ? "等待报价" : money(position.executableMarketPriceUsdt) + " USDT"],
        ["预估盈亏", pnl == null ? "等待首个可卖报价" : signedPnl(pnl) + " · " + pct(position.returnPct)]
      ];
      for (const [label, value] of rows) {
        const wrap = document.createElement("div");
        const dt = document.createElement("dt"); dt.textContent = label;
        const dd = document.createElement("dd"); dd.textContent = value;
        if (label === "预估盈亏" && typeof pnl === "number") dd.className = pnl >= 0 ? "green" : "red";
        wrap.append(dt, dd); grid.append(wrap);
      }
      card.append(grid);
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = position.strategyId === "weekly-etf-dual-momentum-defense"
        ? "周度持仓：下周目标改变时换仓或转为现金。收益跌至 -" + (typeof data.risk?.disasterStopLossPct === "number" ? data.risk.disasterStopLossPct.toFixed(2) : "—") + "% 时触发灾难退出。"
        : "按当前策略规则监控退出。";
      card.append(note);
      root.append(card);
    }
  }

  function empty(text, warning) {
    const node = document.createElement("p");
    node.className = warning ? "bn-empty warning" : "bn-empty";
    node.textContent = text;
    return node;
  }

  function renderStrategy(data) {
    setText("strategyName", strategyName(data?.strategy?.activeStrategyId));
    const weekly = data?.strategy?.activeStrategyId === "weekly-etf-dual-momentum-defense";
    const target = data?.weeklyEtfDecision?.decision?.target;
    setText("strategyTarget", weekly ? (target || "等待本周决策") : "当前策略不是周频轮动");
    setText("strategyRule", weekly
      ? "每周首个美股交易日决策。QQQ / SPY 中选动量更强且通过门槛的一只；都不合格时看 SGOV，否则持有现金。"
      : "以当前运行策略的入场和退出规则为准。");
    setText("riskDaily", data?.risk ? money(data.risk.dailyLossRemainingUsdt) + " USDT" : "未核实");
    setText("riskCap", data?.risk ? money(data.risk.maxTradeUsdt) + " USDT" : "未核实");
  }

  function renderActions(data) {
    const root = $("recentActions");
    root.replaceChildren();
    const rows = [];
    for (const row of data?.recentActions || []) {
      if (!usefulEvents.has(row.event)) continue;
      const last = rows.at(-1);
      if (row.event === "exit_decision" && row.status === "skipped" &&
          last?.row.event === row.event && last.row.status === row.status &&
          ["symbol", "target", "side", "reason"].every((key) => last.row.details?.[key] === row.details?.[key])) {
        last.count++;
        continue;
      }
      if (rows.length === 6) break;
      rows.push({ row, count: 1 });
    }
    if (!rows.length) { root.append(empty("暂无需要关注的交易或决策。")); return; }
    for (const { row, count } of rows) {
      const item = document.createElement("div");
      item.className = "bn-action";
      const when = document.createElement("time");
      when.textContent = time(row.timestamp);
      const body = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = eventLabel[row.event] || row.event;
      const detail = document.createElement("small");
      const side = { BUY: "买入", SELL: "卖出" }[row.details?.side] || row.details?.side;
      detail.textContent = [row.details?.symbol, row.details?.target, side, statusLabel[row.status] || row.status].filter(Boolean).join(" · ") || "—";
      if (count > 1) detail.textContent += " · 连续 " + count + " 次";
      body.append(title, detail);
      item.append(when, body);
      root.append(item);
    }
  }

  function renderApproval(data) {
    const section = $("approvalSection");
    const root = $("approval");
    root.replaceChildren();
    const request = data?.approvalRequest;
    if (!request) { section.hidden = true; submittedApprovalId = null; return; }
    section.hidden = false;
    const panel = document.createElement("div");
    panel.className = "bn-approval";
    const title = document.createElement("h3");
    title.textContent = request.side + " · " + request.symbol;
    panel.append(title);
    const summary = document.createElement("p");
    summary.textContent = request.automaticallyApproved
      ? "已自动审批，等待重新报价与风控复核。本页无需人工操作。"
      : request.canDecide
        ? "请核对本笔数量和报价后确认或拒绝。"
        : (request.displayStatus || "当前不可确认");
    panel.append(summary);
    const grid = document.createElement("dl");
    grid.className = "bn-position-grid";
    const expected = request.side === "BUY" ? qty(request.expectedOutputQty) + " " + request.symbol : money(request.expectedOutputQty) + " USDT";
    for (const [label, value] of [["支付数量", String(request.fromTokenQty ?? "—")], ["预计收到", expected], ["有效期至", time(request.expiresAt)]]) {
      const wrap = document.createElement("div");
      const dt = document.createElement("dt"); dt.textContent = label;
      const dd = document.createElement("dd"); dd.textContent = value;
      wrap.append(dt, dd); grid.append(wrap);
    }
    panel.append(grid);
    if (!request.automaticallyApproved) {
      const requiresAudit = request.audit?.status === "OFFICIAL_RWA_UNSUPPORTED_ACKNOWLEDGED";
      let auditBox = null;
      if (requiresAudit) {
        const check = document.createElement("label");
        check.className = "bn-check";
        auditBox = document.createElement("input");
        auditBox.type = "checkbox";
        auditBox.checked = true;
        check.append(auditBox, document.createTextNode("审计数据不可用：此官方 RWA 标的在 BSC 上没有可用的安全审计数据。我已阅读并仍要继续本笔交易。"));
        panel.append(check);
      }
      const actions = document.createElement("div");
      actions.className = "bn-approval-actions";
      const approve = document.createElement("button");
      approve.type = "button"; approve.className = "bn-approve"; approve.textContent = request.side === "BUY" ? "确认买入" : "确认卖出";
      const reject = document.createElement("button");
      reject.type = "button"; reject.className = "bn-reject"; reject.textContent = "拒绝本次交易";
      const already = submittedApprovalId === request.approvalId;
      const sync = () => { approve.disabled = !request.canDecide || already || (requiresAudit && !auditBox.checked); };
      sync();
      reject.disabled = !request.canDecide || already;
      auditBox?.addEventListener("change", sync);
      approve.addEventListener("click", () => decide(request, "APPROVE", auditBox?.checked === true));
      reject.addEventListener("click", () => decide(request, "REJECT"));
      actions.append(approve, reject);
      panel.append(actions);
      if (already) {
        const done = document.createElement("p");
        done.className = "muted";
        done.textContent = "已提交，等待复核";
        panel.append(done);
      }
    }
    root.append(panel);
  }

  async function decide(request, decision, auditUnavailableAcknowledged = false) {
    try {
      await requestJson("/api/approval-decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          approvalId: request.approvalId,
          decision,
          confirmation: decision + ":" + request.approvalId,
          dyorAcknowledged: decision === "APPROVE",
          auditUnavailableAcknowledged: decision === "APPROVE" && auditUnavailableAcknowledged
        })
      });
      submittedApprovalId = request.approvalId;
      await refresh();
    } catch (error) {
      setText("pageError", "决策未记录：" + error.message);
    }
  }

  async function requestJson(url, options) { return request(url, options); }

  function renderWalletLogin(data) {
    const need = ["AUTH_REQUIRED"].includes(data?.health?.status) || ["EXPIRED", "EXPIRING", "DISCONNECTED"].includes(data?.health?.walletSession?.status);
    $("walletLogin").hidden = !need;
  }

  function renderControls(data) {
    autoApprovalEnabled = data?.autoApproval?.enabled === true;
    const toggle = $("autoApprovalToggle");
    toggle.setAttribute("aria-checked", String(autoApprovalEnabled));
    toggle.textContent = "自动审批：" + (autoApprovalEnabled ? "开" : "关");
    toggle.classList.toggle("auto-on", autoApprovalEnabled);
    const halted = data?.health?.status === "HALTED";
    $("stopButton").hidden = halted;
    $("resumeButton").hidden = !halted;
  }

  function render() {
    const data = snapshot;
    setText("headline", headline(data));
    setText("nextStep", nextStep(data));
    renderStatus(data || {});
    renderMetrics(data);
    renderPositions(data);
    renderStrategy(data);
    renderActions(data);
    renderApproval(data);
    renderWalletLogin(data);
    renderControls(data);
  }

  async function refresh() {
    if (loading) return;
    loading = true;
    $("refreshButton").disabled = true;
    try {
      const [nextSnapshot, nextSafety] = await Promise.all([
        request("/api/snapshot"),
        request("/api/dashboard-safety").catch(() => null)
      ]);
      snapshot = nextSnapshot;
      safety = nextSafety;
      failed = false;
      setText("pageError", "");
    } catch (error) {
      failed = true;
      setText("pageError", "读取失败；未将失败解释为零余额或无持仓。");
    } finally {
      loading = false;
      $("refreshButton").disabled = false;
      render();
    }
  }

  async function pollWalletLogin() {
    const login = await request("/api/wallet-login/status");
    if (login.status === "CONNECTED") {
      setText("walletLoginStatus", "钱包授权成功，等待 Bot 复核连接状态…");
      clearInterval(walletLoginPoll); walletLoginPoll = null;
      await refresh();
    } else if (["FAILED", "EXPIRED"].includes(login.status)) {
      setText("walletLoginStatus", login.error || "授权失败，请重新生成");
      clearInterval(walletLoginPoll); walletLoginPoll = null;
    }
  }

  $("refreshButton").addEventListener("click", refresh);
  $("stopButton").addEventListener("click", async () => {
    if (!window.confirm("确认急停？这会停止 Bot 自动退出监控和在途恢复，不撤回已提交的订单，不自动平仓。")) return;
    await fetch("/api/emergency-stop", { method: "POST" });
    await refresh();
  });
  $("resumeButton").addEventListener("click", async () => {
    if (!window.confirm("确认解除紧急停机？此操作不会自动启动交易进程。")) return;
    await request("/api/emergency-resume", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: "RESUME" }) });
    await refresh();
  });
  $("autoApprovalToggle").addEventListener("click", async () => {
    const enabled = !autoApprovalEnabled;
    if (enabled && !window.confirm("开启后，未来合格订单可在复核后自动执行真实交易。确认开启自动审批？")) return;
    try {
      await request("/api/auto-approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled, confirmation: enabled ? "ENABLE_AUTO_APPROVAL" : "DISABLE_AUTO_APPROVAL" })
      });
    } catch (error) { window.alert(error.message || "自动审批设置失败"); }
    await refresh();
  });
  $("walletLoginStart").addEventListener("click", async () => {
    setText("walletLoginStatus", "正在生成一次性授权…");
    try {
      const login = await request("/api/wallet-login/start", { method: "POST" });
      if (login.status === "CONNECTED") { setText("walletLoginStatus", "钱包已经连接"); return; }
      const link = $("walletLoginLink");
      link.href = login.urlForWeb;
      link.hidden = false;
      setText("walletLoginStatus", "配对码：" + login.pairingCode + " · 请核对后在 Binance App 确认");
      clearInterval(walletLoginPoll);
      walletLoginPoll = setInterval(pollWalletLogin, 2000);
    } catch (error) { setText("walletLoginStatus", error.message || "无法启动钱包登录"); }
  });
  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 10000);
}
