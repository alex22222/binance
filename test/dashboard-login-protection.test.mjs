import assert from "node:assert/strict";
import { Server } from "node:http";
import test from "node:test";
import { dashboardSessionCookie } from "../src/dashboard-auth.mjs";

// Capture the real handler without binding a port or using any external service.
async function handler(t) {
  const config = { enabled: true, username: "fixture-user", password: "fixture-password" };
  let serve;
  t.mock.method(Server.prototype, "listen", function () {
    [serve] = this.listeners("request");
    return this;
  });
  const original = process.env;
  process.env = { DASHBOARD_USERNAME: config.username, DASHBOARD_PASSWORD: config.password };
  try {
    await import(`../scripts/serve-live-dashboard.mjs?fixture=${encodeURIComponent(t.name)}`);
  } finally {
    process.env = original;
  }
  return async ({ forwarded, basic, form, cookie, login } = {}) => {
    const headers = { cookie, ...forwarded };
    if (basic) headers.authorization = "Basic " + Buffer.from(config.username + ":" + basic).toString("base64");
    if (form) headers["content-type"] = "application/x-www-form-urlencoded";
    const request = {
      method: form ? "POST" : "GET", url: form || login ? "/login" : "/", headers,
      socket: { remoteAddress: "127.0.0.1" },
      async *[Symbol.asyncIterator]() { yield new URLSearchParams({ username: config.username, password: form }).toString(); }
    };
    const response = {
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { this.body = body; }
    };
    await serve(request, response);
    return response;
  };
}

test("the verified last hop isolates clients and keeps Basic and form failures together", async t => {
  const send = await handler(t);
  const original = process.env;
  process.env = { DASHBOARD_EXCLUSIVE_PROXY_IP: "127.0.0.1" };
  t.after(() => { process.env = original; });
  const via = (ip, prefix = "") => ({ "x-forwarded-proto": "https", "x-real-ip": ip, "x-forwarded-for": prefix + ip });
  const a = "192.0.2.1", b = "192.0.2.2";
  for (let i = 0; i < 7; i++) {
    assert.equal((await send({ forwarded: via(a, "198.51.100." + i + ", "), basic: "invalid" })).status, 303);
    assert.equal((await send({ forwarded: via(b), form: "invalid" })).status, 401);
  }
  assert.equal((await send({ forwarded: via(b), basic: "fixture-password" })).status, 200);
  assert.equal((await send({ forwarded: via(a), form: "invalid" })).status, 429);
  assert.equal((await send({ forwarded: via(b), form: "invalid" })).status, 401);
  assert.equal((await send({ forwarded: via(b), form: "fixture-password" })).status, 303);
  assert.equal((await send({ forwarded: via(a, b + ", "), basic: "fixture-password" })).status, 429);
});

test("a direct loopback caller cannot split its limit with proxy-shaped headers", async t => {
  const send = await handler(t);
  const original = process.env;
  process.env = {};
  t.after(() => { process.env = original; });
  for (let i = 1; i <= 8; i++) {
    const ip = "192.0.2." + i;
    const forwarded = { "x-real-ip": ip, "x-forwarded-for": ip, "x-forwarded-proto": "https" };
    assert.equal((await send({ forwarded, form: "invalid" })).status, i === 8 ? 429 : 401);
  }
});

test("Basic and form credentials share a limit without locking out valid sessions", async t => {
  const send = await handler(t);
  const cookie = dashboardSessionCookie({ username: "fixture-user", password: "fixture-password" }).split(";")[0];
  for (let i = 0; i < 7; i++) assert.equal((await send({ form: "invalid" })).status, 401);
  assert.equal((await send({ cookie: "dashboard_session=signed-out", basic: "fixture-password" })).status, 303);
  assert.equal((await send({})).status, 303);
  const blocked = await send({ basic: "invalid" });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers["Retry-After"], "900");
  assert.equal((await send({ basic: "fixture-password" })).status, 429);
  assert.equal((await send({ cookie, basic: "invalid" })).status, 200);
  assert.equal((await send({ form: "fixture-password" })).status, 429);
});

test("a successful Basic login clears prior failures before the threshold", async t => {
  const send = await handler(t);
  for (let i = 0; i < 7; i++) assert.equal((await send({ basic: "invalid" })).status, 303);
  assert.equal((await send({ basic: "fixture-password" })).status, 200);
  for (let i = 0; i < 7; i++) assert.equal((await send({ basic: "invalid" })).status, 303);
  assert.equal((await send({ form: "invalid" })).status, 429);
});

test("login and every failed form render honor the saved theme", async t => {
  const send = await handler(t);
  const cookie = "hq-theme=dark";
  assert.match((await send({ login: true, cookie })).body.slice(0, 100), /data-theme="dark"/);
  for (let i = 1; i <= 9; i++) {
    const response = await send({ form: "invalid", cookie });
    assert.equal(response.status, i < 8 ? 401 : 429);
    assert.match(response.body.slice(0, 100), /data-theme="dark"/);
  }
  assert.doesNotMatch((await send({ login: true, cookie: "hq-theme=light" })).body.slice(0, 100), /data-theme="dark"/);
});
