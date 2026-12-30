import { healthWindow } from "./personal-health.mjs";

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[character]));

const number = (value, digits = 0) => Number(value).toLocaleString("zh-CN", {
  minimumFractionDigits: digits, maximumFractionDigits: digits
});

function duration(minutes) {
  if (minutes === null || minutes === undefined) return "—";
  const whole = Math.round(Number(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (!hours) return `${rest} 分钟`;
  if (!rest) return `${hours} 小时`;
  return `${hours} 小时 ${rest} 分钟`;
}

const METRICS = [
  ["活动", [
    ["steps", "步数", (value) => `${number(value)} 步`],
    ["walking_distance_m", "步行距离", (value) => `${number(value / 1000, 2)} 公里`],
    ["active_kcal", "活动能量", (value) => `${number(value)} 千卡`],
    ["exercise_min", "锻炼", duration],
    ["stand_hours", "站立", (value) => `${number(value)} 小时`],
    ["daylight_min", "日照", duration]
  ]],
  ["心脏与血氧", [
    ["resting_hr", "静息心率", (value) => `${number(value)} bpm`],
    ["avg_hr", "平均心率", (value) => `${number(value)} bpm`],
    ["max_hr", "最高心率", (value) => `${number(value)} bpm`],
    ["hrv_sdnn_ms", "HRV（SDNN）", (value) => `${number(value)} ms`],
    ["spo2", "血氧", (value) => `${number(value, 1)}%`]
  ]],
  ["睡眠", [
    ["sleep_start", "入睡", (value) => value],
    ["sleep_end", "醒来", (value) => value],
    ["in_bed_min", "卧床", duration],
    ["asleep_min", "睡眠时长", duration],
    ["deep_min", "深睡", duration],
    ["rem_min", "REM", duration],
    ["core_min", "核心", duration],
    ["awake_min", "清醒", duration],
    ["sleep_hr", "睡眠心率", (value) => `${number(value)} bpm`],
    ["sleep_spo2", "睡眠血氧", (value) => `${number(value, 1)}%`]
  ]],
  ["体能", [
    ["weight_kg", "体重", (value) => `${number(value, 1)} kg`],
    ["vo2max", "VO₂max", (value) => number(value, 1)]
  ]]
];

const SUMMARY = METRICS.flatMap(([, rows]) => rows)
  .filter(([key]) => ["steps", "active_kcal", "resting_hr", "asleep_min"].includes(key));

const CHARTS = [
  ["steps", "步数", (value) => `${number(value)} 步`],
  ["resting_hr", "静息心率", (value) => `${number(value)} bpm`],
  ["hrv_sdnn_ms", "HRV", (value) => `${number(value)} ms`],
  ["asleep_min", "睡眠时长", duration],
  ["weight_kg", "体重", (value) => `${number(value, 1)} kg`]
];

function show(value, format) {
  if (value === null || value === undefined || value === "") return "—";
  return format(value);
}

function chart(days, [key, title, format], end, range) {
  const widthDays = range === "30d" ? 30 : 7;
  const endMs = Date.parse(`${end}T00:00:00Z`);
  const startMs = endMs - (widthDays - 1) * 86_400_000;
  const byDate = new Map(days.map((day) => [day.date, day[key]]));
  const slots = Array.from({ length: widthDays }, (_, index) => {
    const date = new Date(startMs + index * 86_400_000).toISOString().slice(0, 10);
    const value = byDate.get(date);
    return { date, index, value: typeof value === "number" ? value : null };
  });
  const points = slots.filter((slot) => slot.value !== null);
  if (!points.length) {
    return `<section class="health-chart"><header><h3>${escape(title)}</h3></header><p class="health-empty">这个区间还没有${escape(title)}</p></section>`;
  }
  const width = 320;
  const height = 92;
  const pad = 10;
  const values = points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const place = (slot) => {
    const x = widthDays === 1 ? width / 2 : pad + (slot.index * (width - pad * 2)) / (widthDays - 1);
    const y = max === min ? height / 2 : pad + (1 - (slot.value - min) / (max - min)) * (height - pad * 2);
    return [x, y];
  };
  const runs = [];
  let run = [];
  for (const slot of slots) {
    if (slot.value === null) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push(slot);
  }
  if (run.length) runs.push(run);
  const line = runs.filter((segment) => segment.length > 1).map((segment) =>
    `<polyline points="${segment.map((slot) => place(slot).map((coord) => coord.toFixed(1)).join(",")).join(" ")}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`
  ).join("");
  const dots = points.map((slot) => {
    const [x, y] = place(slot);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6"><title>${escape(slot.date)} ${escape(format(slot.value))}</title></circle>`;
  }).join("");
  const latest = points.at(-1);
  const axisStart = new Date(startMs).toISOString().slice(5, 10);
  return `<section class="health-chart"><header><h3>${escape(title)}</h3></header>
    <p class="health-reading"><strong>${escape(format(latest.value))}</strong><time datetime="${escape(latest.date)}">${escape(latest.date.slice(5))} 记录</time></p>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(title)}，区间内 ${points.length} 个有值的日期，最新 ${escape(format(latest.value))}">${line}${dots}</svg>
    <p class="health-axis"><span>${escape(axisStart)}</span><span>${escape(end.slice(5))}</span></p></section>`;
}

function metricGrid(day) {
  return METRICS.map(([group, rows]) => `<section><h3>${group}</h3><dl>${rows.map(([key, label, format]) =>
    `<div><dt>${label}</dt><dd>${escape(show(day[key], format))}</dd></div>`).join("")}</dl></section>`).join("");
}

function dayItem(day) {
  const headline = [
    day.steps === null || day.steps === undefined ? null : `${number(day.steps)} 步`,
    day.asleep_min === null || day.asleep_min === undefined ? null : `睡眠 ${duration(day.asleep_min)}`,
    day.resting_hr === null || day.resting_hr === undefined ? null : `静息 ${number(day.resting_hr)} bpm`
  ].filter(Boolean).join(" · ") || "查看当日记录";
  return `<details class="health-day"><summary><time datetime="${escape(day.date)}">${escape(day.date)}</time><span>${escape(headline)}</span></summary>
    <div class="health-metrics">${metricGrid(day)}</div>
    ${day.note ? `<p class="health-day-note">${escape(day.note)}</p>` : ""}
  </details>`;
}

function archiveCell({ year, date }, key, item) {
  const missing = !item || item.status === "missing";
  const status = missing ? "missing" : item.status === "high" || item.status === "watch" ? item.status : "plain";
  const klass = status === "high" ? "health-high" : status === "watch" ? "health-watch" : status === "missing" ? "health-missing" : "";
  const note = !missing && item.note ? `<span class="health-cell-note">${escape(item.note)}</span>` : "";
  const value = missing ? "未查" : item.value;
  return `<td data-year="${year}" data-metric="${escape(key)}"${klass ? ` class="${klass}"` : ""}><span class="health-year">${escape(date)}</span>${escape(value)}${note}</td>`;
}

function archiveTable(kind, rows, checkups, field) {
  if (!rows.length) return "";
  const heading = kind === "imaging" ? "影像所见" : "指标对照";
  const head = checkups.map((item) => `<th scope="col" data-year="${item.year}">${item.year}<span>${escape(item.date.slice(5))}</span></th>`).join("");
  const body = rows.map((row) => {
    const unit = row.unit ? `<span>${escape(row.unit)}</span>` : "";
    const cells = checkups.map((item) => archiveCell(item, row.key, item[field][row.key])).join("");
    return `<tr><th scope="row">${escape(row.label)}${unit}</th>${cells}</tr>`;
  }).join("");
  const text = kind === "imaging" ? " health-table-text" : "";
  return `<h3 class="health-subhead" id="health-${kind}-title">${heading}</h3><div class="health-scroll" tabindex="0" aria-label="${heading}，可横向滚动"><table class="health-table${text}" data-archive="${kind}"><thead><tr><th scope="col">项目</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function healthArchiveMarkup(archive) {
  if (!archive) return "";
  if (archive.unavailable) {
    return `<section aria-labelledby="health-archive-title"><header class="health-section-head"><h2 id="health-archive-title">体检档案</h2></header><p class="health-lead">体检档案未加载。</p></section>`;
  }
  const checkups = archive.checkups;
  const count = `${checkups.length} 次`;
  const meta = archive.source ? `${escape(archive.source)} · ${count}` : count;
  const findings = checkups.map((item) => {
    const bits = [item.place, item.heightCm ? `身高 ${item.heightCm} cm` : ""].filter(Boolean);
    const where = bits.length ? `<p class="health-meta">${escape(bits.join(" · "))}</p>` : "";
    const list = item.findings.length
      ? `<ol>${item.findings.map((finding) => `<li>${escape(finding)}</li>`).join("")}</ol>`
      : `<p class="health-meta">该年没有列入异常清单。</p>`;
    const exam = item.examNo ? `<p class="health-meta">体检号 ${escape(item.examNo)}</p>` : "";
    return `<article class="health-finding" data-year="${item.year}"><header><h3>${item.year}</h3><time datetime="${escape(item.date)}">${escape(item.date.slice(5))}</time></header>${where}${list}${exam}</article>`;
  }).join("");
  const notes = archive.referenceNotes.length
    ? `<details class="health-refs"><summary>各年参考范围</summary><ul>${archive.referenceNotes.map((note) => `<li>${escape(note)}</li>`).join("")}</ul></details>`
    : "";
  const adviceItems = archive.suggestions.map((item) => `<article data-suggestion="${escape(item.id)}"><h3>${escape(item.title)}</h3><p>${escape(item.text)}</p></article>`).join("");
  const disclaimer = archive.disclaimer || (archive.suggestions.length ? "这些内容不是诊断，也不能代替医生。" : "");
  const advice = disclaimer || adviceItems
    ? `<section aria-labelledby="health-advice-title"><header class="health-section-head"><h2 id="health-advice-title">健康建议</h2></header>${disclaimer ? `<p class="health-disclaimer">${escape(disclaimer)}</p>` : ""}<div class="health-advice">${adviceItems}</div></section>`
    : "";
  const lead = archive.summary ? `<p class="health-lead">${escape(archive.summary)}</p>` : "";
  return `<section aria-labelledby="health-archive-title">
    <header class="health-section-head"><h2 id="health-archive-title">体检档案</h2><span class="health-meta">${meta}</span></header>
    ${lead}
    ${archiveTable("metrics", archive.metrics, checkups, "metrics")}
    ${archiveTable("imaging", archive.imaging, checkups, "imaging")}
    <p class="health-footnote">标红是该年报告列为异常或高于当次参考范围，橙色是报告写的血压正常高值。未查表示该年没有这项检查。</p>
    ${notes}
    <h3 class="health-subhead" id="health-findings-title">各年异常</h3>
    <div class="health-findings">${findings}</div>
  </section>
  ${advice}`;
}

const DARK_PALETTE = `color-scheme:dark;
--bg:#0a0c12;--surface:#12151e;--surface-2:#181c28;--surface-3:#1e2433;--line:#2a3142;--line-soft:rgba(255,255,255,.08);
--text:#f2f4f8;--muted:#8b93a7;--brand:#7b8cff;--brand-strong:#9aa6ff;--brand-soft:rgba(123,140,255,.14);
--red:#ff6c78;--blue:#78a9ff;--orange:#f0a04b;--panel-shadow:0 1px 2px rgba(0,0,0,.2)`;

export function personalHealthHtml({ days = [], range = "7d", today, theme, archive = null, localDashboard = false } = {}) {
  const selected = range === "30d" ? "30d" : "7d";
  const latest = days.length ? days[days.length - 1] : null;
  const end = today || latest?.date;
  const windowDays = end ? healthWindow(days, selected, end) : [];
  const themeAttr = ["light", "dark"].includes(theme) ? ` data-theme="${theme}"` : "";
  const current = selected === "30d" ? "/health/daily?range=30d" : "/health/daily";
  const rangeLink = (value, label) => `<a href="/health/daily?range=${value}#health-trends-title"${value === selected ? ' aria-current="true"' : ""}>${label}</a>`;
  const sections = latest || (archive && !archive.unavailable) ? `<nav class="health-sections" aria-label="健康目录">
    <a href="#health-top">顶部</a>
    ${latest ? '<a href="#health-trends-title">趋势</a>' : ""}
    ${archive ? '<a href="#health-archive-title">体检</a>' : ""}
    ${archive?.disclaimer || archive?.suggestions?.length ? '<a href="#health-advice-title">建议</a>' : ""}
    ${latest ? '<a href="#health-log-title">明细</a>' : ""}
  </nav>` : "";
  const daily = latest ? `<section aria-labelledby="health-latest-title">
      <header class="health-section-head"><div><p class="health-meta">Apple Health · 北京时间${latest.date < end ? " · 今日暂无日报" : ""}</p>
        <h1 id="health-latest-title">最新日报 <time datetime="${escape(latest.date)}">${escape(latest.date)}</time></h1></div></header>
      <dl class="health-summary">${SUMMARY.map(([key, label, format]) => `<div><dt>${label}</dt><dd>${escape(show(latest[key], format)).replace(/\d[\d.,]*/g, "<b>$&</b>")}</dd></div>`).join("")}</dl>
      ${latest.note ? `<details class="health-note"><summary><strong>当日点评</strong><span>${escape(latest.note)}</span></summary><p>${escape(latest.note)}</p></details>` : ""}
    </section>
    <section aria-labelledby="health-trends-title"><header class="health-section-head"><h2 id="health-trends-title">指标趋势</h2>
      <nav class="health-range" aria-label="趋势区间">${rangeLink("7d", "7 天")}${rangeLink("30d", "30 天")}</nav></header>
      ${windowDays.length ? `<div class="health-charts">${CHARTS.map((item) => chart(windowDays, item, end, selected)).join("")}</div>`
        : `<p class="health-blank">近 ${selected === "30d" ? 30 : 7} 天没有日报。<a href="#health-log-title">查看逐日明细</a></p>`}
      <p class="health-footnote">截至 ${escape(end)}（北京时间） · 缺测日期留空</p>
    </section>`
    : `<section class="health-blank"><p class="health-meta">Apple Health · 北京时间</p><h1>还没有健康日报</h1><p>收到第一条记录后，这里会显示当日指标和趋势。</p></section>`;
  const log = latest ? `<section aria-labelledby="health-log-title"><header class="health-section-head"><h2 id="health-log-title">逐日明细</h2><span class="health-meta">${days.length} 天记录</span></header>
      <div class="health-log">${[...days].reverse().map(dayItem).join("")}</div>
    </section>` : "";
  const body = `${daily}${healthArchiveMarkup(archive)}${log}`;
  return `<!doctype html><html lang="zh-CN"${themeAttr}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>个人健康 · HQ Capital</title><style>
:root{color-scheme:light;--content-width:1180px;--radius:12px;--radius-sm:8px;
--bg:#f4f5f9;--surface:#fff;--surface-2:#f7f8fc;--surface-3:#eceef5;--line:#e2e4ee;--line-soft:#eef0f6;
--text:#171721;--muted:#5c5e6e;--brand:#5266eb;--brand-strong:#3d52d9;--brand-soft:rgba(82,102,235,.1);
--red:#d92d3a;--blue:#007aff;--orange:#e8830c;--panel-shadow:0 1px 2px rgba(23,23,33,.04)}
:root[data-theme=dark]{${DARK_PALETTE}}
@media(prefers-color-scheme:dark){:root:not([data-theme]){${DARK_PALETTE}}}
html{-webkit-text-size-adjust:100%;scroll-padding-top:68px}
body{margin:0;min-height:100vh;color:var(--text);background:var(--bg);font:14px/1.6 ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.health-nav,.health-sections{display:flex;align-items:center;gap:12px;max-width:var(--content-width);margin:10px auto 0;padding:8px 16px;box-sizing:border-box;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface)}
.health-sections{position:sticky;top:0;z-index:3;padding-block:2px;justify-content:center}
.health-nav a,.health-sections a{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;border-radius:var(--radius-sm);font-weight:650;color:var(--muted);text-decoration:none}
.health-nav a:hover,.health-sections a:hover{background:var(--surface-2);color:var(--text)}
.health-nav a[aria-current]{background:var(--brand-soft);color:var(--brand-strong)}
.health-nav form{margin:0 0 0 auto}
.health-nav button{min-height:44px;padding:0 10px;border:0;border-radius:var(--radius-sm);font:inherit;color:var(--muted);background:transparent;cursor:pointer}
.health-nav button:hover{background:var(--surface-2);color:var(--text)}
.health-nav :is(a,button):focus-visible,.health-sections a:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.health-wrap{box-sizing:border-box;max-width:var(--content-width);margin:0 auto;padding:32px 24px 72px;display:grid;gap:28px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.health-wrap>section{min-width:0}
.health-wrap h1,.health-wrap h2,.health-wrap h3,.health-wrap dl,.health-wrap dd,.health-wrap p{margin:0}
.health-section-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 16px;margin-bottom:12px}
.health-wrap h1{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 14px;font-size:clamp(23px,3vw,32px);letter-spacing:-.035em;line-height:1.35}
.health-wrap h1 time{color:var(--muted);font-size:16px;letter-spacing:0;font-weight:500}
.health-wrap h2{font-size:19px;line-height:1.4}
.health-meta,.health-footnote,.health-axis,.health-empty{font-size:12px;color:var(--muted)}
.health-wrap .health-meta+h1{margin-top:4px}
.health-summary,.health-log,.health-chart,.health-blank{border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);box-shadow:var(--panel-shadow)}
.health-summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));overflow:hidden}
.health-summary>div{padding:18px 20px;border-inline-start:1px solid var(--line-soft)}
.health-summary>div:first-child{border:0}
.health-summary dt,.health-chart h3{color:var(--muted);font-size:13px;font-weight:650}
.health-summary dt{display:flex;align-items:center;gap:8px}
.health-summary dt::before{content:"";height:10px;width:3px;border-radius:2px;background:var(--brand)}
.health-summary>div:nth-child(2) dt::before{background:var(--orange)}
.health-summary>div:nth-child(3) dt::before{background:var(--red)}
.health-summary>div:nth-child(4) dt::before{background:var(--blue)}
.health-summary dd{margin-top:5px;color:var(--muted);font-size:13px;line-height:1.55}
.health-summary dd b{color:var(--text);font-size:clamp(22px,2.4vw,32px);line-height:1.2;font-weight:650;letter-spacing:-.04em}
.health-note{margin-top:12px;padding:0 16px;border-inline-start:3px solid var(--brand);border-radius:0 var(--radius-sm) var(--radius-sm) 0;background:var(--brand-soft)}
.health-note summary{min-height:44px;display:flex;align-items:center;gap:12px;cursor:pointer;list-style:none}
.health-note summary strong{flex:none;font-size:13px;color:var(--brand-strong)}
.health-note summary span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--muted)}
.health-note[open] summary span{display:none}
.health-note summary::after{margin-inline-start:auto;flex:none}
.health-note p{padding-bottom:12px}
.health-note p,.health-day-note{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7}
.health-range{display:inline-flex;padding:2px;border:1px solid var(--line);border-radius:10px;background:var(--surface-3)}
.health-range a{display:grid;place-items:center;min-height:36px;min-width:54px;border-radius:7px;color:var(--muted);font-weight:600;text-decoration:none}
.health-range a:hover{color:var(--text)}
.health-range a[aria-current]{background:var(--surface);color:var(--brand-strong);box-shadow:var(--panel-shadow)}
.health-wrap :is(a,summary):focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.health-charts{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px}
.health-chart{display:flex;flex-direction:column;min-width:0;padding:14px;color:var(--brand-strong)}
.health-reading{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 8px}
.health-reading strong{color:var(--text);font-size:16px}
.health-reading time{font-size:11px;color:var(--muted)}
.health-chart svg{display:block;width:100%;height:auto;margin:auto 0 4px;fill:currentColor;background:linear-gradient(var(--line-soft),var(--line-soft)) center / 100% 1px no-repeat}
.health-axis{display:flex;justify-content:space-between;font-size:11px}
.health-chart .health-empty{margin:auto 0;padding:18px 0}
.health-wrap .health-footnote{margin-top:8px}
.health-day+.health-day{border-top:1px solid var(--line)}
.health-day summary{display:grid;grid-template-columns:minmax(110px,auto) 1fr 10px;gap:4px 16px;align-items:center;padding:14px 18px;cursor:pointer;list-style:none;border-radius:var(--radius)}
.health-wrap summary::-webkit-details-marker{display:none}
.health-wrap summary::after{content:"";width:6px;height:6px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
.health-wrap details[open]>summary::after{transform:rotate(225deg)}
.health-day summary:hover,.health-day[open] summary{background:var(--surface-2)}
.health-day summary time{font-weight:650}
.health-day summary span{color:var(--muted);font-size:13px}
.health-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:18px 24px;padding:18px}
.health-metrics h3{font-size:14px;margin:0 0 6px}
.health-metrics dl>div{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:5px 0;border-top:1px solid var(--line-soft);font-size:13px}
.health-metrics dt{color:var(--muted)}
.health-metrics dd{text-align:right}
.health-wrap .health-day-note{margin:0 18px 16px;padding-top:12px;border-top:1px solid var(--line)}
.health-blank{padding:24px}
.health-blank a{color:var(--brand-strong)}
.health-blank p:last-child{margin-top:8px;color:var(--muted)}
.health-lead{max-width:72em;color:var(--muted)}
.health-wrap .health-lead,.health-wrap .health-disclaimer{margin-bottom:12px}
.health-subhead{font-size:15px}
.health-wrap .health-subhead{margin:18px 0 8px}
.health-scroll{overflow-x:auto;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);box-shadow:var(--panel-shadow)}
.health-scroll:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.health-table{border-collapse:separate;border-spacing:0;width:100%;min-width:760px;font-size:13px}
.health-table th,.health-table td{padding:9px 12px;border-bottom:1px solid var(--line-soft);background:var(--surface);text-align:right;white-space:nowrap;vertical-align:top}
.health-table thead th{background:var(--surface-2);color:var(--text);font-weight:650}
.health-table thead th span,.health-table tbody th span,.health-cell-note{display:block;font-weight:500;font-size:11px;color:var(--muted)}
.health-table tbody th,.health-table thead th:first-child{position:sticky;left:0;z-index:1;text-align:left;box-shadow:1px 0 0 var(--line-soft)}
.health-table thead th:first-child{z-index:2;background:var(--surface-2)}
.health-year{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.health-high{color:var(--red);font-weight:650}
.health-watch{color:var(--orange);font-weight:650}
.health-missing{color:var(--muted)}
.health-table-text{min-width:0}
.health-table-text td{white-space:normal;text-align:left;min-width:0;line-height:1.45}
.health-refs summary{min-height:44px;display:flex;align-items:center;gap:12px;color:var(--brand-strong);font-weight:650;cursor:pointer}
.health-refs ul{margin:0 0 4px;padding-left:1.15em;color:var(--muted);font-size:13px}
.health-refs li+li{margin-top:4px}
.health-findings,.health-advice{display:grid;gap:10px}
.health-findings{grid-template-columns:repeat(4,minmax(0,1fr))}
.health-advice{grid-template-columns:1fr 1fr}
.health-finding,.health-advice article{min-width:0;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);box-shadow:var(--panel-shadow);padding:14px 16px}
.health-finding header{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.health-finding h3,.health-advice h3{font-size:15px}
.health-wrap .health-advice h3,.health-wrap .health-finding h3{margin-bottom:6px}
.health-finding ol{margin:8px 0 0;padding-left:1.15em}
.health-finding li+li{margin-top:3px}
.health-finding ol+.health-meta{margin-top:8px}
.health-disclaimer{padding:12px 16px;border:1px solid var(--line);border-inline-start:3px solid var(--orange);border-radius:0 var(--radius-sm) var(--radius-sm) 0;background:var(--surface);line-height:1.7}
.health-advice p,.health-finding li{line-height:1.65}
@media(max-width:900px){
.health-charts{grid-template-columns:repeat(3,minmax(0,1fr))}.health-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.health-findings{grid-template-columns:repeat(2,minmax(0,1fr))}
.health-scroll{overflow:visible;border:0;background:transparent;box-shadow:none}
.health-table,.health-table-text,.health-table tbody{display:block;min-width:0}
.health-table thead{display:none}
.health-table tr{display:grid;grid-template-columns:1fr 1fr;margin:0 0 10px;border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;background:var(--surface)}
.health-table tbody th{grid-column:1/-1;position:static;box-shadow:none;background:var(--surface-2)}
.health-table td{display:block;position:static;min-width:0;white-space:normal;text-align:left}
.health-year{position:static;display:block;width:auto;height:auto;margin:0 0 2px;overflow:visible;clip:auto;white-space:normal;color:var(--muted);font-size:11px;font-weight:650}
}
@media(max-width:640px){
.health-nav,.health-sections{margin:8px 14px 0;padding:4px;gap:4px}
.health-nav a,.health-nav button,.health-sections a{padding-inline:8px}
.health-wrap{padding:22px 14px 48px;gap:24px}
.health-summary,.health-charts{grid-template-columns:repeat(2,minmax(0,1fr))}
.health-summary>div{padding:12px 14px}.health-summary>div:nth-child(3){border-inline-start:0}.health-summary>div:nth-child(n+3){border-top:1px solid var(--line-soft)}
.health-range a{min-height:44px}
.health-chart{padding:12px}.health-chart:first-child{grid-column:1/-1}
.health-day summary{grid-template-columns:1fr 10px;gap:2px 10px;padding:12px 14px}
.health-day summary span{grid-column:1;text-wrap:pretty}.health-day summary::after{grid-column:2;grid-row:1/3}
.health-metrics{grid-template-columns:1fr;padding:14px}
.health-findings,.health-advice{grid-template-columns:1fr}
.health-table th,.health-table td{padding:8px 10px}
.health-table tr{grid-template-columns:1fr}
}
</style></head><body id="health-top">
<nav class="health-nav" aria-label="主导航">${localDashboard ? '<a href="/">返回实时看板</a>' : ""}<a href="${current}" aria-current="page">个人健康</a><form action="/logout" method="post"><button type="submit">退出登录</button></form></nav>
${sections}
<main class="health-wrap">${body}</main></body></html>`;
}
