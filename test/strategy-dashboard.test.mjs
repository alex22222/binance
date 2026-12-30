import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { buildDashboard } from "../scripts/generate-strategy-dashboard.mjs";

const execFileAsync = promisify(execFile);
const config = JSON.parse(await readFile("config.example.json", "utf8"));
const mock = {
  mode: "mock",
  runId: "latest",
  completedAt: "2026-12-30T08:10:00Z",
  symbol: "NVDA",
  amountUsdt: 50,
  quantity: 0.5,
  proceedsUsdt: 55,
  realizedPnlUsdt: 5,
  returnPct: 10,
  exitReason: "TAKE_PROFIT",
  walletAccess: false,
  onchainBroadcast: false,
  notificationSent: false
};

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "binance-strategy-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, "scripts"));
  const script = "scripts/generate-strategy-dashboard.mjs";
  await copyFile(script, join(directory, script));
  await copyFile("config.example.json", join(directory, "config.example.json"));
  const generate = async (env = {}) => {
    await execFileAsync(process.execPath, [script], { cwd: directory, env });
    return readFile(join(directory, "artifacts/strategy-mock-dashboard.html"), "utf8");
  };
  return { directory, generate };
}

test("a clean checkout previews example rules without inventing a trade or creating a config", async (t) => {
  const { directory, generate } = await fixture(t);
  const preview = await generate();
  assert.match(preview, /示例配置/);
  assert.doesNotMatch(preview, /飞书送达|TAKE_PROFIT|href="\/"/);
  await assert.rejects(readFile(join(directory, "config.json")), { code: "ENOENT" });
  await assert.rejects(generate({ BOT_CONFIG: "missing.json" }), /missing.json/);

  await writeFile(join(directory, "config.json"), JSON.stringify(config));
  const empty = await generate();
  assert.match(empty, /暂无模拟记录/);
  assert.doesNotMatch(empty, /示例配置|飞书送达|TAKE_PROFIT/);
});

test("the latest saved simulation remains visible without a notification or trace", async (t) => {
  const { directory, generate } = await fixture(t);
  const results = join(directory, "state", "mock-trades");
  await mkdir(results, { recursive: true });
  await writeFile(join(directory, "config.json"), JSON.stringify({ ...config, traceFile: "custom.jsonl" }));
  await writeFile(join(results, "older.json"), JSON.stringify({
    ...mock, runId: "older", completedAt: "2026-12-29T07:00:00Z", notificationSent: true
  }));
  await writeFile(join(results, "latest.json"), JSON.stringify(mock));
  const summary = await generate();
  assert.match(summary, /RUN latest/);
  assert.match(summary, /飞书未确认发送/);
  assert.match(summary, /未找到本次运行的操作记录/);
  assert.doesNotMatch(summary, /RUN older|飞书送达|13 个可验证动作/);

  const entry = { runId: "latest", sequence: 1, timestamp: mock.completedAt, event: "startup", status: "succeeded", details: { value: "<script>test</script>" } };
  await writeFile(join(directory, "custom.jsonl"), [entry, { ...entry, runId: "older", details: { other: "unrelated" } }].map((row) => JSON.stringify(row)).join("\n"));
  const report = await generate();
  assert.match(report, /1 条操作记录/);
  assert.match(report, /&lt;script&gt;test&lt;\/script&gt;/);
  assert.doesNotMatch(report, /unrelated|<script>test<\/script>/);
});

test("a linked snapshot shows configured R thresholds without leaking raw config or treating the simulation as live", () => {
  const html = buildDashboard({
    config: { ...config, mode: "live", finalTakeProfitR: 3, symbols: ["<b>NVDA</b>"], extra: "private-sentinel" },
    mock,
    timeline: [],
    generatedAt: mock.completedAt,
    liveLink: true
  });
  assert.match(html, /href="\/"/);
  assert.match(html, /模拟盈亏/);
  assert.match(html, /−1R/);
  assert.match(html, /\+3R/);
  assert.match(html, /&lt;b&gt;NVDA&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>NVDA<\/b>|private-sentinel|undefined%|NaN/);
});
