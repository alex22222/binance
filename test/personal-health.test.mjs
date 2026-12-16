import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  archiveEntry, CHECKUPS, HEALTH_CONTEXT, HEALTH_DISCLAIMER, HEALTH_SUGGESTIONS
} from "../src/health-archive.mjs";
import { personalHealthHtml } from "../src/personal-health-html.mjs";
import { deleteHealthDays, readHealthDays, upsertHealthDays } from "../src/personal-health.mjs";

const sample = {
  date: "2099-01-01",
  steps: 8432,
  walking_distance_m: 6120,
  active_kcal: 420,
  exercise_min: 32,
  stand_hours: 10,
  daylight_min: 48,
  resting_hr: 58,
  avg_hr: 72,
  max_hr: 141,
  hrv_sdnn_ms: 46,
  spo2: 97.5,
  sleep_start: "23:40",
  sleep_end: "07:05",
  in_bed_min: 460,
  asleep_min: 430,
  deep_min: 70,
  rem_min: 90,
  core_min: 250,
  awake_min: 20,
  sleep_hr: 54,
  sleep_spo2: 96.2,
  weight_kg: null,
  vo2max: 42.5,
  note: "测试点评 <script>alert(1)</script>\n多睡一会儿。"
};

test("health days upsert by date, keep nulls, and can be removed", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "personal-health-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const first = await upsertHealthDays({ stateDir: dir, records: [sample], now: new Date("2099-01-01T00:00:00Z") });
  assert.equal(first.written, 1);
  assert.equal((await stat(join(dir, "personal-health.sqlite"))).mode & 0o777, 0o600);
  assert.equal(first.results[0].action, "insert");
  const replaced = await upsertHealthDays({
    stateDir: dir,
    records: [{ date: "2099-01-02", steps: 1000, note: "补历史" }, { ...sample, steps: 9000, weight_kg: 71.2 }],
    now: new Date("2099-01-02T00:00:00Z")
  });
  assert.deepEqual(replaced.dates, ["2099-01-02", "2099-01-01"]);
  assert.equal(replaced.results.find((row) => row.date === "2099-01-01").action, "replace");
  const days = await readHealthDays({ stateDir: dir });
  assert.deepEqual(days.map((day) => day.date), ["2099-01-01", "2099-01-02"]);
  assert.equal(days[0].steps, 9000);
  assert.equal(days[0].weight_kg, 71.2);
  assert.equal(days[0].vo2max, 42.5);
  assert.equal(days[1].steps, 1000);
  assert.equal(days[1].resting_hr, null);
  assert.equal(days[1].note, "补历史");
  await assert.rejects(upsertHealthDays({ stateDir: dir, records: [{ date: "2099-01-03", steps: -1 }] }), /steps 超出可记录范围/);
  assert.equal((await readHealthDays({ stateDir: dir })).length, 2, "a rejected row does not partially write");
  await assert.rejects(upsertHealthDays({ stateDir: dir, records: [{ date: "1999-01-01", steps: 1 }] }), /date/);
  await assert.rejects(upsertHealthDays({ stateDir: dir, records: [{ date: "2099-01-01", token: "secret" }] }), /无法识别/);
  const removed = await deleteHealthDays({ stateDir: dir, dates: ["2099-01-01", "2099-01-01"] });
  assert.equal(removed.deleted, 1);
  assert.deepEqual((await readHealthDays({ stateDir: dir })).map((day) => day.date), ["2099-01-02"]);
  const missing = await deleteHealthDays({ stateDir: dir, dates: ["2099-01-01"] });
  assert.equal(missing.deleted, 0);
  await upsertHealthDays({
    stateDir: dir,
    records: ["01", "02", "03", "04"].map((day, index) => ({ date: `2099-03-${day}`, steps: index + 1 }))
  });
  assert.deepEqual((await readHealthDays({ stateDir: dir, limit: 2 })).map((day) => day.date), ["2099-03-03", "2099-03-04"]);
});

