import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { emptyPortfolio, readPersonalAssets, savePersonalAssets } from "../src/personal-assets.mjs";
import { disableAssetFund, runAssetFundCycle } from "../src/personal-assets-funds.mjs";

process.env.PERSONAL_ASSETS_FX_DISABLED = "1";
async function fixture(t) {
  const stateDir = await mkdtemp(join(tmpdir(), "assets-disable-fund-"));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const portfolio = emptyPortfolio();
  portfolio.accounts[0] = { id: "hsbc-one", name: "HSBC One", platform: "汇丰基金", basis: "total", reviewStatus: "confirmed" };
  portfolio.entries = [
    { id: "hsbc-dashboard-total", accountId: "hsbc-one", kind: "total", name: "One", category: "组合资产", currency: "HKD", amount: 1234.56, asOf: "2026-10-30", source: "manual" },
    { id: "hsbc-total", accountId: "hsbc-one", kind: "holding", name: "Reference fund", category: "货币基金", currency: "HKD", amount: 1200, asOf: "2026-10-29", source: "api" },
  ];
  const assets = await savePersonalAssets({ stateDir, portfolio, revision: 0 });
  const config = { schemaVersion: 1, bindings: [{ entryId: "hsbc-total", accountId: "hsbc-one", isin: "HK0000465903", quantity: "100", confirmedOn: "2026-10-25", enabled: true, fingerprint: "0".repeat(64), lastError: "historic target guard", lastFetchedAt: "2026-10-29T23:00:00Z", lastAppliedAt: "2026-10-29T23:00:01Z" }], stockPnlEstimates: [] };
  await writeFile(join(stateDir, "personal-assets-funds.json"), JSON.stringify(config), { mode: 0o600 });
  return { stateDir, assets, config };
}

test("disabling a stale holding on a total account changes only its stored enabled flag", async t => {
  const { stateDir, assets, config } = await fixture(t);
  config.bindings.push({ ...config.bindings[0], entryId: "other-fund", isin: "HK0000857299", quantity: "2" });
  const path = join(stateDir, "personal-assets-funds.json");
  await writeFile(path, JSON.stringify(config));
  const ledger = await readFile(join(stateDir, "personal-assets.json"));
  const result = await disableAssetFund({ stateDir, entryId: "hsbc-total", revision: assets.revision });
  assert.equal(result.bindings.find(row => row.entryId === "hsbc-total").enabled, false);
  config.bindings[0].enabled = false;
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), config);
  assert.deepEqual(await readFile(join(stateDir, "personal-assets.json")), ledger);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  const saved = await readFile(path);
  await disableAssetFund({ stateDir, entryId: "hsbc-total", revision: assets.revision });
  assert.deepEqual(await readFile(path), saved);
});

test("stale revisions, absent bindings and an occupied writer lock cannot change configuration", async t => {
  const { stateDir, assets } = await fixture(t);
  const path = join(stateDir, "personal-assets-funds.json"), before = await readFile(path);
  await assert.rejects(disableAssetFund({ stateDir, entryId: "hsbc-total", revision: assets.revision - 1 }), { statusCode: 409 });
  await assert.rejects(disableAssetFund({ stateDir, entryId: "missing", revision: assets.revision }), { statusCode: 404 });
  await writeFile(path + ".lock", "occupied", { mode: 0o600 });
  await assert.rejects(disableAssetFund({ stateDir, entryId: "hsbc-total", revision: assets.revision }), { statusCode: 409 });
  assert.deepEqual(await readFile(path), before);
});

