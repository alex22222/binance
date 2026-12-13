import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { sealArchive, verifyArchive, appendPrediction, appendOutcome, publicExport, auditCapture, fetchCandles } from "../scripts/btc-radar-study/archive.mjs";

const sha = v => createHash("sha256").update(v).digest("hex");
function capturedFixture(now) {
  const inputs = Object.fromEntries(Object.entries({ btcMarket: { price: 100, btc_closes: Array(60).fill(100) }, gold: [100, 100], funding: [.0001], openInterest: 0,
    treasury: [{ date: "2025-12-31", y10: 4.5, y2: 4 }, { date: "2025-12-30", y10: 4.5, y2: 4 }], fed: { next_meeting: "Jan", p_hike_next: 0, p_cut_next: 0, p_hike_2026_any: 0, p_cut_2026_any: 0 } })
    .map(([key, value]) => [key, { value, fetchedAt: now }]));
  return { ...publicExport(inputs, { ts: now, modelVersion: "pressure-v2-no-touch-probability", price: 100, score: 50,
    factors: Object.entries({ fed: 20, ust: 20, gold: 10, tech: 15, deriv: 10 }).map(([key, weight]) => ({ key, weight, score: 50 })) }),
    capturedAt: now, codeHashes: { model: "a981ee06f225fbdb57801cbb3eaad30798fca5a5abfa0739abcd857df5bce304" } };
}