test("the health page renders trends, escapes the note, and follows the shell", () => {
  const html = personalHealthHtml({
    today: "2099-01-02",
    range: "7d",
    days: [
      { ...sample, date: "2099-01-01", steps: 1000, resting_hr: 60, hrv_sdnn_ms: 40, asleep_min: 400, weight_kg: 70 },
      { ...sample, date: "2099-01-02", steps: 9000, resting_hr: 55, hrv_sdnn_ms: 48, asleep_min: 430, weight_kg: 71.2 }
    ]
  });
  assert.match(html, /<title>个人健康 · HQ Capital/);
  assert.match(html, /<a href="\/health\/daily" aria-current="page">个人健康<\/a>/);
  assert.match(html, /9000 步|9,000 步/);
  assert.match(html, /<polyline /);
  assert.match(html, /aria-label="步数，区间内 2 个有值的日期/);
  assert.match(html, /href="\/health\/daily\?range=30d"/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)/);
  assert.match(html, /多睡一会儿。/);
  const gapped = personalHealthHtml({
    today: "2099-01-07",
    range: "7d",
    days: [
      { date: "2099-01-01", steps: 1000 },
      { date: "2099-01-02", steps: 1100 },
      { date: "2099-01-03", steps: null },
      { date: "2099-01-07", steps: 9000 }
    ]
  });
  const stepsChart = gapped.match(/<section class="health-chart">[\s\S]*?<\/section>/)[0];
  assert.equal(stepsChart.match(/<polyline /g).length, 1);
  assert.equal(stepsChart.match(/<circle /g).length, 3);
  assert.match(stepsChart, /<circle cx="60.0" cy="[^"]+" r="2.6"><title>2099-01-02 /);
  assert.doesNotMatch(stepsChart, /<polyline points="[^"]*310\.0/);
  const empty = personalHealthHtml({ days: [], today: "2099-01-02" });
  assert.match(empty, /还没有健康日报/);
  assert.equal(empty.match(/aria-current="page"/g).length, 1);
});

test("daily summary uses the latest day while the charts date their last observation", () => {
  const html = personalHealthHtml({
    today: "2099-01-03", days: [
      { date: "2099-01-01", resting_hr: 61 },
      { date: "2099-01-02", weight_kg: 71.2 },
      { date: "2099-01-03", steps: 0 }
    ]
  });
  assert.doesNotMatch(html, /Apple Health 按北京时间一天一条/);
  const summary = html.match(/<dl class="health-summary">([\s\S]*?)<\/dl>/)[1];
  assert.match(summary, /<dt>步数<\/dt><dd><b>0<\/b> 步/);
  assert.match(summary, /<dt>静息心率<\/dt><dd>—/);
  assert.match(html, /61 bpm<\/strong><time datetime="2099-01-01">/);
  assert.match(html, /<dt>体重<\/dt><dd>71.2 kg/);
  assert.doesNotMatch(html, /无数值|<details class="health-day" open>/);
});

async function startDashboard(t, environment = {}) {
  const dir = await mkdtemp(join(tmpdir(), "personal-health-http-"));
  const socket = createServer();
  await new Promise((done) => socket.listen(0, "127.0.0.1", done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["scripts/serve-live-dashboard.mjs"], {
    cwd: resolve("."),
    env: {
      DASHBOARD_PORT: String(port), PERSONAL_ASSETS_DIR: dir,
      BOT_CONFIG: join(dir, "unused.json"),
      DASHBOARD_USERNAME: "fixture-user", DASHBOARD_PASSWORD: "fixture-password",
      HEALTH_INGEST_TOKEN: "fixture-ingest", ...environment
    },
    stdio: "ignore"
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = new Promise((done) => child.once("exit", done));
      child.kill("SIGTERM");
      await stopped;
    }
    await rm(dir, { recursive: true, force: true });
  });
  const request = (path, options = {}) => fetch(origin + path, { redirect: "manual", ...options });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      if ((await request("/")).ok) return { request, dir, origin };
    } catch { /* server still binding */ }
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error("Fixture dashboard did not start");
}

