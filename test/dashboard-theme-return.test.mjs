import assert from "node:assert/strict";
import { ServerResponse } from "node:http";
import { PassThrough } from "node:stream";
import test from "node:test";
import { handlePersonalAssetsRequest } from "../src/personal-assets-routes.mjs";
import { safeReturnPath, siteHeader, themeToggleHref } from "../src/site-shell.mjs";

async function redirect(url) {
  const request = { method: "GET", headers: {}, url };
  const response = new ServerResponse(request);
  const wire = new PassThrough();
  response.assignSocket(wire);
  await handlePersonalAssetsRequest({ request, response });
  const headers = wire.read().toString("latin1");
  assert.match(headers, /^HTTP\/1\.1 302 /);
  assert.match(headers, /^Set-Cookie: hq-theme=dark;/m);
  return headers.match(/^Location: (.+)$/m)[1];
}

function toggle(next) {
  return redirect("/api/theme?" + new URLSearchParams({ set: "dark", next }));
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

test("theme redirects encode Unicode without changing query structure or existing escapes", async () => {
  const origin = "https://example.invalid";
  for (const next of [
    "/assets?category=书籍&tag=A%26B&tag=%2b+%25&empty=&flag#章节📖",
    "/assets?分组=日本語&tag=e\u0301&tag=%E4%B9%A6#résumé",
    "/目录?category=" + "书".repeat(128) + "#末尾"
  ]) {
    const expected = new URL(next, origin);
    const link = siteHeader("/assets", "", { returnTo: next }).match(/href="(\/api\/theme\?set=dark&next=[^"]+)"/)[1];
    for (const location of [await toggle(next), await redirect(link)]) {
      assert.equal(location, expected.pathname + expected.search + expected.hash);
      const target = new URL(location, origin);
      assert.equal(target.origin, origin);
      assert.deepEqual([...target.searchParams], [...expected.searchParams]);
      assert.equal(target.hash, expected.hash);
    }
  }
});

test("theme redirects use UTF-8 escapes even for Latin-1 characters allowed by Node", async () => {
  assert.equal(await toggle("/assets?category=café#été"), "/assets?category=caf%C3%A9#%C3%A9t%C3%A9");
});
