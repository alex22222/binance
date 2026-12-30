import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { readHealthArchive } from "../src/health-archive.mjs";
import { personalHealthHtml } from "../src/personal-health-html.mjs";

const token = "FIXTURE-ARCHIVE-7Q";

const fixture = {
  source: "示例体检机构",
  summary: "示例档案，数字均为虚构。",
  referenceNotes: ["示例参考范围：仅供版式测试。"],
  metrics: [
    { key: "weight", label: "体重", unit: "kg" },
    { key: "bp", label: "血压", unit: "mmHg" },
    { key: "alt", label: "丙氨酸氨基转移酶", unit: "U/L" }
  ],
  imaging: [
    { key: "liver", label: "肝脏超声" }
  ],
  checkups: [
    {
      year: 2091,
      date: "2091-06-06",
      examNo: "EX-FIXTURE-1",
      place: "北区示例门诊",
      heightCm: "171.5",
      metrics: {
        weight: { value: "61.0", status: "plain" },
        bp: { value: "121/81", status: "watch", note: "正常高值" },
        alt: { value: token, status: "high" }
      },
      imaging: {
        liver: { value: "回声均匀（示例）", status: "plain" }
      },
      findings: ["示例异常 <script>"]
    },
    {
      year: 2092,
      date: "2092-07-07",
      examNo: "EX-FIXTURE-2",
      place: "南区示例门诊",
      heightCm: "171.5",
      metrics: {
        weight: { value: "62.0", status: "plain" },
        bp: { value: "110/70", status: "plain" }
      },
      imaging: {
        liver: { status: "missing" }
      },
      findings: []
    }
  ],
  disclaimer: "示例声明：不是诊断，也不能代替医生。示例药物请按医嘱服用。",
  suggestions: [
    { id: "walk", title: "作息", text: `示例建议每天步行。${token}` }
  ]
};

async function writeArchive(t, value, { mode = 0o600, name = "health-archive.json", root = null } = {}) {
  const dir = root || await mkdtemp(join(tmpdir(), "health-archive-"));
  if (!root) t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, name);
  await mkdir(dir, { recursive: true });
  await writeFile(file, typeof value === "string" ? value : JSON.stringify(value));
  await chmod(file, mode);
  return { dir, file };
}

