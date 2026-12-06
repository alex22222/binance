import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { dashboardLoginLocation } from "../src/dashboard-navigation.mjs";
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

test("health writes require the ingest token, reads require login, and /health stays the probe", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "personal-health-http-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const socket = createServer();
  await new Promise((done) => socket.listen(0, "127.0.0.1", done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const token = "fixture-health-ingest-token";
  const child = spawn(process.execPath, ["scripts/serve-live-dashboard.mjs"], {
    cwd: resolve("."),
    env: {
      ...process.env,
      DASHBOARD_PORT: String(port),
      PERSONAL_ASSETS_DIR: dir,
      DASHBOARD_USERNAME: "fixture-user",
      DASHBOARD_PASSWORD: "fixture-only-password",
      DASHBOARD_PUBLIC_ORIGIN: origin,
      HEALTH_INGEST_TOKEN: token,
      DASHBOARD_MARKET_INDEX_DISABLED: "1",
      DASHBOARD_STOCK_MARKET_DISABLED: "1",
      DASHBOARD_WALLET_BALANCE_DISABLED: "1",
      PERSONAL_ASSETS_FX_DISABLED: "1"
    },
    stdio: "ignore"
  });
  t.after(async () => {
    if (child.exitCode === null) {
      const stopped = new Promise((done) => child.once("exit", done));
      child.kill("SIGTERM");
      await stopped;
    }
  });
  const request = (path, options = {}) => fetch(origin + path, { redirect: "manual", ...options });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try { if ((await request("/login")).ok) break; } catch { /* server still binding */ }
    await new Promise((done) => setTimeout(done, 25));
  }
  const bearer = (value) => ({ authorization: `Bearer ${value}` });
  const post = (body, authorization) => request("/api/health/daily", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(authorization ? bearer(authorization) : {}) },
    body: JSON.stringify(body)
  });

  const loggedOut = await request("/health/daily");
  assert.equal(loggedOut.status, 303);
  assert.equal(loggedOut.headers.get("location"), dashboardLoginLocation("/health/daily"));
  const probe = await request("/health");
  assert.equal(probe.status, 401);
  assert.match(await probe.text(), /Authentication required/);

  for (const authorization of [undefined, "wrong-token"]) {
    const rejected = await post(sample, authorization);
    assert.equal(rejected.status, 401, authorization || "missing token");
    const text = await rejected.text();
    assert.match(text, /Authentication required/);
    assert.doesNotMatch(text, new RegExp(token));
  }
  assert.equal((await readdir(dir)).includes("personal-health.sqlite"), false);

  const saved = await post(sample, token);
  assert.equal(saved.status, 200);
  const savedBody = await saved.json();
  assert.equal(savedBody.written, 1);
  assert.deepEqual(savedBody.dates, ["2099-01-01"]);
  assert.equal(savedBody.results[0].action, "insert");
  assert.doesNotMatch(JSON.stringify(savedBody), new RegExp(token));

  const batch = await post([
    { date: "2099-01-02", steps: 1200, note: "数组补记" },
    { date: "2099-01-03", resting_hr: 57, asleep_min: 400, weight_kg: 70.4 }
  ], token);
  assert.equal(batch.status, 200);
  assert.equal((await batch.json()).written, 2);

  const basic = `Basic ${Buffer.from("fixture-user:fixture-only-password").toString("base64")}`;
  const authedProbe = await request("/health", { headers: { Authorization: basic } });
  assert.equal(authedProbe.status, 200);
  const probeBody = await authedProbe.json();
  assert.equal(probeBody.status, "ok");
  assert.equal(probeBody.steps, undefined);

  const page = await request("/health/daily?range=30d", { headers: { Authorization: basic } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /个人健康/);
  assert.match(html, /8,432 步|8432 步/);
  assert.match(html, /数组补记/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, new RegExp(token));

  const api = await request("/api/health/daily?range=all", { headers: { Authorization: basic } });
  assert.equal(api.status, 200);
  const listed = await api.json();
  assert.equal(listed.latest.date, "2099-01-03");
  assert.equal(listed.latest.weight_kg, 70.4);
  assert.deepEqual(listed.days.map((day) => day.date), ["2099-01-01", "2099-01-02", "2099-01-03"]);

  const tokenRead = await request("/api/health/daily", { headers: bearer(token) });
  assert.equal(tokenRead.status, 401);
  const tokenAssets = await request("/api/assets", { headers: bearer(token) });
  assert.equal(tokenAssets.status, 401);
  const tokenStop = await request("/api/emergency-stop", {
    method: "POST",
    headers: { ...bearer(token), "Content-Type": "application/json", Origin: origin },
    body: "{}"
  });
  assert.equal(tokenStop.status, 401);

  const removed = await request("/api/health/daily", {
    method: "DELETE",
    headers: { "Content-Type": "application/json", ...bearer(token) },
    body: JSON.stringify({ dates: ["2099-01-01", "2099-01-02", "2099-01-03"] })
  });
  assert.equal(removed.status, 200);
  assert.equal((await removed.json()).deleted, 3);
  const after = await request("/api/health/daily", { headers: { Authorization: basic } });
  assert.equal((await after.json()).latest, null);
});