test("private report reads, scoped ingest, and browser sign-in work through the dashboard", async (t) => {
  const { request, dir, origin } = await startDashboard(t);
  const basic = { authorization: `Basic ${Buffer.from("fixture-user:fixture-password").toString("base64")}` };
  const ingest = { authorization: "Bearer fixture-ingest", "content-type": "application/json" };
  const write = (method, records, headers = ingest) => request("/api/health/daily", {
    method, headers, body: JSON.stringify(records)
  });

  assert.match(await (await request("/")).text(), /href="\/health\/daily"/);
  const target = "/health/daily?range=30d";
  const anon = await request(target);
  assert.equal(anon.status, 303);
  assert.equal(anon.headers.get("location"), "/login?next=" + encodeURIComponent(target));
  assert.equal((await request("/api/health/daily")).status, 401);
  assert.equal((await request("/api/health/daily", { headers: ingest })).status, 401);
  assert.equal((await request("/api/snapshot", { headers: ingest })).status, 401);
  assert.equal((await request("/not-a-route", { headers: { authorization: "Bearer unrelated" } })).status, 404);
  assert.equal((await write("POST", sample, { "content-type": "application/json", ...basic })).status, 401);
  assert.equal((await write("DELETE", { dates: [sample.date] }, { ...ingest, authorization: "Bearer incorrect" })).status, 401);
  assert.deepEqual(await readdir(dir), []);

  const saved = await write("POST", [sample, { date: "2099-01-02", weight_kg: 71.2 }]);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).written, 2);
  const data = await request("/api/health/daily?range=all", { headers: basic });
  assert.equal(data.status, 200);
  assert.equal(data.headers.get("cache-control"), "no-store");
  assert.equal((await data.json()).latest.weight_kg, 71.2);

  const login = await request(anon.headers.get("location"));
  assert.equal(login.status, 200);
  assert.match(await login.text(), /type="password"/);
  const form = (next, password = "fixture-password", formOrigin = origin) => request("/login", {
    method: "POST", headers: { origin: formOrigin },
    body: new URLSearchParams({ username: "fixture-user", password, next })
  });
  assert.equal((await form(target, "fixture-password", "https://other.example")).status, 403);
  assert.equal((await form(target, "wrong")).status, 401);
  const redirected = await form("https://other.example");
  assert.equal(redirected.headers.get("location"), "/health/daily");
  const signed = await form(target);
  assert.equal(signed.status, 303);
  assert.equal(signed.headers.get("location"), target);
  const setCookie = signed.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Secure/i);
  assert.match(setCookie, /SameSite=Lax/i);
  const cookie = setCookie.split(";")[0];
  const page = await request(target, { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  const html = await page.text();
  assert.match(html, /href="\/health\/daily\?range=30d" aria-current="true"/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /action="\/logout"/);
  assert.equal((await request("/api/health/daily", { headers: { cookie } })).status, 200);
  assert.equal((await request("/api/health/daily", { headers: { cookie: cookie + "invalid" } })).status, 401);
  assert.equal((await write("DELETE", { dates: [sample.date] }, { cookie, "content-type": "application/json" })).status, 401);

  assert.equal((await request("/logout", { method: "POST", headers: { cookie } })).status, 403);
  const out = await request("/logout", { method: "POST", headers: { cookie, origin } });
  assert.equal(out.status, 303);
  const signedOut = out.headers.get("set-cookie").split(";")[0];
  assert.equal((await request("/api/health/daily", { headers: { ...basic, cookie: signedOut } })).status, 401);
  const removed = await write("DELETE", { dates: [sample.date] });
  assert.equal(removed.status, 200);
  assert.equal((await removed.json()).deleted, 1);
  const remaining = await (await request("/api/health/daily", { headers: basic })).json();
  assert.deepEqual(remaining.days.map((day) => day.date), ["2099-01-02"]);
});

test("missing read credentials or ingest token keeps private routes closed", async (t) => {
  const { request, dir } = await startDashboard(t, { DASHBOARD_PASSWORD: "", HEALTH_INGEST_TOKEN: "" });
  const closed = await request("/health/daily");
  assert.equal(closed.status, 503);
  assert.doesNotMatch(await closed.text(), /体检档案|93\.9|中度脂肪肝|缬沙坦氨氯地平片/);
  assert.equal((await request("/api/health/daily")).status, 503);
  const result = await request("/api/health/daily", {
    method: "POST", headers: { authorization: "Bearer fixture-ingest", "content-type": "application/json" },
    body: JSON.stringify(sample)
  });
  assert.equal(result.status, 401);
  assert.deepEqual(await readdir(dir), []);
});

