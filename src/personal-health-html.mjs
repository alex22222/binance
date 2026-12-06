import { SITE_CSS, siteHeader } from "./site-shell.mjs";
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
    ["asleep_min", "睡眠", duration],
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
  const span = max - min || 1;
  const place = (slot) => {
    const x = widthDays === 1 ? width / 2 : pad + (slot.index * (width - pad * 2)) / (widthDays - 1);
    const y = pad + (1 - (slot.value - min) / span) * (height - pad * 2);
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
  return `<section class="health-chart"><header><h3>${escape(title)}</h3><strong>${escape(format(latest.value))}</strong></header>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(title)}，区间内 ${points.length} 个有值的日期，最新 ${escape(format(latest.value))}">${line}${dots}</svg>
    <p class="health-axis"><span>${escape(axisStart)}</span><span>${escape(end.slice(5))}</span></p></section>`;
}

function metricGrid(day) {
  return METRICS.map(([group, rows]) => `<section><h3>${group}</h3><dl>${rows.map(([key, label, format]) =>
    `<div><dt>${label}</dt><dd>${escape(show(day[key], format))}</dd></div>`).join("")}</dl></section>`).join("");
}

function dayItem(day, open) {
  const headline = [
    day.steps === null || day.steps === undefined ? null : `${number(day.steps)} 步`,
    day.asleep_min === null || day.asleep_min === undefined ? null : `睡眠 ${duration(day.asleep_min)}`,
    day.resting_hr === null || day.resting_hr === undefined ? null : `静息 ${number(day.resting_hr)}`
  ].filter(Boolean).join(" · ") || "无数值";
  return `<details class="health-day"${open ? " open" : ""}><summary><time datetime="${escape(day.date)}">${escape(day.date)}</time><span>${escape(headline)}</span></summary>
    <div class="health-metrics">${metricGrid(day)}</div>
    ${day.note ? `<p class="health-note">${escape(day.note)}</p>` : `<p class="health-empty">这一天没有点评。</p>`}
  </details>`;
}

export function personalHealthHtml({ days = [], range = "7d", today, theme = "light" } = {}) {
  const selected = range === "30d" ? "30d" : "7d";
  const latest = days.length ? days[days.length - 1] : null;
  const end = today || latest?.date;
  const windowDays = end ? healthWindow(days, selected, end) : [];
  const themeAttr = theme === "dark" ? ' data-theme="dark"' : "";
  const rangeLink = (value, label) => `<a href="/health/daily?range=${value}"${value === selected ? ' aria-current="true"' : ""}>${label}</a>`;
  const body = latest ? `<article class="health-latest"><p class="health-kicker">最近一天 · ${escape(latest.date)}</p>
      <h2>${escape(show(latest.steps, (value) => `${number(value)} 步`))}</h2>
      <div class="health-metrics">${metricGrid(latest)}</div>
      ${latest.note ? `<p class="health-note">${escape(latest.note)}</p>` : ""}
    </article>
    <section class="health-trends" aria-label="趋势"><div class="health-range">${rangeLink("7d", "7 天")}${rangeLink("30d", "30 天")}</div>
      <div class="health-charts">${CHARTS.map((item) => chart(windowDays, item, end, selected)).join("")}</div>
      <p class="health-footnote">趋势以北京时间今天（${escape(end)}）往前 ${selected === "30d" ? "30" : "7"} 个日历日。空缺的日期不连线。</p>
    </section>
    <section class="health-log" aria-label="日报"><h2>日报</h2>${[...days].reverse().map((day, index) => dayItem(day, index === 0)).join("")}</section>`
    : `<section class="health-latest"><h2>还没有健康日报</h2><p>写入接口每天推送一条北京时间日历日的记录。同一天再次写入会覆盖。</p></section>`;
  return `<!doctype html><html lang="zh-CN"${themeAttr}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>个人健康 · HQ Capital</title><style>${SITE_CSS}
.health-wrap{max-width:var(--content-width);margin:0 auto;padding:28px 20px 72px}
.health-wrap h1{margin:0 0 8px;font-size:var(--text-h1);letter-spacing:-.03em}
.health-lead{max-width:68ch;margin:0 0 22px;color:var(--muted)}
.health-latest,.health-trends,.health-day{border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);box-shadow:var(--panel-shadow)}
.health-latest{padding:20px 22px 8px;margin-bottom:18px}
.health-kicker{margin:0;color:var(--muted);font-size:var(--text-meta);font-weight:650}
.health-latest h2,.health-log h2{margin:4px 0 12px;font-size:28px;letter-spacing:-.03em}
.health-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px 18px;margin:8px 0 16px}
.health-metrics section h3{margin:0 0 8px;color:var(--faint);font-size:var(--text-eyebrow);letter-spacing:.08em}
.health-metrics dl{display:grid;gap:8px;margin:0}
.health-metrics div{min-width:0}
.health-metrics dt{color:var(--muted);font-size:12px}
.health-metrics dd{margin:0;font-family:var(--font-num);font-size:16px;font-variant-numeric:tabular-nums}
.health-note{white-space:pre-wrap;margin:0 0 16px;padding:12px 14px;border-radius:var(--radius-sm);background:var(--surface-2);line-height:1.7}
.health-trends{padding:16px 18px 12px;margin-bottom:18px}
.health-range{display:flex;gap:8px;margin-bottom:12px}
.health-range a{padding:6px 12px;border:1px solid var(--line);border-radius:999px;color:var(--muted);text-decoration:none;font-weight:650}
.health-range a[aria-current]{color:var(--brand-ink);background:var(--brand);border-color:transparent}
.health-charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
.health-chart{padding:10px 12px 8px;border-radius:var(--radius-sm);background:var(--surface-2);color:var(--brand)}
.health-chart header{display:flex;justify-content:space-between;gap:8px;align-items:baseline;color:var(--text)}
.health-chart h3{margin:0;font-size:13px;font-weight:650}
.health-chart strong{font-family:var(--font-num);font-size:13px}
.health-chart svg{display:block;width:100%;height:92px;margin-top:6px}
.health-axis,.health-footnote,.health-empty{color:var(--muted);font-size:12px}
.health-axis{display:flex;justify-content:space-between;margin:0}
.health-log h2{font-size:var(--text-h2)}
.health-day{margin:0 0 8px;padding:0 14px}
.health-day summary{display:flex;justify-content:space-between;gap:12px;padding:12px 0;cursor:pointer;font-weight:650}
.health-day summary span{color:var(--muted);font-weight:500;text-align:right}
.health-day time{font-family:var(--font-num)}
@media (max-width:800px){.health-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.health-day summary{flex-direction:column;align-items:flex-start}.health-day summary span{text-align:left}}
</style></head><body>${siteHeader("/health/daily", "", { theme, returnTo: `/health/daily?range=${selected}` })}
<main class="health-wrap"><h1>个人健康</h1><p class="health-lead">Apple Health 按北京时间一天一条。步数、距离（米）、能量（千卡）、时长（分钟）、心率（bpm）、HRV（毫秒）、血氧（%）、体重（kg）以外的字段都可以空着。睡眠的入睡和醒来是北京时间的钟点。</p>
${body}</main></body></html>`;
}
