import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputPath = resolve(projectRoot, "artifacts", "strategy-mock-dashboard.html");

async function loadLatestMock() {
  const mockDirectory = resolve(projectRoot, "state", "mock-trades");
  const files = await readdir(mockDirectory).catch((error) => error.code === "ENOENT" ? [] : Promise.reject(error));
  const records = await Promise.all(files.filter((file) => file.endsWith(".json")).map(async (file) => (
    JSON.parse(await readFile(resolve(mockDirectory, file), "utf8"))
  )));
  return records
    .filter((record) => record.mode === "mock" && record.runId && Number.isFinite(Date.parse(record.completedAt)))
    .sort((left, right) => Date.parse(right.completedAt) - Date.parse(left.completedAt))[0];
}

async function loadTimeline(runId, traceFile) {
  const content = await readFile(resolve(projectRoot, traceFile), "utf8")
    .catch((error) => error.code === "ENOENT" ? "" : Promise.reject(error));
  return content
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((record) => record.runId === runId)
    .sort((left, right) => left.sequence - right.sequence);
}

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[character]));

const dateTime = (value) => new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
const time = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const money = (value) => Number.isFinite(value) ? value.toFixed(2) : "—";
const signed = (value) => (value > 0 ? "+" : "") + money(value);
const tradeEvents = new Set(["buy_submission", "position_change", "exit_decision", "sell_submission"]);
const eventMap = {
  startup: "启动模拟",
  mock_trade: "模拟往返",
  external_api_call: "读取官方合约数据",
  buy_submission: "模拟买入",
  position_change: "模拟持仓变化",
  exit_decision: "退出条件触发",
  sell_submission: "模拟卖出",
  feishu_notification: "飞书通知",
  mock_result_saved: "保存模拟结果"
};

function renderEvent(record) {
  const trade = tradeEvents.has(record.event);
  const category = trade ? "trade" : (record.status === "succeeded" ? "success" : "system");
  const title = eventMap[record.event] || record.event;
  return `<article class="event ${category}" data-category="${trade ? "trade" : "system"}">
    <div class="event-time">${time.format(new Date(record.timestamp))}</div>
    <div class="rail"><span class="rail-dot"></span></div>
    <div class="event-main">
      <div class="event-title">${escape(String(record.sequence).padStart(2, "0"))} · ${escape(title)}</div>
      <div class="event-desc">${escape(record.status)}</div>
      <details><summary>原始详情</summary><pre>${escape(JSON.stringify(record.details, null, 2))}</pre></details>
    </div>
  </article>`;
}