test("password attempts share a limit across the login form and HTTP Basic reads", async (t) => {
  const { request, origin } = await startDashboard(t);
  const form = (password) => request("/login", {
    method: "POST", headers: { origin },
    body: new URLSearchParams({ username: "fixture-user", password })
  });
  const signed = await form("fixture-password");
  assert.equal(signed.status, 303);
  const cookie = signed.headers.get("set-cookie").split(";")[0];
  for (let index = 0; index < 7; index += 1) {
    assert.equal((await form("wrong")).status, 401);
  }
  const basic = (password) => request("/api/health/daily", {
    headers: { authorization: "Basic " + Buffer.from("fixture-user:" + password).toString("base64") }
  });
  assert.equal((await basic("wrong")).status, 429);
  const blocked = await form("fixture-password");
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("retry-after"), "900");
  assert.equal((await basic("fixture-password")).status, 429);
  assert.equal((await request("/api/health/daily", { headers: { cookie } })).status, 200);
});

function cellText(html, table, year, metric) {
  const section = html.match(new RegExp(`<table[^>]*data-archive="${table}"[\\s\\S]*?</table>`));
  assert.ok(section, table);
  const cell = section[0].match(new RegExp(`<td data-year="${year}" data-metric="${metric}"([^>]*)>([\\s\\S]*?)</td>`));
  assert.ok(cell, `${table} ${year} ${metric}`);
  const raw = cell[2].replace(/<span class="health-year">\d{4}<\/span>/, "");
  return { attrs: cell[1], text: raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() };
}

