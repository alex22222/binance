import assert from "node:assert/strict";
import { createContext, runInContext } from "node:vm";
import test from "node:test";
import { strategyLabHtml } from "../src/strategy-lab-html.mjs";
class Node {
  children = []; text = "";
  set textContent(value) { this.text = value; }
  get textContent() { return this.text + this.children.map(row => row.textContent).join(" "); }
  append(...rows) { this.children.push(...rows); } setAttribute() {}
}
test("Paper observation, archive and Live use independent clocks with missing archives and stale price marks", () => {
  const script = strategyLabHtml().match(/<script>([\s\S]*)<\/script>/)[1];
  const parent = new Node();
  const fixture = { generatedAt: "2026-12-04T02:00:00Z", paper: { s: { status: "AVAILABLE", updatedAt: "2026-12-04T01:59:00Z", position: { markedAt: "2026-10-01T00:00:00Z" } } }, dailyJournal: { status: "MISSING", records: [] }, trace: { status: "AVAILABLE" } };
  const strategy = { id: "s", performance: { trades: 1, period: { to: "2026-11-01T00:00:00Z" } } };
  const context = createContext({ fixture, strategy, parent, location: { hash: "" }, document: { createElement: () => new Node() } });
  runInContext(script.slice(0, script.indexOf('    document.getElementById("strategySearch").addEventListener')), context);
  runInContext("data=fixture;renderEvidenceClocks(parent,strategy)", context);
  assert.match(parent.textContent, /前向 Paper 最近观察.*2026-10-01/s);
  assert.match(parent.textContent, /每日归档.*尚无该策略归档/s);
  assert.match(parent.textContent, /实盘结果.*2026-11-01/s);
  assert.match(parent.textContent, /日期缺失不推断 Paper 未运行/);
  assert.match(parent.textContent, /不抵销每日归档缺口/);
});