test("signed-in markup renders the external archive and keeps the daily report", async (t) => {
  const { file } = await writeArchive(t, fixture);
  const archive = await readHealthArchive({ filePath: file });
  assert.equal(archive.source, "示例体检机构");
  assert.equal(archive.checkups[0].year, 2091);
  const html = personalHealthHtml({
    today: "2092-07-07",
    days: [{ date: "2092-07-07", steps: 4321, note: "日报仍然在" }],
    archive
  });
  assert.match(html, /最新日报/);
  assert.match(html, /4321 步|4,321 步/);
  assert.match(html, /日报仍然在/);
  assert.match(html, /id="health-archive-title">体检档案/);
  assert.match(html, /示例体检机构 · 2 次/);
  assert.match(html, /data-archive="metrics"/);
  assert.match(html, /data-archive="imaging"/);
  assert.match(html, /id="health-imaging-title">影像所见/);
  assert.match(html, /id="health-findings-title">各年异常/);
  assert.match(html, /id="health-advice-title">健康建议/);
  assert.match(html, /href="#health-archive-title"/);
  assert.match(html, /href="#health-advice-title"/);
  assert.match(html, /href="#health-log-title"/);
  assert.match(html, new RegExp(`data-year="2091" data-metric="alt" class="health-high"><span class="health-year">2091-06-06</span>${token}`));
  assert.match(html, /data-year="2091" data-metric="bp" class="health-watch"><span class="health-year">2091-06-06<\/span>121\/81<span class="health-cell-note">正常高值<\/span>/);
  assert.match(html, /data-year="2092" data-metric="alt" class="health-missing"><span class="health-year">2092-07-07<\/span>未查/);
  assert.match(html, /data-year="2092" data-metric="liver" class="health-missing"><span class="health-year">2092-07-07<\/span>未查/);
  assert.match(html, /EX-FIXTURE-1/);
  assert.match(html, /该年没有列入异常清单/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /标红是该年报告列为异常或高于当次参考范围，橙色是报告写的血压正常高值。未查表示该年没有这项检查。/);
  assert.match(html, /\.health-high\{color:var\(--red\)/);
  assert.match(html, /\.health-watch\{color:var\(--orange\)/);
  assert.match(html, /@media\(max-width:900px\)\{[\s\S]*\.health-table thead\{display:none\}/);
  assert.match(html, /@media\(max-width:900px\)\{[\s\S]*\.health-year\{position:static/);
  assert.match(html, /@media\(max-width:640px\)\{[\s\S]*\.health-table tr\{grid-template-columns:1fr\}/);
  const plain = personalHealthHtml({ days: [], today: "2092-07-07" });
  assert.match(plain, /还没有健康日报/);
  assert.doesNotMatch(plain, /体检档案|FIXTURE-ARCHIVE-7Q/);
  const unloaded = personalHealthHtml({
    days: [{ date: "2092-07-07", steps: 4321 }],
    today: "2092-07-07",
    archive: { unavailable: true }
  });
  assert.match(unloaded, /4321 步|4,321 步/);
  assert.match(unloaded, /体检档案未加载/);
  assert.doesNotMatch(unloaded, /href="#health-advice-title"/);
  assert.doesNotMatch(unloaded, /data-archive="metrics"|FIXTURE-ARCHIVE-7Q/);
});

test("a missing, loose, inside-checkout, or invalid archive file contributes no values", async (t) => {
  const root = resolve(".");
  assert.equal(await readHealthArchive({ filePath: "", repositoryRoot: root }), null);
  assert.equal((await readHealthArchive({ filePath: "health-archive.json", repositoryRoot: root })).unavailable, true);
  const missing = join(tmpdir(), `missing-health-archive-${Date.now()}.json`);
  assert.equal((await readHealthArchive({ filePath: missing, repositoryRoot: root })).unavailable, true);

  const loose = await writeArchive(t, fixture, { mode: 0o644 });
  assert.equal((await readHealthArchive({ filePath: loose.file, repositoryRoot: root })).unavailable, true);

  const inside = await writeArchive(t, fixture);
  assert.equal((await readHealthArchive({ filePath: inside.file, repositoryRoot: inside.dir })).unavailable, true);

  const linkedDir = await mkdtemp(join(tmpdir(), "health-archive-link-"));
  t.after(() => rm(linkedDir, { recursive: true, force: true }));
  const link = join(linkedDir, "health-archive.json");
  await symlink(inside.file, link);
  assert.equal((await readHealthArchive({ filePath: link, repositoryRoot: linkedDir })).unavailable, true);

  const invalid = await writeArchive(t, `{"checkups":[{"year":2091,"metrics":{"alt":{"value":"${token}","status":"abnormal"}}}]}`);
  const rejected = await readHealthArchive({ filePath: invalid.file, repositoryRoot: root });
  assert.deepEqual(rejected, { unavailable: true });
  assert.doesNotMatch(JSON.stringify(rejected), new RegExp(token));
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

async function signIn(request, origin) {
  const signed = await request("/login", {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({ username: "fixture-user", password: "fixture-password", next: "/health/daily" })
  });
  assert.equal(signed.status, 303);
  return signed.headers.get("set-cookie").split(";")[0];
}

test("the signed-in page reads the archive file and other requests do not", async (t) => {
  const { file } = await writeArchive(t, fixture);
  const { request, origin } = await startDashboard(t, { HEALTH_ARCHIVE_PATH: file });
  const leaked = new RegExp(`${token}|EX-FIXTURE-1|121/81`);
  const anonymous = await request("/health/daily");
  assert.equal(anonymous.status, 303);
  assert.equal(anonymous.headers.get("location"), "/login?next=" + encodeURIComponent("/health/daily"));
  assert.doesNotMatch(await anonymous.text(), leaked);
  const login = await request("/login");
  assert.doesNotMatch(await login.text(), leaked);
  const api = await request("/api/health/daily");
  assert.equal(api.status, 401);
  assert.doesNotMatch(await api.text(), leaked);
  for (const path of ["/health-archive.json", "/api/health/archive", "/src/health-archive.mjs", `/${encodeURIComponent(file)}`]) {
    const response = await request(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(await response.text(), "Not found");
  }
  const bearer = await request("/health-archive.json", { headers: { authorization: "Bearer fixture-ingest" } });
  assert.equal(bearer.status, 401);
  assert.doesNotMatch(await bearer.text(), leaked);

  const cookie = await signIn(request, origin);
  const page = await request("/health/daily", { headers: { cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /还没有健康日报/);
  assert.match(html, new RegExp(`data-year="2091" data-metric="alt" class="health-high"><span class="health-year">2091-06-06</span>${token}`));
  assert.match(html, /data-archive="imaging"/);
  assert.match(html, /各年异常/);
  assert.match(html, /健康建议/);
  assert.match(html, /正常高值/);
  const saved = await request("/api/health/daily", {
    method: "POST",
    headers: { authorization: "Bearer fixture-ingest", "content-type": "application/json" },
    body: JSON.stringify({ date: "2092-07-07", steps: 4321 })
  });
  assert.equal(saved.status, 200);
  const again = await request("/health/daily", { headers: { cookie } });
  const report = await again.text();
  assert.match(report, /4321 步|4,321 步/);
  assert.match(report, new RegExp(token));
  const data = await request("/api/health/daily", { headers: { cookie } });
  assert.equal(data.status, 200);
  assert.doesNotMatch(await data.text(), leaked);
  const hidden = await request("/health-archive.json", { headers: { cookie } });
  assert.equal(hidden.status, 404);
  assert.equal(await hidden.text(), "Not found");
});

test("a missing archive file does not break the daily report", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "health-archive-missing-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { request, origin } = await startDashboard(t, { HEALTH_ARCHIVE_PATH: join(dir, "health-archive.json") });
  const saved = await request("/api/health/daily", {
    method: "POST",
    headers: { authorization: "Bearer fixture-ingest", "content-type": "application/json" },
    body: JSON.stringify({ date: "2092-07-07", steps: 4321 })
  });
  assert.equal(saved.status, 200);
  const cookie = await signIn(request, origin);
  const page = await request("/health/daily", { headers: { cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /最新日报/);
  assert.match(html, /4321 步|4,321 步/);
  assert.match(html, /指标趋势/);
  assert.match(html, /体检档案未加载/);
  assert.doesNotMatch(html, /data-archive="metrics"|FIXTURE-ARCHIVE-7Q|EX-FIXTURE-1/);
});
