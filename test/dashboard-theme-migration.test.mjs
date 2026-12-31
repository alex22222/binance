import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { personalAssetsHtml } from "../src/personal-assets-html.mjs";

function boot(theme, cookie, values, toggle) {
  const document = {
    cookie, documentElement: { dataset: {} },
    addEventListener: (type, callback) => { if (type === "DOMContentLoaded") callback(); },
    querySelector: () => toggle
  };
  const localStorage = {
    getItem: key => values[key] ?? null,
    setItem: (key, value) => { values[key] = value; }
  };
  const script = personalAssetsHtml({ nonce: "test", theme }).match(/<script nonce="test">([\s\S]*?)<\/script>/)[1];
  runInNewContext(script, { document, localStorage });
  return [document.documentElement.dataset.theme, values["assets-theme"], values["hq-theme"], document.cookie.split(";")[0]];
}

test("assets migrates the old preference only when there is no theme cookie", () => {
  const dark = ["dark", "dark", "dark", "hq-theme=dark"];
  const light = ["light", "light", "light", "hq-theme=light"];
  for (const key of ["assets-theme", "hq-theme"]) {
    assert.deepEqual(boot("light", "other=1", { [key]: "dark" }), dark);
    assert.deepEqual(boot("light", "other=1; hq-theme=light", { [key]: "dark" }), light);
    assert.deepEqual(boot("dark", "hq-theme=dark", { [key]: "light" }), dark);
    assert.deepEqual(boot("light", "", { [key]: "invalid" }), light);
  }
});

test("the shared assets menu offers light mode immediately after migrating dark", () => {
  const link = { href: "/api/theme?set=dark&next=%2Fassets", lastChild: {}, setAttribute(name, value) { this[name] = value; } };
  boot("light", "", { "assets-theme": "dark" }, link);
  assert.equal(link.href, "/api/theme?set=light&next=%2Fassets");
  assert.equal(link["aria-label"], "明亮模式");
  assert.equal(link.lastChild.textContent, "明亮模式");
});