test("disabling a quote also pauses its dependent PnL estimate while retaining historical values", async t => {
  const { stateDir, assets, config } = await fixture(t);
  const position = { entryId: "voo", isin: "US9229083632", quantity: "2", confirmedOn: "2026-10-25" };
  const binding = { ...position, accountId: "za", enabled: true, fingerprint: "1".repeat(64) };
  const estimate = { accountId: "za", enabled: true, positions: [position], costBasisAmount: 600, confirmedOn: position.confirmedOn,
    fingerprint: "2".repeat(64), lastAppliedAt: "2026-10-29T23:00:01Z" };
  config.bindings.push(binding);
  config.stockPnlEstimates.push(estimate, { ...estimate, accountId: "other", positions: [{ ...position, entryId: "other-voo" }] });
  const path = join(stateDir, "personal-assets-funds.json");
  const ledger = await readFile(join(stateDir, "personal-assets.json"));
  for (const enabled of [true, false]) {
    binding.enabled = enabled;
    estimate.enabled = true;
    await writeFile(path, JSON.stringify(config));
    const result = await disableAssetFund({ stateDir, entryId: position.entryId, revision: assets.revision });
    binding.enabled = false;
    estimate.enabled = false;
    assert.deepEqual(result.stockPnlEstimates, config.stockPnlEstimates);
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), config);
    assert.deepEqual(await readFile(join(stateDir, "personal-assets.json")), ledger);
  }
});

test("a cycle pause after a holding change also disables dependent PnL estimates", async t => {
  const stateDir = await mkdtemp(join(tmpdir(), "assets-pause-estimate-"));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const portfolio = emptyPortfolio();
  portfolio.accounts[0].basis = "holdings";
  portfolio.entries = [{ id: "fund-one", accountId: portfolio.accounts[0].id, kind: "holding", name: "Synthetic fund", category: "货币基金", currency: "USD", amount: 30.25, asOf: "2026-10-23", source: "api" }];
  const saved = await savePersonalAssets({ stateDir, portfolio, revision: 0 });
  const current = await readPersonalAssets({ stateDir });
  const fingerprint = createHash("sha256").update(JSON.stringify({ entry: current.portfolio.entries[0], account: current.portfolio.accounts[0] })).digest("hex");
  const position = { entryId: "fund-one", isin: "HK0000857299", quantity: "2.5", confirmedOn: "2026-10-24" };
  const config = { schemaVersion: 1, bindings: [{ ...position, accountId: current.portfolio.accounts[0].id, enabled: true, fingerprint }],
    stockPnlEstimates: [
      { accountId: current.portfolio.accounts[0].id, enabled: true, positions: [position], costBasisAmount: 600, confirmedOn: position.confirmedOn, fingerprint: "2".repeat(64) }
    ] };
  const path = join(stateDir, "personal-assets-funds.json");
  await writeFile(path, JSON.stringify(config), { mode: 0o600 });
  current.portfolio.entries[0] = { ...current.portfolio.entries[0], amount: 31 };
  await savePersonalAssets({ stateDir, portfolio: current.portfolio, revision: saved.revision });
  let requests = 0;
  const result = await runAssetFundCycle({ stateDir, now: new Date("2026-12-21T23:00:00Z"), fetchImpl: async () => { requests++; throw new Error("must not fetch"); } });
  const stored = JSON.parse(await readFile(path, "utf8"));
  assert.equal(requests, 0);
  assert.equal(result.failed, 1);
  assert.equal(stored.bindings[0].enabled, false);
  assert.equal(stored.stockPnlEstimates[0].enabled, false);
});

test("the next due cycle makes no quote request for the formally disabled legacy binding", async t => {
  const { stateDir, assets } = await fixture(t);
  await disableAssetFund({ stateDir, entryId: "hsbc-total", revision: assets.revision });
  const before = await readFile(join(stateDir, "personal-assets.json"));
  let requests = 0;
  const result = await runAssetFundCycle({ stateDir, now: new Date("2026-12-21T23:00:00Z"), fetchImpl: async () => { requests++; throw new Error("must not fetch"); } });
  assert.deepEqual(result, { attempted: 0, applied: 0, failed: 0 });
  assert.equal(requests, 0);
  assert.deepEqual(await readFile(join(stateDir, "personal-assets.json")), before);
});
