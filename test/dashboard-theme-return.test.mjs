import assert from "node:assert/strict";
import test from "node:test";
import { handlePersonalAssetsRequest } from "../src/personal-assets-routes.mjs";
import { safeReturnPath, themeToggleHref } from "../src/site-shell.mjs";

async function toggle(next) {
  const request = { method: "GET", headers: {}, url: "/api/theme?" + new URLSearchParams({ set: "dark", next }) };
  const response = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end() {} };
  await handlePersonalAssetsRequest({ request, response });
  assert.equal(response.status, 302);
  assert.match(response.headers["Set-Cookie"], /^hq-theme=dark;/);
  return response.headers.Location;
}

test("theme redirects reject decoded controls and ambiguous paths", async () => {
  for (const next of ["/\t/other", "/\r/other", "/\n/other", "/\0/other", "/\u007f/other", "/ /other", "/\\other", "//other", "/%2Fother", "/..//other"]) {
    assert.equal(await toggle(next), "/");
    assert.equal(safeReturnPath(next, "/market"), "/market");
    assert.equal(themeToggleHref("dark", next), "/api/theme?set=dark&next=%2F");
  }
});

test("theme redirects preserve local page parameters and fragments", async () => {
  for (const next of ["/", "/market?period=5d", "/crypto/desk?shift=2001-01-02T09%3A00", "/assets?view=history&category=%E4%B9%A6#row", "/fund-manager?date=2001-01-02"]) {
    assert.equal(await toggle(next), next);
    assert.equal(themeToggleHref("dark", next), "/api/theme?set=dark&next=" + encodeURIComponent(next));
  }
});