export function buildDashboard({ config, mock, timeline = [], generatedAt, preview = false, liveLink = false }) {
  const metrics = [
    ["单笔上限", money(config.maxTradeUsdt) + " USDT"],
    ["日亏损停止", "−" + money(config.dailyLossLimitUsdt) + " USDT"],
    ["最大持仓", config.maxOpenPositions + " 个"],
    ["入场周期", config.entryIntervalMinutes + " 分钟"]
  ];
  const gates = [
    ["市场状态", "仅接受 openState=true 且 reasonCode=TRADING。"],
    ["15 分钟趋势", "闭合 1 分钟 K 线累计涨幅 ≥ " + config.minTrend15mPct + "%。"],
    ["方向一致性", "最近 15 次变化至少 " + config.minDirectionalMinutes + " 次上涨。"],
    ["可执行成本", `往返报价成本 ≤ ${config.maxRoundTripCostPct}%。计入滑点预留和 Gas 后，信号与目标净收益均需 ≥ ${config.minNetEdgePct}%。`],
    ["安全与来源", config.allowUnsupportedAuditForOfficialRwa
      ? "仅限官方 BSC RWA 合约。实盘审计不受支持时，须逐笔确认风险。"
      : "仅限通过安全审计的官方 BSC RWA 合约。"]
  ];
  const exits = [
    ["stop", "初始止损", "−1R", `R 取决于 ATR 与往返总成本，最低 ${config.minInitialStopPct}%，超过 ${config.maxInitialStopPct}% 则放弃入场。`],
    ["take", "最终止盈", "+" + config.finalTakeProfitR + "R", `达到 +${config.profitProtectionR}R 后启动移动止盈保护。`],
    ["", "再入冷却", config.reentryCooldownMinutes + " 分钟", "同一标的退出后需重新通过入场检查。"]
  ];
  const safety = mock ? [
    ["钱包访问", mock.walletAccess],
    ["链上广播", mock.onchainBroadcast],
    ["已发送飞书通知", mock.notificationSent]
  ] : [];
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>策略与模拟复盘 · Agentic Strategy Lab</title>
  <link rel="icon" href="data:,">
  <style>
    :root {
      --bg: #07090d;
      --panel: #10141b;
      --panel-2: #151b24;
      --line: #27303d;
      --text: #f5f7fa;
      --muted: #8f9aaa;
      --gold: #f6c453;
      --green: #55d6a8;
      --red: #ff6b74;
      --blue: #73a7ff;
      --radius: 18px;
    }
    * { box-sizing: border-box; }
    html { scroll-padding-top: 88px; }
    body {
      margin: 0;
      color: var(--text);
      font-family: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background:
        radial-gradient(circle at 12% -8%, rgba(246, 196, 83, .12), transparent 28rem),
        radial-gradient(circle at 90% 20%, rgba(115, 167, 255, .09), transparent 30rem),
        var(--bg);
      min-height: 100vh;
    }
    body::before {
      content: "";
      position: fixed;
      inset: 0;
      pointer-events: none;
      opacity: .25;
      background-image:
        linear-gradient(rgba(255,255,255,.025) 1px, transparent 1px),
        linear-gradient(90deg, rgba(255,255,255,.025) 1px, transparent 1px);
      background-size: 40px 40px;
      mask-image: linear-gradient(to bottom, black, transparent 80%);
    }
    a { color: inherit; }
    button { font: inherit; }
    .shell { width: min(1180px, calc(100% - 36px)); margin: 0 auto; }
    header {
      position: sticky;
      top: 0;
      z-index: 10;
      backdrop-filter: blur(18px);
      background: rgba(7, 9, 13, .76);
      border-bottom: 1px solid rgba(255,255,255,.07);
    }
    .nav {
      min-height: 70px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
    }
    .brand { text-decoration: none; display: flex; align-items: center; gap: 12px; font-weight: 720; letter-spacing: -.02em; }
    .mark {
      width: 34px; height: 34px; border-radius: 11px;
      display: grid; place-items: center;
      color: #161006; background: var(--gold); font-size: 15px; font-weight: 900;
      box-shadow: 0 0 30px rgba(246,196,83,.25);
    }
    .nav-links { display: flex; gap: 8px; }
    .nav-links a {
      text-decoration: none; color: var(--muted); padding: 9px 12px;
      border-radius: 10px; font-size: 14px;
    }
    .nav-links a:hover { color: var(--text); background: rgba(255,255,255,.05); }
    .mode {
      display: inline-flex; align-items: center; gap: 8px;
      color: var(--gold); border: 1px solid rgba(246,196,83,.28);
      background: rgba(246,196,83,.07); border-radius: 999px;
      padding: 7px 11px; font: 700 12px ui-monospace, SFMono-Regular, monospace;
    }
    main { position: relative; z-index: 1; }
    .hero {
      display: grid;
      grid-template-columns: 1.3fr .7fr;
      gap: 28px;
      padding: 48px 0 32px;
      align-items: end;
    }
    .eyebrow { color: var(--gold); font: 700 12px ui-monospace, SFMono-Regular, monospace; letter-spacing: .13em; text-transform: uppercase; }
    h1 { margin: 14px 0 18px; font-size: clamp(34px, 5vw, 56px); line-height: 1.2; letter-spacing: -.045em; max-width: 850px; }
    .lead { max-width: 720px; margin: 0; color: #aab3c0; font-size: 18px; line-height: 1.7; }
    .hero-card {
      min-width: 0; overflow-wrap: anywhere; padding: 24px; border: 1px solid var(--line); border-radius: var(--radius);
      background: linear-gradient(145deg, rgba(85,214,168,.12), rgba(16,20,27,.92) 48%);
      box-shadow: 0 24px 70px rgba(0,0,0,.28);
    }
    .label { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .1em; }
    .pnl { margin: 12px 0 2px; font-size: clamp(28px, 4vw, 42px); font-weight: 760; letter-spacing: -.055em; }
    .subvalue { color: #b9c2ce; font-size: 14px; }
    .hero-card .divider { height: 1px; background: var(--line); margin: 22px 0; }
    .mini-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .mini strong { display: block; margin-top: 5px; font-size: 16px; }
    .status-line { font-size: 14px; margin-top: 20px; line-height: 1.65; }
    .positive { color: var(--green); }
    .negative { color: var(--red); }
    .pending { color: var(--gold); }
    .metrics { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 12px 0 86px; }
    .metric {
      padding: 19px; border: 1px solid var(--line); border-radius: 15px;
      background: rgba(16,20,27,.76);
    }
    .metric strong { display: block; margin-top: 9px; font-size: 24px; letter-spacing: -.035em; }
    section { padding: 0 0 92px; }
    .section-head { display: flex; justify-content: space-between; align-items: end; gap: 20px; margin-bottom: 24px; }
    h2 { margin: 8px 0 0; font-size: clamp(29px, 4vw, 44px); letter-spacing: -.045em; }
    .section-copy { color: var(--muted); max-width: 470px; line-height: 1.65; }
    .panel { border: 1px solid var(--line); border-radius: var(--radius); background: rgba(16,20,27,.86); overflow: hidden; }
    .universe { display: flex; flex-wrap: wrap; gap: 9px; padding: 22px; border-bottom: 1px solid var(--line); }
    .ticker {
      padding: 8px 11px; border-radius: 9px; background: var(--panel-2);
      border: 1px solid #303a49; font: 700 13px ui-monospace, SFMono-Regular, monospace;
    }
    .gates { display: grid; grid-template-columns: repeat(5, 1fr); }
    .gate { min-height: 190px; padding: 21px; border-right: 1px solid var(--line); }
    .gate:last-child { border-right: 0; }
    .gate-num { color: var(--gold); font: 700 12px ui-monospace, SFMono-Regular, monospace; }
    .gate h3 { margin: 34px 0 9px; font-size: 17px; letter-spacing: -.02em; }
    .gate p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
    .exit-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; margin-top: 12px; }
    .exit-card { position: relative; padding: 24px; min-height: 150px; border: 1px solid var(--line); border-radius: 15px; background: var(--panel); }
    .exit-card strong { display: block; margin-top: 18px; font-size: 31px; letter-spacing: -.045em; }
    .exit-card.stop strong { color: var(--red); }
    .exit-card.take strong { color: var(--green); }
    .flow {
      display: grid; grid-template-columns: 1fr auto 1fr auto 1fr;
      align-items: center; gap: 14px; padding: 27px;
      border-bottom: 1px solid var(--line);
    }
    .flow-node { padding: 19px; border-radius: 14px; background: var(--panel-2); border: 1px solid #303a49; }
    .flow-node strong { display: block; font-size: 24px; margin-top: 7px; letter-spacing: -.035em; }
    .arrow { color: var(--gold); font-size: 24px; }
    .safety-row { display: grid; grid-template-columns: repeat(3, 1fr); border-bottom: 1px solid var(--line); }
    .safety { padding: 18px 22px; border-right: 1px solid var(--line); }
    .safety:last-child { border-right: 0; }
    .safety strong { display: block; margin-top: 7px; }
    .timeline-tools { display: flex; align-items: center; justify-content: space-between; padding: 20px 22px; gap: 14px; }
    .filters { display: flex; gap: 7px; flex-wrap: wrap; margin-bottom: 20px; }
    .filter {
      color: var(--muted); background: transparent; border: 1px solid var(--line);
      padding: 8px 11px; border-radius: 9px; cursor: pointer;
    }
    .filter[aria-pressed="true"], .filter:hover { color: var(--text); background: #202734; }
    .run-id { color: var(--muted); font: 12px ui-monospace, SFMono-Regular, monospace; overflow-wrap: anywhere; }
    .timeline { padding: 0 22px 24px; }
    .event {
      display: grid; grid-template-columns: 62px 16px minmax(0,1fr);
      gap: 14px; min-height: 74px; align-items: start;
    }
    .event[hidden] { display: none; }
    .event-time { padding-top: 4px; color: var(--muted); font: 12px ui-monospace, SFMono-Regular, monospace; }
    .rail { position: relative; height: 100%; display: flex; justify-content: center; }
    .rail::before { content: ""; position: absolute; top: 15px; bottom: -15px; width: 1px; background: var(--line); }
    .event:not(:has(~ .event:not([hidden]))) .rail::before { display: none; }
    .rail-dot { position: relative; z-index: 1; width: 10px; height: 10px; margin-top: 5px; border: 2px solid var(--panel); border-radius: 50%; background: var(--blue); box-shadow: 0 0 0 3px rgba(115,167,255,.12); }
    .event.trade .rail-dot { background: var(--gold); box-shadow: 0 0 0 3px rgba(246,196,83,.13); }
    .event.success .rail-dot { background: var(--green); box-shadow: 0 0 0 3px rgba(85,214,168,.13); }
    .event-main { min-width: 0; padding-bottom: 14px; overflow-wrap: anywhere; }
    .event-title { font-weight: 680; letter-spacing: -.01em; }
    .event-desc { margin-top: 6px; color: var(--muted); font-size: 13px; line-height: 1.5; word-break: break-word; }
    .event pre {
      white-space: pre-wrap; margin: 0; padding: 13px;
      color: #b8c3d1; background: #080b10; border: 1px solid #202733;
      border-radius: 10px; font-size: 11px; line-height: 1.55;
    }
    summary { width: fit-content; color: var(--blue); padding: 10px 0; cursor: pointer; font-size: 14px; }
    .notice {
      margin-top: 12px; padding: 20px 22px; display: flex; align-items: flex-start; gap: 13px;
      border: 1px solid rgba(246,196,83,.22); border-radius: 15px; background: rgba(246,196,83,.055);
      color: #d8c89d; line-height: 1.6; font-size: 14px;
    }
    footer { padding: 26px 0 44px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
    .footer-row { display: flex; justify-content: space-between; gap: 20px; flex-wrap: wrap; }
    @media (max-width: 800px) {
      html { scroll-padding-top: 116px; }
      .nav { flex-wrap: wrap; gap: 4px; padding: 8px 0 4px; }
      .nav-links { order: 3; width: 100%; justify-content: space-around; gap: 0; }
      .nav-links a { padding: 11px 7px; }
      .brand { font-size: 14px; gap: 8px; }
    }
    @media (max-width: 900px) {
      .hero { grid-template-columns: 1fr; padding-top: 54px; }
      .hero-card { max-width: 520px; }
      .metrics { grid-template-columns: 1fr 1fr; }
      .gates { grid-template-columns: 1fr 1fr; }
      .gate { border-bottom: 1px solid var(--line); }
      .flow { grid-template-columns: 1fr; }
      .arrow { transform: rotate(90deg); justify-self: center; }
    }
    @media (max-width: 640px) {
      .shell { width: min(100% - 24px, 1180px); }
      .mode { padding: 6px 8px; }
      .hero { padding-top: 28px; }
      .lead { font-size: 16px; }
      .metrics { margin-bottom: 48px; }
      .metric { padding: 14px; }
      .metric strong { font-size: 17px; }
      .exit-grid, .safety-row, .gates { grid-template-columns: 1fr; }
      .gate, .safety { border-right: 0; border-bottom: 1px solid var(--line); min-height: auto; }
      .gate h3 { margin-top: 17px; }
      .section-head { align-items: start; flex-direction: column; }
      .timeline-tools { align-items: start; flex-direction: column; }
      .event { gap: 8px; }
    }
  </style>
</head>
<body>
  <header>
    <div class="shell nav">
      <a class="brand" href="#overview"><span class="mark">A</span><span>Agentic Strategy Lab</span></a>
      <nav class="nav-links" aria-label="页面导航">
        ${liveLink ? '<a href="/">返回实时看板</a>' : ""}
        <a href="#strategy">策略规则</a>
        <a href="#mock">模拟复盘</a>
      </nav>
      <span class="mode">${preview ? "示例配置" : "只读快照"}</span>
    </div>
  </header>
  <main class="shell" id="overview">
    <div class="hero">
      <div>
        <div class="eyebrow">Agentic Stock Bot · 本地快照</div>
        <h1>策略与模拟复盘</h1>
        <p class="lead">${preview
          ? "未找到 config.json，当前仅预览 config.example.json 中的策略规则。"
          : "策略参数来自生成快照时的配置。模拟使用合成价格，盈亏仅供核对流程，无法证明实盘成交或收益。"}</p>
        <div class="status-line">生成于 ${dateTime(generatedAt)}（北京时间）</div>
      </div>
      <aside class="hero-card" aria-label="最新 Mock 结果">
        ${mock ? `<div class="label">${escape(mock.symbol)} · 模拟盈亏（USDT）</div>
        <div class="pnl ${mock.realizedPnlUsdt > 0 ? "positive" : mock.realizedPnlUsdt < 0 ? "negative" : ""}" id="heroPnl">${signed(mock.realizedPnlUsdt)}</div>
        <div class="subvalue" id="heroReturn">${signed(mock.returnPct)}% · ${escape(mock.exitReason)}</div>
        <div class="divider"></div>
        <div class="mini-grid">
          <div class="mini"><span class="label">投入</span><strong>${money(mock.amountUsdt)} USDT</strong></div>
          <div class="mini"><span class="label">回收</span><strong>${money(mock.proceedsUsdt)} USDT</strong></div>
        </div>
        <div class="status-line">模拟完成于 ${dateTime(mock.completedAt)}（北京时间）<br>
          <span class="${mock.notificationSent === true ? "positive" : "pending"}">${mock.notificationSent === true ? "飞书已发送" : "飞书未确认发送"}</span>
          · <a href="#mock">查看复盘</a></div>` : `
        <div class="label">Mock · 模拟复盘</div>
        <h2>${preview ? "策略预览" : "暂无模拟记录"}</h2>
        <div class="status-line"><a href="#strategy">查看入场与退出规则</a></div>`}
      </aside>
    </div>
    <div class="metrics" id="metrics">${metrics.map(([label, value]) =>
      `<div class="metric"><span class="label">${label}</span><strong>${escape(value)}</strong></div>`
    ).join("")}</div>

    <section id="strategy">
      <div class="section-head">
        <div><div class="eyebrow">01 · Strategy system</div><h2>入场与退出规则</h2></div>
        <div class="section-copy">候选标的按扣除成本后的信号强度排序。实盘还需逐笔确认，提交前会再次检查报价和风险。</div>
      </div>
      <div class="panel">
        <div class="universe" id="universe">${config.symbols.map((symbol) => `<span class="ticker">${escape(symbol)}</span>`).join("")}</div>
        <div class="gates" id="gates">${gates.map(([title, description], index) =>
          `<article class="gate"><span class="gate-num">GATE 0${index + 1}</span><h3>${title}</h3><p>${escape(description)}</p></article>`
        ).join("")}</div>
      </div>
      <div class="exit-grid" id="exitGrid">${exits.map(([className, label, value, copy]) =>
        `<article class="exit-card ${className}"><span class="label">${label}</span><strong>${escape(value)}</strong><div class="subvalue">${escape(copy)}</div></article>`
      ).join("")}</div>
    </section>

    <section id="mock">
      <div class="section-head">
        <div><div class="eyebrow">02 · Mock audit trail</div><h2>模拟复盘</h2></div>
        <div class="section-copy">Mock 使用合成价格验证模拟买卖流程，不访问钱包、不签名、不广播。合约地址来自当次币安官方 BSC RWA 列表。</div>
      </div>
      ${mock ? `<div class="panel">
        <div class="flow" id="flow">
          <div class="flow-node"><span class="label">投入 · USDT</span><strong>${money(mock.amountUsdt)}</strong></div>
          <div class="arrow">→</div>
          <div class="flow-node"><span class="label">持有 · ${escape(mock.symbol)}</span><strong>${escape(mock.quantity)}</strong></div>
          <div class="arrow">→</div>
          <div class="flow-node"><span class="label">回收 · USDT</span><strong>${money(mock.proceedsUsdt)}</strong></div>
        </div>
        <div class="safety-row" id="safety">${safety.map(([label, value]) =>
          `<div class="safety"><span class="label">${label}</span><strong>${value === true ? "是" : value === false ? "否" : "未记录"}</strong></div>`
        ).join("")}</div>
        <div class="timeline-tools">
          <div>${timeline.length ? timeline.length + " 条操作记录" : "未找到本次运行的操作记录"}</div>
          <div class="run-id" id="runId">RUN ${escape(mock.runId)}</div>
        </div>
        ${timeline.length ? `<div class="timeline" id="timeline">
          <div class="filters" role="group" aria-label="时间线筛选">
            <button class="filter" data-filter="all" aria-pressed="true">全部</button>
            <button class="filter" data-filter="trade" aria-pressed="false">交易决策</button>
            <button class="filter" data-filter="system" aria-pressed="false">系统与通知</button>
          </div>
          ${timeline.map(renderEvent).join("")}
          <p id="noMatches" role="status" hidden>当前分类没有记录，可选择“全部”查看。</p>
        </div>` : ""}
      </div>` : `<div class="notice">${preview
        ? "请先按 README 的 Setup 步骤准备本地配置。"
        : "本地尚无已保存的 Mock 结果。可按 README 的 Mock 步骤生成记录，该步骤会联网并尝试发送飞书通知。"}
        ${liveLink ? "生成结果后刷新此页。" : "生成结果后重新运行 npm run dashboard:open 更新快照。"}
      </div>`}
    </section>
  </main>
  <footer>
    <div class="shell footer-row">
      <span>本地只读快照 · 时间均为北京时间</span>
      <a href="#overview">返回概览</a>
    </div>
  </footer>
  <script>
    const filters = document.querySelectorAll(".filter");
    const events = document.querySelectorAll(".event");
    filters.forEach((button) => {
      button.addEventListener("click", () => {
        filters.forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
        const filter = button.dataset.filter;
        events.forEach((event) => {
          event.hidden = filter !== "all" && event.dataset.category !== filter;
        });
        document.getElementById("noMatches").hidden = Boolean(document.querySelector(".event:not([hidden])"));
      });
    });
  </script>
</body>
</html>`;
}

export async function loadStrategyDashboard(configPath, { liveLink = false } = {}) {
  const source = await readFile(resolve(projectRoot, configPath || "config.json"), "utf8")
    .catch((error) => !configPath && error.code === "ENOENT" ? null : Promise.reject(error));
  const config = JSON.parse(source ?? await readFile(resolve(projectRoot, "config.example.json"), "utf8"));
  const mock = source === null ? null : await loadLatestMock();
  return buildDashboard({
    config,
    mock,
    timeline: mock ? await loadTimeline(mock.runId, config.traceFile) : [],
    preview: source === null,
    liveLink,
    generatedAt: new Date().toISOString()
  });
}

async function main() {
  const html = await loadStrategyDashboard(process.env.BOT_CONFIG);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, html, "utf8");
  console.log(outputPath);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