test("checkup archive uses each report's values and marks tests that year skipped", () => {
  assert.deepEqual(CHECKUPS.map((item) => item.year), [2018, 2019, 2021, 2023, 2024, 2025, 2026]);
  assert.equal(CHECKUPS.some((item) => item.year === 2020 || item.year === 2022), false);
  const expectMetric = (year, key, value, status, note = "") => {
    const cell = archiveEntry(year).metrics[key];
    assert.equal(cell.value, value, `${year} ${key}`);
    assert.equal(cell.status, status, `${year} ${key} status`);
    assert.equal(cell.note, note, `${year} ${key} note`);
  };
  const expectImage = (year, key, value, status) => {
    const cell = archiveEntry(year).imaging[key];
    assert.equal(cell.value, value, `${year} imaging ${key}`);
    assert.equal(cell.status, status, `${year} imaging ${key} status`);
  };

  expectMetric(2018, "weight", "85", "plain");
  expectMetric(2018, "bmi", "24.7", "high");
  expectMetric(2018, "bp", "135/85", "watch", "正常高值");
  expectMetric(2018, "fattyLiver", "未见", "plain");
  expectMetric(2018, "alt", "80", "high");
  expectMetric(2018, "ast", "49", "high");
  for (const key of ["ggt", "tc", "tg", "ldl"]) expectMetric(2018, key, "未查", "missing");
  expectImage(2018, "prostate", "未查", "missing");
  expectImage(2018, "thyroid", "未查", "missing");
  assert.equal(archiveEntry(2018).imaging.prostate.note, "外科触诊未见明显异常");
  assert.deepEqual(archiveEntry(2018).findings, [
    "超重",
    "血压正常高值（收缩压 120–139 mmHg 和/或舒张压 80–89 mmHg）",
    "丙氨酸氨基转移酶增高",
    "天门冬氨酸氨基转移酶增高",
    "视力减退原因待查"
  ]);

  expectMetric(2019, "weight", "77.3", "plain");
  expectMetric(2019, "bmi", "22.7", "plain");
  expectMetric(2019, "bp", "142/87", "high", "增高");
  expectMetric(2019, "alt", "40", "plain");
  expectMetric(2019, "ast", "29", "plain");
  expectMetric(2019, "ggt", "35", "plain");
  expectMetric(2019, "tc", "4.91", "plain");
  expectMetric(2019, "tg", "1.49", "plain");
  expectMetric(2019, "ldl", "3.20", "plain");
  assert.deepEqual(archiveEntry(2019).findings, ["血压增高", "视力减退原因待查"]);
  assert.equal(archiveEntry(2019).examNo, "9320190922198");

  expectMetric(2021, "weight", "82", "plain");
  expectMetric(2021, "bmi", "24.2", "high");
  expectMetric(2021, "bp", "138/85", "watch", "正常高值");
  expectMetric(2021, "fattyLiver", "轻度", "high");
  expectMetric(2021, "alt", "40", "plain");
  expectMetric(2021, "ast", "19", "plain");
  expectMetric(2021, "ggt", "41", "plain");
  expectMetric(2021, "tc", "5.49", "plain");
  expectMetric(2021, "tg", "1.68", "plain");
  expectMetric(2021, "ldl", "3.60", "plain");
  expectImage(2021, "kidney", "双肾形态大小位置正常", "plain");
  assert.equal(archiveEntry(2021).examNo, "9320210122076");

  expectMetric(2023, "weight", "90.9", "plain");
  expectMetric(2023, "bmi", "27.3", "high");
  expectMetric(2023, "bp", "149/85", "high", "收缩压增高");
  expectMetric(2023, "alt", "157", "high");
  expectMetric(2023, "ast", "62", "high");
  expectMetric(2023, "ggt", "120", "high");
  expectMetric(2023, "tc", "5.71", "high");
  expectMetric(2023, "tg", "2.54", "high");
  expectMetric(2023, "ldl", "3.60", "high");
  expectImage(2023, "prostate", "钙化灶", "high");
  expectImage(2023, "thyroid", "双侧回声尚均匀", "plain");
  expectImage(2023, "liverCyst", "未见", "plain");
  assert.equal(archiveEntry(2023).heightCm, "182.5");
  assert.equal(archiveEntry(2023).date, "2023-03-31");

  expectMetric(2024, "weight", "93.9", "plain");
  expectMetric(2024, "bmi", "27.7", "high");
  expectMetric(2024, "bp", "129/82", "plain");
  expectMetric(2024, "fattyLiver", "轻至中度", "high", "非均匀性可能");
  expectMetric(2024, "alt", "163", "high");
  expectMetric(2024, "ast", "62", "high");
  expectMetric(2024, "ggt", "118", "high");
  expectMetric(2024, "tc", "5.85", "high");
  expectMetric(2024, "tg", "2.52", "high");
  expectMetric(2024, "ldl", "3.99", "high");
  expectImage(2024, "kidney", "左肾结石约 4×4 mm；肾柱肥大可能约 23×16 mm", "high");
  expectImage(2024, "prostate", "形态正常，回声均匀", "plain");
  assert.equal(archiveEntry(2024).place, "外之滩门诊部");
  assert.equal(archiveEntry(2024).examNo, "5520240328073");
  assert.ok(archiveEntry(2024).findings.includes("胰腺显示不清"));
  assert.ok(archiveEntry(2024).findings.includes("慢性咽炎"));
  assert.ok(archiveEntry(2024).findings.includes("丙氨酸氨基转移酶增高，天门冬氨酸氨基转移酶增高，γ-谷氨酰转移酶增高"));

  expectMetric(2025, "weight", "91.3", "plain");
  expectMetric(2025, "bmi", "27.0", "high");
  expectMetric(2025, "bp", "136/86", "plain", "本次正常");
  expectMetric(2025, "fattyLiver", "轻度", "high");
  expectMetric(2025, "alt", "64", "high");
  expectMetric(2025, "ast", "28", "plain");
  expectMetric(2025, "ggt", "76", "high");
  expectMetric(2025, "tc", "5.71", "high");
  expectMetric(2025, "tg", "2.71", "high");
  expectMetric(2025, "ldl", "3.41", "high");
  expectImage(2025, "kidney", "左肾钙化灶约 3×2 mm", "high");
  expectImage(2025, "liverCyst", "未见", "plain");
  assert.ok(archiveEntry(2025).findings.includes("高血压病史（本次体检血压正常）"));

  expectMetric(2026, "weight", "90.8", "plain");
  expectMetric(2026, "bmi", "26.7", "high");
  expectMetric(2026, "bp", "128/74", "plain", "本次正常");
  expectMetric(2026, "fattyLiver", "中度", "high");
  expectMetric(2026, "alt", "128", "high");
  expectMetric(2026, "ast", "51", "high");
  expectMetric(2026, "ggt", "69", "high");
  expectMetric(2026, "tc", "5.61", "high");
  expectMetric(2026, "tg", "2.72", "high");
  expectMetric(2026, "ldl", "3.44", "high");
  expectImage(2026, "fattyLiver", "中度", "high");
  expectImage(2026, "liverCyst", "肝左叶约 9×8 mm", "high");
  expectImage(2026, "kidney", "左肾钙化灶约 4×3 mm", "high");
  expectImage(2026, "prostate", "钙化灶", "high");
  expectImage(2026, "thyroid", "双侧回声欠均匀", "high");
  assert.equal(archiveEntry(2026).examNo, "9320260327058");
  assert.equal(archiveEntry(2026).date, "2026-03-27");
  assert.ok(archiveEntry(2026).findings.includes("肝囊肿"));
  assert.equal(archiveEntry(2026).findings.includes("视力减退原因待查"), false);

  const advice = HEALTH_SUGGESTIONS.map((item) => item.text).join("\n");
  assert.equal(HEALTH_CONTEXT.medication, "缬沙坦氨氯地平片");
  assert.equal(HEALTH_CONTEXT.statedHeightCm, 182);
  assert.equal(HEALTH_CONTEXT.targetWeightKg, 80);
  assert.match(HEALTH_DISCLAIMER, /不是诊断/);
  assert.match(HEALTH_DISCLAIMER, /不能代替医生/);
  assert.match(HEALTH_DISCLAIMER, /不要自行减量、换药或停药/);
  assert.match(advice, /腰椎间盘突出/);
  assert.match(advice, /少跑跳/);
  assert.match(advice, /原始报告不在这七次体检里，这里没有核对/);
  assert.match(advice, /182 cm/);
  assert.match(advice, /80 kg/);
  assert.doesNotMatch(`${HEALTH_DISCLAIMER}\n${advice}`, /建议停药|可以停药|停止服用缬沙坦|换成其他降压药/);
});

