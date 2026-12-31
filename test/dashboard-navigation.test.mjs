import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm, writeFile, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { assetViewFromSearch, dashboardLoginLocation, safeDashboardReturn } from "../src/dashboard-navigation.mjs";

test("only explicit readonly paths, parameter values and safe fragments may survive login", () => {
  for (const path of ["/market?period=20d", "/assets?view=history", "/assets?view=pnl&settings=fixed-expenses", "/dashboard?view=execution#execution-status", "/strategies#adaptive-momentum", "/crypto/desk?shift=2026-12-04T09:00"]) assert.equal(safeDashboardReturn(path), path);
  for (const path of ["https://evil.test", "//evil.test", "/\\evil.test", "/%2f%2fevil.test", "/%252f%252fevil.test", "/assets?view=history%0d%0aLocation:x", "/assets?settings=logout", "/assets?view=history&settings=logout", "/logout", "/api/emergency-stop", "/api/theme?set=dark", "/assets?view=history&view=pnl", "/assets?next=https://evil.test", "/market/../logout", "/assets#\nlogout"]) assert.equal(safeDashboardReturn(path), "/", path);
  assert.equal(assetViewFromSearch("?view=history"), "history");
  assert.equal(assetViewFromSearch("?view=logout"), "overview");
  assert.equal(dashboardLoginLocation("/assets?view=history"), "/login?next=%2Fassets%3Fview%3Dhistory");
});

test("login returns to the canonical document path with its safe query and fragment", () => {
  for (const path of ["/strategies/", "/btc-radar/", "/btc-radar/?view=detail#chart"]) {
    const canonical = path.replace(/\/(?=\?|$)/, "");
    assert.equal(safeDashboardReturn(path), canonical);
    assert.equal(dashboardLoginLocation(path), `/login?next=${encodeURIComponent(canonical)}`);
  }
});

test("only fixed expense views accept their month form, edit links and save confirmation", () => {
  const page = "/assets?settings=fixed-expenses&month=2026-12";
  const category = encodeURIComponent("AI 与数字订阅");
  for (const query of ["category=", "saved=1", "edit=subscription-1#expense-editor", `category=${category}#expense-breakdown`,
    `category=${category.replace("%20", "+")}&edit=abc123`, `category=${category}&saved=1`]) {
    const path = `${page}&${query}`;
    assert.equal(safeDashboardReturn(path), path);
  }
  for (const query of ["saved=0", "edit=", "edit=../logout", "edit=" + "a".repeat(49), "edit=x&edit=y", "category=AI+other", "category=%0a", "action=payment"]) {
    assert.equal(safeDashboardReturn(`${page}&${query}`), "/");
  }
  for (const query of ["edit=abc123", "saved=1", "category=", `category=${category}`]) {
    assert.equal(safeDashboardReturn(`/assets?settings=refresh-schedule&${query}`), "/");
  }
});

test("expired document sessions preserve readonly views; APIs, origins, logout marker and limiter stay protected", async t => {
  const dir = await mkdtemp(join(tmpdir(), "website-login-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "authorization-sentinel.json"), "unchanged");
  const socket = createServer(); await new Promise(done => socket.listen(0, "127.0.0.1", done));
  const port = socket.address().port; await new Promise(done => socket.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["scripts/serve-live-dashboard.mjs"], { cwd: resolve("."), env: { ...process.env,
    DASHBOARD_PORT: String(port), PERSONAL_ASSETS_DIR: dir, DASHBOARD_USERNAME: "fixture-user", DASHBOARD_PASSWORD: "fixture-only-password", DASHBOARD_PUBLIC_ORIGIN: origin,
    DASHBOARD_MARKET_INDEX_DISABLED: "1", DASHBOARD_STOCK_MARKET_DISABLED: "1", DASHBOARD_WALLET_BALANCE_DISABLED: "1", PERSONAL_ASSETS_FX_DISABLED: "1" }, stdio: "ignore" });
  t.after(async () => { if (child.exitCode === null) { const stopped = new Promise(done => child.once("exit", done)); child.kill("SIGTERM"); await stopped; } });
  for (let n = 0; n < 80; n++) { try { if ((await fetch(origin + "/login")).ok) break; } catch {} await new Promise(done => setTimeout(done, 25)); }
  const request = (path, options = {}) => fetch(origin + path, { redirect: "manual", ...options });
  for (const path of ["/market?period=20d", "/operations", "/dashboard?view=execution", "/assets?view=history", "/strategies?unused=1"]) {
    const response = await request(path, { headers: { Cookie: "dashboard_session=expired" } });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), dashboardLoginLocation(path));
  }
  for (const path of ["/api/assets", "/api/dashboard-safety", "/assets/app.mjs"]) assert.equal((await request(path)).status, 401);
  assert.equal((await request("/market", { headers: { "Sec-Fetch-Mode": "cors", Accept: "application/json" } })).status, 401);
  const post = (next, password = "fixture-only-password", headers = {}) => request("/login", { method: "POST", headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams({ username: "fixture-user", password, next }) });
  const loginPage = await (await request(dashboardLoginLocation("/assets?view=history"))).text();
  assert.match(loginPage, /<meta name="referrer" content="same-origin">/);
  assert.match(loginPage, /name="next" value="\/assets\?view=history"/);
  assert.doesNotMatch(loginPage, /type="checkbox"[^>]*checked/);
  const signed = await post("/assets?view=history");
  assert.equal(signed.headers.get("location"), "/assets?view=history");
  assert.match(signed.headers.get("set-cookie"), /Max-Age=43200/);
  const cookie = signed.headers.get("set-cookie").split(";")[0];
  for (const path of ["/strategies/", "/btc-radar/", "/assets?settings=fixed-expenses&month=2026-12&category=&saved=1"]) {
    const redirect = await request(path);
    const next = new URL(redirect.headers.get("location"), origin).searchParams.get("next");
    const destination = (await post(next)).headers.get("location");
    assert.equal((await request(destination, { headers: { Cookie: cookie } })).status, 200, path);
    assert.equal(destination, path.replace(/\/$/, ""));
  }
  assert.equal((await request("/login?next=%2Fdashboard%3Fview%3Dexecution", { headers: { Cookie: cookie } })).headers.get("location"), "/dashboard?view=execution");
  assert.equal((await post("/assets?settings=logout")).headers.get("location"), "/");
  assert.equal((await post("/", "fixture-only-password", { Origin: "https://evil.test" })).status, 403);
  assert.equal((await post("/", "fixture-only-password", { Origin: "null" })).status, 403);
  const wrong = await post("/assets?view=pnl", "wrong"); assert.equal(wrong.status, 401); assert.match(await wrong.text(), /name="next" value="\/assets\?view=pnl"/);
  const basic = `Basic ${Buffer.from("fixture-user:fixture-only-password").toString("base64")}`;
  assert.equal((await request("/operations", { headers: { Cookie: "dashboard_session=signed-out", Authorization: basic } })).status, 303);
  let limited;
  for (let attempt = 0; attempt < 8; attempt++) limited = await post("/assets?view=history", "wrong");
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "900");
  assert.match(await limited.text(), /name="next" value="\/assets\?view=history"/);
  assert.equal((await post("/assets?view=history")).status, 429, "correct credentials do not bypass the active limiter");
  assert.equal(await readFile(join(dir, "authorization-sentinel.json"), "utf8"), "unchanged");
  assert.deepEqual(await readdir(dir), ["authorization-sentinel.json"]);
});