test("public export excludes account fields, rejects unknown sources and preserves unknown availability", () => {
  const value = publicExport({ btcMarket: { value: { price: 100, btc_closes: [100] }, fetchedAt: "2026-01-01T00:00Z" },
    dcaPositions: { value: { secret: "NEVER_COPY" } } }, { ts: "2026-01-01T00:00Z", price: 100, score: 50, factors: [], positions: [{ secret: "NEVER_COPY" }] });
  assert.ok(!JSON.stringify(value).includes("NEVER_COPY"));
  assert.equal(value.inputs.btcMarket.availableAt, null);
  const extra = publicExport({ btcMarket: { value: { price: 100, btc_closes: [100], unknownField: "NEVER_COPY" } } }, {});
  assert.ok(!JSON.stringify(extra).includes("NEVER_COPY"));
  assert.throws(() => publicExport({ btcMarket: { value: { price: 100, apiKey: "BAD" } } }, {}), /private/i);
  assert.throws(() => publicExport({ fed: { value: { next_meeting: "Jan", p_hike_next: { opaque: "NEVER_COPY" } } } }, {}), /scalar/i);
  assert.throws(() => publicExport({}, { factors: [{ key: "fed", weight: 20, score: { opaque: "NEVER_COPY" } }] }), /scalar/i);
});
test("archive seal is exclusive and payload tampering fails hash verification", async () => {
  const root = await mkdtemp(join(tmpdir(), "btc-archive-test-")), dir = join(root, "capture");
  try {
    await sealArchive(dir, { capture: { a: 1 }, test: [2] });
    assert.equal((await verifyArchive(dir)).ok, true);
    await assert.rejects(sealArchive(dir, { capture: {} }), /EEXIST/);
    await writeFile(join(dir, "capture.json"), "{}");
    await assert.rejects(verifyArchive(dir), /Hash mismatch/);
  } finally { await rm(root, { recursive: true }); }
});
test("replay checks all five factors and permits only the documented same-second timestamp precision", () => {
  const capture = capturedFixture("2026-01-01T12:00:00Z");
  assert.equal(auditCapture(capture).replayPassed, true);
  capture.capturedAt = "2026-01-01T12:01:00Z";
  capture.inputs.fed.fetchedAt = "2026-01-01T12:00:00.773Z";
  assert.equal(auditCapture(capture).replayPassed, true);
  capture.inputs.fed.fetchedAt = "2026-01-01T12:00:01Z";
  assert.equal(auditCapture(capture).replayPassed, false);
  capture.inputs.fed.fetchedAt = "2026-01-01T12:00:00Z";
  capture.latest.factors[0].score = 99;
  assert.ok(auditCapture(capture).problems.includes("REPLAY_MISMATCH"));
});
test("supplementary capture uses GET, retains wire bytes, separates unfinished bars and retries at most twice", async () => {
  let calls = 0;
  const result = await fetchCandles(async (url, options) => {
    calls++; assert.equal(options.method, "GET"); assert.match(url, /^https:\/\/www.okx.com\/api\/v5\/market\/candles\?/);
    return { ok: true, text: async () => JSON.stringify({ code: "0", data: [["1", 0, 0, 0, "100", 0, 0, 0, "0"], ["0", 0, 0, 0, "99", 0, 0, 0, "1"]] }) };
  });
  assert.equal(calls, 2);
  assert.equal(result["1D"].confirmedOnly.length, 1);
  assert.equal(result["1Dutc"].sha256, sha(result["1Dutc"].raw));
  calls = 0;
  const failure = await fetchCandles(async () => { calls++; throw Error("offline"); });
  assert.equal(calls, 6);
  assert.equal(failure["1Dutc"].status, "UNAVAILABLE");
});
test("prediction and outcome records cannot overwrite, backdate, settle early or use unconfirmed candles", async () => {
  const dir = await mkdtemp(join(tmpdir(), "btc-ledger-test-"));
  const now = "2026-01-01T12:00:00Z", end = "2026-01-02T00:00:00Z";
  try {
    const evidence = join(dir, "evidence"), raw = JSON.stringify({ code: "0", data: [[String(Date.parse("2026-01-01T00:00Z")), 0, 0, 0, "99", 0, 0, 0, "1"]] });
    const retrievedAt = "2026-01-02T00:06:00Z";
    const manifest = await sealArchive(evidence, { capture: capturedFixture(now), method: { version: "fixture" }, supplementary: { "1Dutc": { raw, retrievedAt } } });
    const prediction = { kind: "retrospective", issuedAt: now, originAt: now, endAt: end, horizonDays: 1, entryPrice: 100, prediction: -1,
      trainingN: 20, maxTrainingAvailableAt: now, archiveDirectory: evidence, archiveSha256: sha(await readFile(join(evidence, "manifest.json"))), methodSha256: manifest.files["method.json"] };
    await assert.rejects(appendPrediction(dir, { ...prediction, kind: "forward", originAt: "2026-01-01T10:00:00Z" }, now), /forward/i);
    await assert.rejects(appendPrediction(dir, { ...prediction, issuedAt: "2025-12-01T00:00:00Z" }, now), /issued/i);
    await assert.rejects(appendPrediction(dir, { ...prediction, kind: "forward" }, now), /provenance/i);
    await assert.rejects(appendPrediction(dir, { ...prediction, archiveSha256: "a".repeat(64) }, now), /hash/i);
    await assert.rejects(appendPrediction(dir, { ...prediction, entryPrice: 101 }, now), /origin/i);
    const id = await appendPrediction(dir, prediction, now);
    await assert.rejects(appendPrediction(dir, prediction, now), /EEXIST/);
    const candle = { close: 99, endAt: end, confirmed: true, retrievedAt, sha256: sha(raw), archiveDirectory: evidence };
    await assert.rejects(appendOutcome(dir, id, candle, now), /mature/i);
    await assert.rejects(appendOutcome(dir, id, { ...candle, confirmed: false }, candle.retrievedAt), /confirmed/i);
    await assert.rejects(appendOutcome(dir, id, { ...candle, endAt: "2026-01-03T00:00:00Z" }, candle.retrievedAt), /end/i);
    await assert.rejects(appendOutcome(dir, id, { ...candle, close: 98 }, candle.retrievedAt), /value/i);
    await appendOutcome(dir, id, candle, candle.retrievedAt);
    await assert.rejects(appendOutcome(dir, id, candle, candle.retrievedAt), /EEXIST/);
    assert.equal(JSON.parse(await readFile(join(dir, `${id}.outcome.json`))).returnPct, -1.0000000000000009);
  } finally { await rm(dir, { recursive: true }); }
});