test("the signed-in page shows the archive and suggestions with the daily report", () => {
  const html = personalHealthHtml({
    today: "2099-01-02",
    days: [{ date: "2099-01-02", steps: 1000, note: "档案旁白 <b>不执行</b>" }]
  });
  assert.ok(html.indexOf("指标趋势") < html.indexOf("体检档案"));
  assert.ok(html.indexOf("体检档案") < html.indexOf("健康建议"));
  assert.ok(html.indexOf("健康建议") < html.indexOf("逐日明细"));
  assert.match(html, /name="robots" content="noindex"/);
  assert.equal(cellText(html, "metrics", 2018, "ggt").text, "未查");
  assert.match(cellText(html, "metrics", 2018, "ggt").attrs, /health-missing/);
  assert.equal(cellText(html, "metrics", 2024, "weight").text, "93.9");
  assert.match(cellText(html, "metrics", 2018, "bp").text, /135\/85/);
  assert.match(cellText(html, "metrics", 2018, "bp").text, /正常高值/);
  assert.match(cellText(html, "metrics", 2018, "bp").attrs, /health-watch/);
  assert.match(cellText(html, "metrics", 2026, "alt").attrs, /health-high/);
  assert.equal(cellText(html, "metrics", 2019, "bmi").text, "22.7");
  assert.equal(cellText(html, "metrics", 2019, "bmi").attrs, "");
  assert.match(cellText(html, "imaging", 2018, "prostate").text, /未查/);
  assert.match(cellText(html, "imaging", 2018, "prostate").text, /外科触诊未见明显异常/);
  assert.match(cellText(html, "imaging", 2026, "liverCyst").text, /9×8 mm/);
  assert.match(cellText(html, "metrics", 2026, "fattyLiver").text, /中度/);
  const year2019 = html.match(/<article class="health-finding" data-year="2019">[\s\S]*?<\/article>/)[0];
  assert.match(year2019, /视力减退原因待查/);
  assert.doesNotMatch(year2019, /脂肪肝/);
  const year2026 = html.match(/<article class="health-finding" data-year="2026">[\s\S]*?<\/article>/)[0];
  assert.match(year2026, /中度脂肪肝/);
  assert.match(year2026, /肝囊肿/);
  assert.match(html, /data-suggestion="exercise"/);
  assert.match(html, /少跑跳/);
  assert.match(html, /不是诊断/);
  assert.match(html, /&lt;b&gt;不执行&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>不执行<\/b>/);
  const empty = personalHealthHtml({ days: [], today: "2026-03-27" });
  assert.match(empty, /还没有健康日报/);
  assert.ok(empty.indexOf("还没有健康日报") < empty.indexOf("体检档案"));
  assert.match(empty, /健康建议/);
  assert.equal(empty.match(/aria-current="page"/g).length, 1);
});

