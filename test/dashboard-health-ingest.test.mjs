import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import * as auth from "../src/dashboard-auth.mjs";

const path = "/api/health/daily";
const date = "2001-01-02";
const record = { date, steps: 17 };

async function capture(t) {
  const dir = await mkdtemp(join(tmpdir(), "dashboard-ingest-"));
  const original = process.env;
  const username = randomUUID(), password = randomUUID(), token = randomUUID();
  process.env = { PERSONAL_ASSETS_DIR: dir, DASHBOARD_USERNAME: username, DASHBOARD_PASSWORD: password, HEALTH_INGEST_TOKEN: token };
  t.after(async () => {
    process.env = original;
    await rm(dir, { recursive: true, force: true });
  });
  let serve;
  t.mock.method(Server.prototype, "listen", function () {
    [serve] = this.listeners("request");
    return this;
  });
  await import("../scripts/serve-live-dashboard.mjs?ingest=" + encodeURIComponent(t.name));
  async function send(method, url, headers = {}, body) {
    const request = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(request, { method, url, headers: { ...(body && { "content-type": "application/json" }), ...headers }, socket: { remoteAddress: "127.0.0.1" } });
    const response = {
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { this.body = body; }
    };
    await serve(request, response);
    return response;
  }
  const basic = { authorization: "Basic " + Buffer.from(username + ":" + password).toString("base64") };
  const session = { cookie: auth.dashboardSessionCookie({ username, password }).split(";")[0] };
  return { dir, send, basic, session, bearer: { authorization: "Bearer " + token } };
}

test("a health token never grants read access or access to another route", async t => {
  const { dir, send, bearer } = await capture(t);
  for (const [method, url] of [["GET", path], ["PUT", path], ["POST", path + "/other"], ["POST", "/api/theme"], ["GET", "/api/buy-authorization-status"]]) {
    assert.equal((await send(method, url, bearer)).status, 401);
  }
  if (!auth.healthIngestGate) {
    for (const method of ["POST", "DELETE"]) assert.equal((await send(method, path, bearer, record)).status, 401);
  }
  assert.deepEqual(await readdir(dir), []);
});

// Run against the website release with its own auth and personal-assets handlers.
if (auth.healthIngestGate) {
  test("only the dedicated Bearer can create or delete a health day", async t => {
    const { dir, send, basic, session, bearer } = await capture(t);
    async function denied() {
      for (const method of ["POST", "DELETE"]) {
        for (const headers of [{}, basic, session, { authorization: "Bearer wrong" }, { ...session, authorization: "Bearer wrong" }]) {
          assert.equal((await send(method, path, headers, { date, steps: 88 })).status, 401);
        }
      }
    }
    await denied();
    assert.deepEqual(await readdir(dir), []);
    const saved = await send("POST", path, bearer, record);
    assert.equal(saved.status, 200);
    assert.equal(JSON.parse(saved.body).written, 1);
    const file = join(dir, "personal-health.sqlite");
    const bytes = await readFile(file);
    await denied();
    assert.deepEqual(await readFile(file), bytes);
    for (const headers of [session, basic]) {
      const result = await send("GET", path, headers);
      assert.equal(result.status, 200);
      assert.equal(JSON.parse(result.body).days[0].steps, record.steps);
    }
    const removed = await send("DELETE", path + "?date=" + date, bearer);
    assert.equal(removed.status, 200);
    assert.equal(JSON.parse(removed.body).deleted, 1);
    assert.deepEqual(JSON.parse((await send("GET", path, session)).body).days, []);
    delete process.env.HEALTH_INGEST_TOKEN;
    assert.equal((await send("POST", path, bearer, record)).status, 401);
    assert.deepEqual(JSON.parse((await send("GET", path, session)).body).days, []);
  });

  test("dedicated writes neither clear nor consume login failures and work during lockout", async t => {
    const { send, basic, session, bearer } = await capture(t);
    const bad = { authorization: "Basic invalid" };
    for (let i = 0; i < 6; i++) assert.equal((await send("GET", path, bad)).status, 401);
    for (const headers of [basic, bad, session, {}, { authorization: "Bearer wrong" }]) {
      assert.equal((await send("POST", path, headers, record)).status, 401);
    }
    assert.equal((await send("GET", path, bad)).status, 401);
    const blocked = await send("GET", path, bad);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers["Retry-After"], "900");
    const signedOut = { cookie: "dashboard_session=signed-out" };
    for (const method of ["POST", "DELETE"]) {
      for (const headers of [signedOut, { ...signedOut, ...basic }, { ...signedOut, authorization: "Bearer wrong" }]) {
        assert.equal((await send(method, path, headers, record)).status, 401);
      }
    }
    assert.equal((await send("POST", path, { ...signedOut, ...bearer }, record)).status, 200);
    const removed = await send("DELETE", path, { ...signedOut, ...bearer }, { date });
    assert.equal(removed.status, 200);
    assert.equal(JSON.parse(removed.body).deleted, 1);
    assert.equal((await send("GET", path, basic)).status, 429);
    assert.equal((await send("GET", path, session)).status, 200);
  });

  test("a valid dedicated DELETE preserves pending form failures", async t => {
    const { send, bearer } = await capture(t);
    const form = { "content-type": "application/x-www-form-urlencoded" };
    for (let i = 0; i < 7; i++) assert.equal((await send("POST", "/login", form)).status, 401);
    const removed = await send("DELETE", path, bearer, { date });
    assert.equal(removed.status, 200);
    assert.equal(JSON.parse(removed.body).deleted, 0);
    assert.equal((await send("GET", path, { authorization: "Basic invalid" })).status, 429);
  });
}
