import assert from "node:assert/strict";
import test from "node:test";
import { createLoginLimiter, loginClientKey } from "../src/dashboard-login-limit.mjs";

test("eight failures in the window block the client, and a success clears them", () => {
  let now = 1_000;
  const limiter = createLoginLimiter({ now: () => now });
  for (let attempt = 0; attempt < 7; attempt += 1) assert.equal(limiter.recordFailure("203.0.113.8"), false);
  assert.equal(limiter.recordFailure("203.0.113.8"), true);
  assert.equal(limiter.blocked("203.0.113.8"), true);
  assert.equal(limiter.blocked("203.0.113.9"), false);
  now += 15 * 60 * 1000;
  assert.equal(limiter.blocked("203.0.113.8"), false);
  limiter.recordFailure("203.0.113.9");
  limiter.recordSuccess("203.0.113.9");
  assert.equal(limiter.blocked("203.0.113.9"), false);
});

test("unverified headers cannot change a direct or loopback peer key", () => {
  assert.equal(loginClientKey({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-for": "203.0.113.4, 10.0.0.1" } }), "127.0.0.1");
  assert.equal(loginClientKey({ socket: { remoteAddress: "::1" }, headers: { "x-real-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9" } }), "::1");
  assert.equal(loginClientKey({ socket: { remoteAddress: "198.51.100.2" }, headers: { "x-forwarded-for": "203.0.113.4" } }), "198.51.100.2");
  assert.equal(loginClientKey({ socket: {}, headers: {} }), "unknown");
});

test("only an explicitly exclusive peer and matching single-hop observations identify a client", () => {
  const peer = "127.0.0.1", ip = "192.0.2.4";
  const headers = { "x-forwarded-proto": "https", "x-real-ip": ip, "x-forwarded-for": "192.0.2.9, " + ip };
  const key = (extra, trusted = peer, remoteAddress = peer) =>
    loginClientKey({ socket: { remoteAddress }, headers: { ...headers, ...extra } }, trusted);
  assert.equal(key({}, ""), peer);
  assert.equal(key({}, "127.0.0.2"), peer);
  assert.equal(key({}, peer, "192.0.2.8"), "192.0.2.8");
  assert.equal(key({ "x-forwarded-proto": "http" }), peer);
  assert.equal(key({ "x-real-ip": undefined }), peer);
  assert.equal(key({ "x-forwarded-for": undefined }), peer);
  assert.equal(key({ "x-forwarded-for": "192.0.2.4, 192.0.2.9" }), peer);
  for (const value of ["", "unknown", "192.0.2.1:44", "fe80::1%eth0", ip + ", " + ip]) {
    assert.equal(key({ "x-real-ip": value, "x-forwarded-for": value }), peer);
  }
  assert.equal(key({}), ip);
  assert.equal(key({ "x-forwarded-for": ip }), ip);
  assert.equal(key({ "x-real-ip": "2001:db8::1", "x-forwarded-for": "2001:db8::1" }), "2001:db8::1");
});