test("archive numbers stay in the authenticated page and out of public files", async () => {
  const allowed = new Set([
    resolve("src/health-archive.mjs"),
    resolve("test/personal-health.test.mjs")
  ]);
  const files = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "artifacts") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (/\.(mjs|js|html|json|css|md|txt)$/.test(entry.name)) files.push(path);
    }
  }
  await walk(resolve("."));
  const marker = "中度脂肪肝";
  const hits = [];
  for (const path of files) {
    if ((await readFile(path, "utf8")).includes(marker)) hits.push(path);
  }
  assert.deepEqual(hits.sort(), [...allowed].sort());
});

test("checkup archive is not readable without the health login", async (t) => {
  const { request, origin } = await startDashboard(t);
  const marker = /体检档案|93\.9|中度脂肪肝|缬沙坦氨氯地平片|9320260327058/;
  const anon = await request("/health/daily");
  assert.equal(anon.status, 303);
  assert.doesNotMatch(await anon.text(), marker);
  assert.doesNotMatch(await (await request("/login")).text(), marker);
  assert.doesNotMatch(await (await request("/")).text(), marker);
  assert.doesNotMatch(await (await request("/api/health/daily")).text(), marker);
  for (const path of ["/src/health-archive.mjs", "/health-archive.json", "/health-archive.mjs"]) {
    const missed = await request(path);
    assert.equal(missed.status, 404);
    assert.doesNotMatch(await missed.text(), marker);
  }
  const signed = await request("/login", {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({ username: "fixture-user", password: "fixture-password" })
  });
  const cookie = signed.headers.get("set-cookie").split(";")[0];
  const page = await request("/health/daily", { headers: { cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /体检档案/);
  assert.match(html, /93\.9/);
  assert.match(html, /中度脂肪肝/);
  assert.match(html, /缬沙坦氨氯地平片/);
  assert.match(html, /不是诊断/);
  assert.match(html, /未查/);
  const api = await (await request("/api/health/daily", { headers: { cookie } })).json();
  assert.equal(JSON.stringify(api).includes("中度脂肪肝"), false);
  assert.equal(JSON.stringify(api).includes("93.9"), false);
});

test("localhost can sign in and out on the dashboard port", async (t) => {
  const { request, origin } = await startDashboard(t);
  const localhost = new URL(origin);
  localhost.hostname = "localhost";
  const headers = { origin: localhost.origin };
  const body = new URLSearchParams({ username: "fixture-user", password: "fixture-password" });
  assert.equal((await request("/login", { method: "POST", headers, body })).status, 303);
  assert.equal((await request("/logout", { method: "POST", headers })).status, 303);
  localhost.port = localhost.port === "12345" ? "12346" : "12345";
  assert.equal((await request("/login", { method: "POST", headers: { origin: localhost.origin }, body })).status, 403);
});
