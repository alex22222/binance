export function liveDashboardHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>实时看板 · Agentic Wallet</title>
  <link rel="icon" href="data:,">
  <style>
    :root {
      --bg: #080a0e; --panel: #11151c; --panel-2: #171d26; --line: #29313d;
      --text: #f5f7fa; --muted: #8f9baa; --gold: #f5c14f; --green: #51d6a3;
      --red: #ff6c78; --blue: #78a9ff;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; color: var(--text);
      font-family: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background:
        radial-gradient(circle at 15% -8%, rgba(245,193,79,.13), transparent 31rem),
        radial-gradient(circle at 95% 26%, rgba(120,169,255,.09), transparent 34rem), var(--bg);
    }
    .shell { width: min(1180px, calc(100% - 32px)); margin: 0 auto; }
    header {
      position: sticky; top: 0; z-index: 5; border-bottom: 1px solid rgba(255,255,255,.07);
      background: rgba(8,10,14,.78); backdrop-filter: blur(18px);
    }
    .nav { min-height: 68px; display: flex; align-items: center; justify-content: space-between; gap: 18px; }
    .brand { display: flex; align-items: center; gap: 11px; font-weight: 750; }
    nav, .overview, .top-stats, .heartbeat { display: flex; align-items: center; gap: 16px; }
    nav { margin-right: auto; }
    nav a { padding: 11px 5px; font-size: 14px; color: #b4bfce; text-decoration: none; }
    nav a[aria-current], nav a:hover, .section-head a { color: var(--gold); }
    :focus-visible { outline: 2px solid var(--blue); outline-offset: 3px; }
    .overview { justify-content: space-between; flex-wrap: wrap; margin-bottom: 18px; }
    .setup { max-width: 950px; margin: 7vh auto; display: grid; grid-template-columns: 1fr 1fr; gap: 36px; align-items: center; }
    .setup h1 { font-size: clamp(28px, 4vw, 40px); margin: 12px 0; }
    .setup p { color: #b5c0ce; line-height: 1.7; margin: 12px 0 22px; }
    .setup .panel { padding: 24px; }
    .setup code { display: block; color: var(--gold); background: var(--bg); padding: 14px; border-radius: 8px; overflow-wrap: anywhere; }
    .setup a { background: var(--gold); color: var(--bg); display: inline-block; border-radius: 10px; padding: 12px 18px; text-decoration: none; font-weight: 700; }
    .heartbeat, .section-head a, .section-head .muted { font-size: 13px; }
    .heartbeat { color: var(--muted); gap: 10px; flex-wrap: wrap; }
    .notice:not(:empty), .pending { margin-bottom: 16px; padding: 12px 16px; background: rgba(245,193,79,.06); color: var(--gold); border: 1px solid rgba(245,193,79,.26); border-radius: 12px; line-height: 1.6; font-size: 14px; overflow-wrap: anywhere; }
    .pending { margin: 12px; }
    .mark { width: 34px; height: 34px; display: grid; place-items: center; border-radius: 11px; background: var(--gold); color: #171108; font-weight: 900; }
    .top-stat { display: grid; gap: 5px; }
    .top-stat span { color: var(--muted); font-size: 12px; }
    .top-stat strong { font-size: 17px; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
    .badges { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
    .badge { display: inline-flex; align-items: center; gap: 7px; padding: 7px 10px; border: 1px solid var(--line); border-radius: 999px; color: var(--muted); font: 700 11px ui-monospace, SFMono-Regular, monospace; }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; box-shadow: 0 0 10px currentColor; }
    main { padding: 16px 0 48px; }
    .control-actions { display: flex; gap: 8px; flex-shrink: 0; }
    .control-button { padding: 9px 13px; border: 1px solid var(--line); border-radius: 10px; color: var(--text); background: var(--panel-2); cursor: pointer; font-weight: 720; }
    .control-button.stop { border-color: rgba(255,108,120,.4); color: #ffadb4; background: rgba(255,108,120,.08); }
    .control-button.resume { border-color: rgba(81,214,163,.35); color: var(--green); background: rgba(81,214,163,.07); }
    [hidden] { display: none !important; }
    .control-button:disabled { opacity: .6; cursor: wait; }
    .approval { padding: 16px; }
    .approval-head { display: flex; justify-content: space-between; gap: 18px; align-items: start; }
    .approval-title { font-size: 27px; font-weight: 780; letter-spacing: -.04em; }
    .approval-head .badge { flex-shrink: 0; }
    .approval-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-top: 14px; }
    .approval-cell strong { display: block; margin-top: 7px; font-size: 16px; word-break: break-word; }
    .approval-addresses { margin-top: 12px; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: rgba(8,10,14,.45); }
    .approval-check { display: flex; gap: 11px; align-items: start; margin-top: 18px; padding: 14px; border: 1px solid rgba(245,193,79,.35); border-radius: 12px; color: #d9c998; background: rgba(245,193,79,.055); font-size: 13px; line-height: 1.5; cursor: pointer; }
    .approval-check input { width: 17px; height: 17px; margin: 2px 0 0; accent-color: var(--gold); flex: 0 0 auto; }
    .approval-actions { display: flex; gap: 9px; margin-top: 14px; }
    .approval-button { padding: 11px 16px; border-radius: 10px; cursor: pointer; font-weight: 760; }
    .approval-button.approve { color: #07150f; border: 1px solid var(--green); background: var(--green); }
    .approval-button.reject { color: #ffadb4; border: 1px solid rgba(255,108,120,.4); background: rgba(255,108,120,.08); }
    .approval-button:disabled { cursor: not-allowed; opacity: .45; }
    .approval-result:not(:empty) { margin-top: 12px; color: var(--gold); font-size: 14px; line-height: 1.5; }
    .panel { border: 1px solid var(--line); background: rgba(17,21,28,.88); border-radius: 17px; }
    .label { color: var(--muted); font-size: 12px; }
    .green { color: var(--green); } .red { color: var(--red); } .gold { color: var(--gold); }
    .dashboard-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; align-items: start; }
    .insight-grid { display: grid; grid-template-columns: 1.3fr 1fr; gap: 12px; margin-top: 20px; }
    section { margin: 0; min-width: 0; overflow-wrap: anywhere; }
    .signals-section { grid-column: span 2; }
    .actions-section { grid-column: 3; grid-row: 1 / span 2; }
    @media (min-width: 901px) {
      .reviewing > :first-child { grid-column: span 2; grid-row: 1 / span 2; }
      .reviewing .actions-section { grid-row: 2 / span 2; }
      .reviewing .approval-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
      .reviewing .timeline { max-height: 480px; }
    }
    .section-head { display: flex; align-items: end; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
    h2 { margin: 0; font-size: 18px; letter-spacing: -.03em; }
    .muted { color: var(--muted); }
    .position { padding: 16px; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; align-items: center; }
    .position-symbol { font-size: 24px; font-weight: 780; letter-spacing: -.045em; }
    .position > :first-child, .position > :last-child { grid-column: 1 / -1; }
    .position > :last-child strong { font-size: 15px; line-height: 1.6; }
    .contract { margin-top: 7px; color: var(--muted); font: 11px ui-monospace, SFMono-Regular, monospace; word-break: break-all; }
    .position-cell strong { display: block; margin-top: 7px; font-size: 19px; }
    .empty { min-height: 92px; display: grid; place-items: center; padding: 16px; text-align: center; color: #acb7c4; line-height: 1.6; font-size: 14px; }
    .signals { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); overflow: hidden; }
    .signal { min-height: 94px; padding: 12px; border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); }
    .signal:nth-child(5n) { border-right: 0; }
    .signal-name { display: flex; justify-content: space-between; align-items: baseline; gap: 4px; flex-wrap: wrap; font-weight: 750; }
    .signal-name span:last-child { font-size: 12px; font-weight: 500; }
    .signal-main { margin-top: 12px; font-size: 18px; letter-spacing: -.035em; }
    .signal-meta { margin-top: 7px; color: var(--muted); font-size: 12px; }
    .timeline { max-height: 354px; overflow: auto; }
    .event { padding: 12px; border-bottom: 1px solid var(--line); font-size: 14px; }
    .event summary { cursor: pointer; }
    .event:last-child { border-bottom: 0; }
    .event time { color: var(--muted); font: 12px ui-monospace, SFMono-Regular, monospace; margin-right: 10px; }
    .event-details { margin-top: 8px; color: var(--muted); font: 12px/1.5 ui-monospace, SFMono-Regular, monospace; white-space: pre-wrap; }
    .event-status { display: block; color: var(--blue); font-size: 12px; margin: 5px 0 0 18px; }
    .event-status.failed { color: var(--red); }
    .policy-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1px; background: var(--line); border-radius: 17px; overflow: hidden; }
    .policy-item { min-height: 84px; padding: 12px; background: rgba(17,21,28,.95); }
    .policy-item strong { display: block; margin-top: 7px; font-size: 13px; line-height: 1.45; }
    .workflow { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; padding: 12px; }
    .workflow-step { min-height: 84px; padding: 10px 8px; border: 1px solid var(--line); border-radius: 10px; color: var(--muted); }
    .workflow-step.active { border-color: rgba(81,214,163,.45); color: var(--green); background: rgba(81,214,163,.06); }
    .workflow-step strong { display: block; margin-top: 8px; color: inherit; font-size: 12px; }
    @media (max-width: 900px) {
      .dashboard-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .signals-section { grid-column: span 2; }
      .actions-section { grid-column: span 2; grid-row: auto; }
      .insight-grid { grid-template-columns: 1fr; }
      .signals { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .signal:nth-child(5n) { border-right: 1px solid var(--line); }
      .signal:nth-child(2n) { border-right: 0; }
    }
    @media (max-width: 760px) {
      .setup { grid-template-columns: minmax(0, 1fr); margin: 16px auto; gap: 24px; }
      .setup .panel { padding: 18px; }
      .shell { width: calc(100% - 24px); }
      .nav { flex-wrap: wrap; gap: 4px; padding-top: 9px; }
      .brand { font-size: 14px; gap: 7px; }
      nav { order: 3; width: 100%; justify-content: space-around; gap: 0; }
      .badges { gap: 4px; align-items: center; }
      .badge { padding: 6px 7px; }
      .control-button { padding: 9px; }
      .overview { gap: 12px; }
      .heartbeat, .top-stats { width: 100%; justify-content: space-between; gap: 6px; }
      .top-stat strong { font-size: 14px; }
      .heartbeat { font-size: 12px; }
      .dashboard-grid { grid-template-columns: minmax(0, 1fr); gap: 18px; }
      .signals-section { grid-column: auto; }
      .actions-section { grid-column: auto; }
      .policy-grid { grid-template-columns: 1fr 1fr; }
      .approval-actions button { flex: 1; padding: 12px 6px; }
      .approval-cell strong, .position-cell strong { font-size: 14px; }
      .approval-title { font-size: 22px; }
      .approval { padding: 13px; }
    }
    @media (max-width: 430px) {
      .brand span:last-child { display: none; }
      .top-stat strong { font-size: 13px; }
    }
  </style>
</head>
<body>
  <header>
    <div class="shell nav">
      <div class="brand"><span class="mark">A</span><span>Agentic Wallet</span></div>
      <nav aria-label="主导航">
        <a href="/" aria-current="page">实时看板</a>
        <a href="/strategy">策略与复盘</a>
        <a href="/health/daily">个人健康</a>
      </nav>
      <div class="badges">
        <span class="badge" id="mode" hidden></span>
        <span class="badge" id="health"><span class="dot"></span><span>连接中</span></span>
        <div class="control-actions">
          <button class="control-button stop" id="stopButton" type="button" hidden>紧急停机</button>
          <button class="control-button resume" id="resumeButton" type="button" hidden>解除停机</button>
        </div>
      </div>
    </div>
  </header>
  <main class="shell">
    <section class="setup" id="setup" hidden>
      <div>
        <strong class="gold">Agentic Wallet · 首次使用</strong>
        <h1>本地看板已就绪</h1>
        <p>未找到 config.json。你可以先用示例配置查看策略和风控规则，无需登录钱包或启动机器人。</p>
        <a href="/strategy#strategy">预览策略规则 →</a>
      </div>
      <div class="panel">
        <h2>连接本机状态</h2>
        <p>在项目根目录复制示例配置，默认使用 SHADOW 模拟模式。</p>
        <code>cp -n config.example.json config.json</code>
        <p>核对配置后重新读取。看板只读取已有记录，不会启动交易进程。</p>
        <button type="button" class="control-button" id="reloadConfig">重新读取配置</button>
      </div>
    </section>
    <div class="overview" id="overview">
      <div class="top-stats">
        <span class="top-stat"><span>已实现盈亏<span id="riskDate"></span></span><strong id="realizedPnl">—</strong></span>
        <span class="top-stat"><span>日亏余量</span><strong id="dailyLossRemaining">—</strong></span>
        <span class="top-stat"><span>单笔上限</span><strong id="maxTrade">—</strong></span>
      </div>
      <div class="heartbeat">
        <span id="heartbeat">正在读取本机状态…</span>
        <button type="button" class="control-button" id="refreshButton">刷新</button>
      </div>
    </div>
    <div class="notice" id="lastError" role="alert"></div>
    <div class="notice" id="controlResult" role="status"></div>
    <div id="snapshot" hidden>
    <div class="dashboard-grid">
    <section>
      <div class="section-head"><h2 id="approvalTitle">逐笔审批</h2><span id="expires" class="muted"></span></div>
      <div class="panel" id="approval"></div>
    </section>

    <section>
      <div class="section-head"><h2>持仓记录</h2></div>
      <div class="panel" id="position"></div>
    </section>

    <section class="signals-section">
      <div class="section-head"><h2>15 分钟信号</h2><span class="muted">各标的最近一次评估</span></div>
      <div class="panel signals" id="signals"></div>
    </section>

    <section class="actions-section">
      <div class="section-head"><h2>最近动作</h2><span class="muted" id="timelineHint">展开查看详情</span></div>
      <div class="panel timeline" id="timeline"></div>
    </section>
    </div>
    <div class="insight-grid">
      <section>
        <div class="section-head"><h2>策略与风控</h2><a href="/strategy#strategy">查看规则</a></div>
        <div id="strategyRisk"></div>
      </section>
      <section>
        <div class="section-head"><h2>执行流程</h2></div>
        <div class="panel" id="workflow"></div>
      </section>
    </div>
    </div>
  </main>
  <script>
    const money = (value) => value == null ? "—" : Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const pct = (value) => value == null ? "—" : (Number(value) >= 0 ? "+" : "") + Number(value).toFixed(3) + "%";
    const time = (value) => value ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "—";
    const byId = (id) => document.getElementById(id);
    const el = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text != null) node.textContent = text;
      return node;
    };
    function renderPosition(data) {
      const root = document.getElementById("position");
      root.replaceChildren();
      if (!data.position) {
        const copy = data.pendingOrder ? "订单结果待核实，暂无已确认仓位" :
          data.health.heartbeatAgeMs == null ? "等待首次心跳，持仓尚未核实" : "上次记录为空仓";
        root.append(el("div", "empty", copy));
        return;
      }
      const position = data.position;
      const row = el("div", "position");
      const identity = el("div");
      identity.append(
        el("div", "position-symbol", position.symbol + " · " + (position.shadow ? "模拟仓位" : position.shadow === false ? "实盘记录" : "模式待核实")),
        el("div", "contract", position.address),
        el("div", "contract", "最近卖出报价时间 " + time(position.lastQuoteAt))
      );
      row.append(identity);
      const pnlText = position.unrealizedPnlUsdt == null
        ? "等待完整报价和成本"
        : (position.unrealizedPnlUsdt >= 0 ? "+" : "") + money(position.unrealizedPnlUsdt) + " USDT · " + pct(position.returnPct);
      const riskText = position.initialRiskPct == null
        ? "等待风险参数"
        : "R " + pct(position.initialRiskPct) + " · 峰值 " + pct(position.peakReturnPct) +
          " · 成本下限 " + pct(position.profitFloorPct) +
          " · 保护 " + (position.trailingStopPct == null ? "未启用" : pct(position.trailingStopPct));
      [
        ["数量", position.quantity ?? "—"],
        ["成本", money(position.costBasisUsdt) + " USDT"],
        ["上次卖出报价", money(position.lastQuoteProceedsUsdt) + " USDT"],
        ["未实现盈亏", pnlText],
        ["动态风控", riskText]
      ].forEach(([label, value], index) => {
        const cell = el("div", "position-cell");
        cell.append(el("span", "label", label), el("strong", index === 3 && position.unrealizedPnlUsdt != null ? (position.unrealizedPnlUsdt >= 0 ? "green" : "red") : "", value));
        row.append(cell);
      });
      root.append(row);
    }
    const approvalLabels = {
      PENDING_CONFIRMATION: "待确认", APPROVED_PENDING_REVALIDATION: "已批准，待复核",
      APPROVED: "已批准", REJECTED: "已拒绝", EXPIRED: "已过期", INVALID: "决策无效"
    };
    let approvalKey;
    function renderApproval(data) {
      const root = document.getElementById("approval");
      const request = data.approvalRequest;
      document.querySelector(".dashboard-grid").classList.toggle("reviewing", Boolean(request));
      byId("expires").textContent = request?.canDecide
        ? "剩余 " + Math.max(0, Math.ceil((Date.parse(request.expiresAt) - Date.parse(data.generatedAt)) / 1000)) + " 秒" : "";
      // Keep focus and acknowledgement only while the exact review context is unchanged.
      const order = data.pendingOrder;
      const key = JSON.stringify([request, data.strategy.slippagePct, order]);
      if (request && key === approvalKey && root.querySelector(".approval")?.dataset.approvalId === request.approvalId) return;
      approvalKey = key;
      root.replaceChildren();
      byId("approvalTitle").textContent = order ? "订单跟踪" : "逐笔审批";
      if (order) {
        const status = {
          SUBMITTING: "提交中，尚未确认",
          SUBMITTED: "已提交，等待成交结果",
          AMBIGUOUS: "提交结果不明，等待核对。请勿重复下单。",
          REVIEW_REQUIRED: "需人工核对订单记录，核实前请勿重试。"
        };
        const pending = el("div", "pending");
        pending.append(el("strong", "", order.side + " · " + order.symbol),
          el("div", "", status[order.status] || "订单状态待核实"),
          el("div", "contract", order.orderId ? "订单号 " + order.orderId : "意图编号 " + (order.intentId || "—")));
        if (order.reviewReason) pending.append(el("div", "contract", order.reviewReason));
        root.append(pending);
      }
      if (!request) {
        const copy = data.mode === "shadow" ? "当前为 SHADOW 模拟，无需逐笔审批，不会广播交易。"
          : data.health.heartbeatAgeMs == null ? "等待机器人上报审批状态" : "暂无待确认订单";
        if (!order) root.append(el("div", "empty", copy));
        const last = data.lastApprovalDecision;
        if (last) root.append(el("div", "empty", "上次审批 · " + last.side + " " + last.symbol + " · " +
          (approvalLabels[last.status] || last.status) + " · " + time(last.decidedAt) + "。成交情况请核对订单记录。"));
        return;
      }
      const panel = el("div", "approval");
      panel.dataset.approvalId = request.approvalId;
      panel.dataset.status = request.displayStatus;
      const head = el("div", "approval-head");
      const identity = el("div");
      identity.append(
        el("div", "approval-title " + (request.side === "BUY" ? "green" : "gold"), request.side + " · " + request.symbol),
        el("div", "contract", request.address)
      );
      head.append(identity, el("span", "badge " + (request.canApprove ? "gold" : ""), approvalLabels[request.displayStatus] || request.displayStatus));
      panel.append(head);
      const grid = el("div", "approval-grid");
      const expected = request.side === "BUY"
        ? String(request.expectedOutputQty) + " " + request.symbol
        : money(request.expectedOutputQty) + " USDT";
      [
        ["支付数量", request.fromTokenQty + (request.side === "BUY" ? " USDT" : " " + request.symbol)],
        ["预计收到", expected],
        ...(request.side === "BUY"
          ? [["报价往返成本", pct(request.roundTripCostPct)], ["全成本估算", pct(request.allInCostPct)], ["15 分钟趋势", pct(request.trend15mPct)]]
          : [["预计回报", pct(request.expectedReturnPct)], ["移动保护线", pct(request.trailingStopPct)], ["退出原因", request.reason || "—"]]),
        ["初始风险 R", pct(request.initialRiskPct)],
        ["报价时间", time(request.quoteTimestamp)],
        ["有效期至", time(request.expiresAt)]
      ].forEach(([label, value]) => {
        const cell = el("div", "approval-cell");
        cell.append(el("span", "label", label), el("strong", "", value));
        grid.append(cell);
      });
      panel.append(grid);
      const addresses = el("div", "approval-addresses");
      addresses.append(
        el("div", "label", "完整合约地址"),
        el("div", "contract", "来源：" + request.fromToken),
        el("div", "contract", "目标：" + request.toToken),
        el("div", "contract", "审计：" + (request.audit?.riskLevel || request.audit?.status || "未记录")),
        el("div", "contract", "滑点：" + data.strategy.slippagePct + "% · MEV保护：开 · Gas：HIGH · 审批编号：" + request.approvalId)
      );
      panel.append(addresses);
      const requiresAuditAcknowledgement = request.audit?.status === "OFFICIAL_RWA_UNSUPPORTED_ACKNOWLEDGED";
      let auditAcknowledgement = null;
      if (requiresAuditAcknowledgement && request.canApprove) {
        const check = el("label", "approval-check");
        auditAcknowledgement = el("input");
        auditAcknowledgement.type = "checkbox";
        const copy = el("span", "", "审计数据不可用：此官方 RWA 标的在 BSC 上没有可用的安全审计数据。我已阅读并仍要继续本笔交易。");
        check.append(auditAcknowledgement, copy);
        panel.append(check);
      }
      const actions = el("div", "approval-actions");
      const approve = el("button", "approval-button approve", request.side === "BUY" ? "确认买入" : "确认卖出");
      const reject = el("button", "approval-button reject", "拒绝本次交易");
      approve.type = "button";
      reject.type = "button";
      const message = el("div", "approval-result");
      message.setAttribute("role", "status");
      if (request.canDecide) {
        message.textContent = request.canApprove
          ? "确认即表示已自行研究并核对本笔交易。复核通过后将提交真实交易，链上操作不可撤销。"
          : "当前仅可拒绝。请核对运行状态、配置模式和持仓。";
      } else if (request.displayStatus === "APPROVED_PENDING_REVALIDATION") {
        message.textContent = "审批已提交，等待机器人复核。尚未确认成交。";
      } else {
        message.textContent = (approvalLabels[request.displayStatus] || "请求已关闭") + "，无需重复操作。";
      }
      const updateApproveState = () => {
        approve.disabled = !request.canApprove || (requiresAuditAcknowledgement && (auditAcknowledgement.disabled || !auditAcknowledgement.checked));
      };
      updateApproveState();
      reject.disabled = !request.canDecide;
      auditAcknowledgement?.addEventListener("change", updateApproveState);
      const submit = async (decision) => {
        approve.disabled = reject.disabled = true;
        if (auditAcknowledgement) auditAcknowledgement.disabled = true;
        message.textContent = "正在记录本次决定…";
        try {
          const result = await decideApproval(request, decision, auditAcknowledgement?.checked === true);
          panel.dataset.status = result.status;
          message.textContent = result.status === "REJECTED" ? "已拒绝本次交易" : "审批已提交，等待机器人复核。";
        } catch (error) {
          message.textContent = error.message;
          const recheck = el("button", "control-button", "重新核对状态");
          recheck.type = "button";
          recheck.addEventListener("click", () => {
            approvalKey = null;
            refresh();
          });
          actions.replaceChildren(recheck);
        }
        await refresh();
      };
      approve.addEventListener("click", () => submit("APPROVE"));
      reject.addEventListener("click", () => submit("REJECT"));
      actions.append(approve, reject);
      panel.append(message, actions);
      root.append(panel);
    }
    async function decideApproval(request, decision, auditUnavailableAcknowledged = false) {
      const response = await fetch("/api/approval-decision", {
        method: "POST",
        signal: AbortSignal.timeout(10000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          approvalId: request.approvalId,
          decision,
          confirmation: decision + ":" + request.approvalId,
          dyorAcknowledged: decision === "APPROVE",
          auditUnavailableAcknowledged: decision === "APPROVE" && auditUnavailableAcknowledged
        })
      }).catch(() => null);
      const result = await response?.json().catch(() => null);
      if (response?.status === 400 || response?.status === 409) throw new Error("决策未记录，审批条件已变化。请核对最新状态。");
      const expected = decision === "APPROVE" ? "APPROVED_PENDING_REVALIDATION" : "REJECTED";
      if (!response?.ok || !result?.success || result.status !== expected || result.approvalId !== request.approvalId || result.decision !== decision) {
        throw new Error("决策结果尚未核实，请先核对审批记录，勿重复提交。");
      }
      return result;
    }
    function renderSignals(data) {
      const root = document.getElementById("signals");
      root.replaceChildren();
      if (!Object.keys(data.signals).length) {
        const empty = el("div", "empty", "等待首次评估 · 已配置 " + data.strategy.symbols.length + " 个标的");
        empty.style.gridColumn = "1 / -1";
        root.append(empty);
        return;
      }
      data.strategy.symbols.forEach((symbol) => {
        const signal = data.signals[symbol];
        const costsCovered = signal?.costCoverageAllowed === true;
        const label = !signal ? "等待" : signal.status === "failed" ? "评估失败" :
          signal.reason === "cooldown" ? "冷却中" : costsCovered ? "成本已覆盖" : "未通过";
        const card = el("article", "signal");
        const name = el("div", "signal-name");
        name.append(
          el("span", "", symbol),
          el("span", costsCovered ? "green" : signal ? "red" : "muted", label)
        );
        card.append(name);
        card.append(el("div", "signal-main " + ((signal?.trend15mPct || 0) >= data.strategy.minTrend15mPct ? "green" : ""), signal ? pct(signal.trend15mPct) : "—"));
        card.append(el(
          "div",
          "signal-meta",
          signal?.status === "failed" ? "请查看最近动作" :
            (signal?.upMinutes ?? "—") + "/15 ↑ · 成本 " + pct(signal?.allInCostPct)
        ));
        if (signal) card.append(el("div", "signal-meta", time(signal.timestamp)));
        root.append(card);
      });
    }
    const eventLabels = {
      candidate_selected: "选中候选", candidate_evaluated: "评估候选", candidate_evaluation: "评估候选",
      candidate_rejected: "未通过筛选", trade_approval: "逐笔审批", order_intent: "订单意图",
      buy_submission: "买入提交", sell_submission: "卖出提交", pending_order: "订单跟踪",
      order_recovery: "订单核对", entry_decision: "入场判断", exit_decision: "退出判断",
      emergency_stop: "紧急停机", cycle: "监控周期", state_saved: "保存状态", external_api_call: "外部数据请求",
      feishu_notification: "飞书通知", position_change: "仓位变化", startup: "启动", shutdown: "退出", mock_trade: "模拟交易"
    };
    const actionStatus = {
      simulated: "模拟", succeeded: "成功", skipped: "跳过", started: "开始", failed: "失败",
      approved: "已批准", rejected: "已拒绝", submitted: "已提交", finished: "已完成", waiting: "等待中",
      requested: "待确认", invalidated: "已失效", closed: "已关闭", activated: "已生效", cleared: "已解除"
    };
    let latestActions;
    function renderTimeline(data) {
      const root = document.getElementById("timeline");
      const key = JSON.stringify(data.recentActions);
      if (key === latestActions) return;
      if (root.querySelector("details[open]")) {
        byId("timelineHint").textContent = "有新动作，收起详情后更新";
        return;
      }
      byId("timelineHint").textContent = "展开查看详情";
      latestActions = key;
      root.replaceChildren();
      if (!data.recentActions.length) {
        root.append(el("div", "empty", "暂无动作记录"));
        return;
      }
      data.recentActions.forEach((record) => {
        const row = el("details", "event");
        const summary = el("summary");
        const title = [record.details?.symbol, eventLabels[record.event] || record.event].filter(Boolean).join(" · ");
        summary.append(el("time", "", time(record.timestamp)), el("strong", "", title),
          el("span", record.status === "failed" ? "event-status failed" : "event-status", actionStatus[record.status] || record.status));
        row.append(summary, el("div", "event-details", record.event + " · " + record.status + " " + JSON.stringify(record.details, null, 2)));
        root.append(row);
      });
    }
    function renderStrategyRisk(data) {
      const root = document.getElementById("strategyRisk");
      root.replaceChildren();
      const policy = el("div", "policy-grid");
      const items = [
        ["入场", data.strategy.entryIntervalMinutes + " 分钟 · ≥ " + pct(data.strategy.minTrend15mPct) + " · " + data.strategy.minDirectionalMinutes + "/15 上涨"],
        ["成本", "报价 ≤ " + pct(data.strategy.maxRoundTripCostPct) + " · 预留 " + pct(data.strategy.slippageReservePct) + " · 净边 ≥ " + pct(data.strategy.minNetEdgePct)],
        ["初始止损", data.strategy.atrStopMultiplier + "×ATR15 或成本" + pct(data.strategy.initialStopCostBufferPct) + " · " + pct(data.risk.minInitialStopPct) + "–" + pct(data.risk.maxInitialStopPct)],
        ["盈利保护", "+" + data.risk.profitProtectionR + "R 启动 · " + data.strategy.trailingAtrMultiplier + "×ATR15 回撤"],
        ["止盈 / 失效", "+" + data.risk.finalTakeProfitR + "R · " + data.strategy.signalReviewHours + "h 信号失效且 < " + data.strategy.signalReviewMinR + "R"],
        ["硬风控", "单笔 " + money(data.risk.maxTradeUsdt) + " · 日亏 " + money(data.risk.dailyLossLimitUsdt) + " · " + data.risk.maxOpenPositions + " 仓 · 灾难止损 " + pct(-data.risk.disasterStopLossPct)]
      ];
      items.forEach(([label, value]) => {
        const item = el("div", "policy-item");
        item.append(el("span", "label", label), el("strong", "", value));
        policy.append(item);
      });
      root.append(policy);
    }
    function renderWorkflow(data) {
      const root = document.getElementById("workflow");
      root.replaceChildren();
      const live = data.mode === "live";
      const steps = [data.strategy.entryIntervalMinutes + " 分钟扫描", "趋势、成本与审计", "准备报价",
        live ? "逐笔确认" : "模拟决策", live ? "复核与订单跟踪" : "模拟执行", data.strategy.pollSeconds + " 秒退出检查"];
      let stage = -1;
      if (data.health.status === "RUNNING") {
        if (data.pendingOrder) {
          if (data.pendingOrder.status === "SUBMITTED") stage = 4;
        } else if (data.approvalRequest) {
          if (data.approvalRequest.canApprove) stage = 3;
        } else if (data.position) stage = 5;
      }
      const workflow = el("div", "workflow");
      steps.forEach((label, index) => {
        const item = el("div", "workflow-step" + (index === stage ? " active" : ""));
        item.append(el("span", "label", String(index + 1)), el("strong", "", label));
        workflow.append(item);
      });
      root.append(workflow);
    }
    const healthLabels = {
      RUNNING: "心跳正常", WAITING: "等待心跳", STOPPED: "暂无新心跳", STALE: "心跳异常",
      HALTED: "已设停机标记", AUTH_REQUIRED: "需要登录", DEGRADED: "运行异常"
    };
    const healthHelp = {
      WAITING: "看板已连接，尚未收到机器人心跳。请检查机器人是否已启动及状态文件路径。",
      STOPPED: "停机或退出后尚无新心跳。请先核对钱包、持仓与订单，再决定是否手动启动。",
      STALE: "心跳时间异常，以下为历史记录。请检查进程、系统时间和最近动作。",
      HALTED: "紧急停机标记已生效。解除前请核对停机原因、钱包与未完成订单。",
      AUTH_REQUIRED: "钱包会话已过期。请在本机重新登录并等待新心跳。",
      DEGRADED: "最近一轮检查失败，请查看最近动作。"
    };
    let refreshNumber = 0;
    async function refresh() {
      const number = ++refreshNumber;
      const health = byId("health");
      byId("refreshButton").disabled = true;
      try {
        const response = await fetch("/api/snapshot", { cache: "no-store", signal: AbortSignal.timeout(8000) });
        const data = await response.json();
        if (number !== refreshNumber) return;
        if (!response.ok) throw data;
        byId("setup").hidden = true;
        byId("overview").hidden = false;
        const { status, updatedAt, lastError, walletSession, emergencyStop } = data.health;
        const halted = status === "HALTED";
        byId("mode").hidden = false;
        byId("mode").textContent = "配置 " + data.mode.toUpperCase();
        health.className = "badge " + (status === "RUNNING" ? "green" : ["WAITING", "STOPPED"].includes(status) ? "gold" : "red");
        health.querySelector("span:last-child").textContent = healthLabels[status] || status;
        byId("stopButton").hidden = halted;
        byId("resumeButton").hidden = !halted;
        byId("heartbeat").textContent = (updatedAt ? "上次心跳 " + time(updatedAt) : "尚无心跳") + " · 北京时间";
        const notes = [
          healthHelp[status], halted && emergencyStop?.reason, lastError,
          walletSession?.status === "EXPIRING" && "钱包会话即将到期。",
          data.position && data.position.shadow !== (data.mode === "shadow") && "仓位与配置模式不符，请核对状态文件。"
        ].filter(Boolean).join(" ");
        if (byId("lastError").textContent !== notes) byId("lastError").textContent = notes;
        const pnl = data.risk.realizedPnlUsdt;
        byId("realizedPnl").textContent = pnl == null ? "—" : (pnl >= 0 ? "+" : "") + money(pnl) + " USDT";
        byId("realizedPnl").className = pnl == null ? "" : pnl >= 0 ? "green" : "red";
        byId("dailyLossRemaining").textContent = data.risk.dailyLossRemainingUsdt == null ? "—" : money(data.risk.dailyLossRemainingUsdt) + " USDT";
        byId("maxTrade").textContent = money(data.risk.maxTradeUsdt) + " USDT";
        byId("riskDate").textContent = data.risk.date ? " · " + data.risk.date : "";
        renderApproval(data);
        renderPosition(data);
        renderSignals(data);
        renderTimeline(data);
        renderStrategyRisk(data);
        renderWorkflow(data);
        byId("snapshot").hidden = false;
      } catch (error) {
        if (number !== refreshNumber) return;
        const missing = error?.code === "CONFIG_MISSING";
        const setup = missing && !error.custom && byId("snapshot").hidden;
        byId("setup").hidden = !setup;
        byId("overview").hidden = setup;
        health.className = setup ? "badge gold" : "badge red";
        health.querySelector("span:last-child").textContent = missing ? "缺少配置" : "刷新失败";
        const warning = missing ? "配置文件无法读取，请核对 " + (error.custom ? "BOT_CONFIG" : "config.json") + " 路径后刷新。"
          : "无法读取最新状态，请检查本地看板、配置和运行日志。如需紧急停机，可在同一配置下运行 npm run emergency-stop。";
        byId("lastError").textContent = setup ? "" : warning + (byId("snapshot").hidden ? "" : "以下为上次记录，审批已暂停。");
        byId("resumeButton").hidden = true;
        if (missing) byId("stopButton").hidden = true;
        if (byId("snapshot").hidden) byId("heartbeat").textContent = "尚未取得状态";
        approvalKey = null;
        byId("approval").querySelectorAll("input,button").forEach((control) => { control.disabled = true; });
        byId("expires").textContent = "";
      } finally {
        if (number === refreshNumber) byId("refreshButton").disabled = false;
      }
    }
    async function changeStop(stop) {
      const question = stop ? "确认紧急停机？停机标记将持续生效，不会自动平仓或撤单。" : "确认解除停机标记？此操作不会自动启动交易进程。";
      if (!window.confirm(question)) return;
      byId("stopButton").disabled = byId("resumeButton").disabled = true;
      const message = byId("controlResult");
      message.textContent = "正在核对停机状态…";
      try {
        const response = await fetch(stop ? "/api/emergency-stop" : "/api/emergency-resume", {
          method: "POST",
          signal: AbortSignal.timeout(10000),
          headers: { "Content-Type": "application/json" },
          body: stop ? undefined : JSON.stringify({ confirm: "RESUME" })
        });
        const result = await response.json();
        if (!response.ok || !result.success || result.emergencyStop !== stop) throw new Error();
        message.textContent = stop ? "已写入停机标记。请核对进程和未完成订单。" : "停机标记已解除，本操作未启动机器人。";
      } catch {
        message.textContent = "未能确认" + (stop ? "停机" : "解除停机") + "结果，请核对本地停机标记与进程状态。";
      }
      await refresh();
      byId("stopButton").disabled = byId("resumeButton").disabled = false;
    }
    byId("stopButton").addEventListener("click", () => changeStop(true));
    byId("resumeButton").addEventListener("click", () => changeStop(false));
    byId("refreshButton").addEventListener("click", refresh);
    byId("reloadConfig").addEventListener("click", async () => {
      await refresh();
      if (!byId("setup").hidden) byId("lastError").textContent = "仍未找到 config.json，请确认已在看板所在项目中保存配置。";
    });
    refresh();
    setInterval(() => { if (byId("setup").hidden && !byId("refreshButton").disabled) refresh(); }, 3000);
  </script>
</body>
</html>`;
}
