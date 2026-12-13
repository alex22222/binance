import assert from "node:assert/strict";
import test from "node:test";
import { buildRows, ridgePredict, walkForward, pairedInterval } from "../scripts/btc-radar-study/incremental.mjs";

const day = i => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
function fixture() {
  return { readAt: day(140) + "T12:00:00Z", daily: {
    closes: Array.from({ length: 140 }, (_, i) => ({ date: day(i), close: 100 + i + Math.sin(i) })),
    snapshots: Array.from({ length: 70 }, (_, j) => ({ date: day(j + 60), ts: day(j + 60) + "T08:43:00+08:00", price: 160 + j, score: j % 40 + 40,
      modelVersion: "pressure-v2-no-touch-probability", f: { tech: j % 50 + 30 } })) } };
}
test("ridge leaves intercept unpenalized and handles a constant predictor", () => {
  assert.equal(ridgePredict([[1], [1], [1]], [2, 2, 2], [999]), 2);
  const a = ridgePredict([[0], [1], [2]], [0, 1, 2], [3]);
  const b = ridgePredict([[0], [10], [20]], [0, 1, 2], [30]);
  assert.ok(Math.abs(a - b) < 1e-12);
});
test("baselines use only prior completed days and reject duplicate evidence dates", () => {
  const f = fixture(), result = buildRows(f), first = result.rows[0];
  assert.equal(first.featureEnd, day(59));
  assert.equal(first.features.mom7, (f.daily.closes[59].close / f.daily.closes[52].close - 1) * 100);
  f.daily.snapshots.push(f.daily.snapshots[0]);
  assert.throws(() => buildRows(f), /Duplicate/);
});
test("walk-forward purges labels not yet closed and future perturbations cannot change past forecasts", () => {
  const f = fixture(), before = walkForward(buildRows(f).rows, 7, false, Date.parse(f.readAt));
  assert.ok(before.length > 0);
  assert.ok(before.every(r => r.maxTrainingAvailableAt <= Date.parse(r.ts) && r.trainingN >= 20));
  const cutoff = day(108) + "T12:00:00Z";
  const changed = structuredClone(f);
  for (const row of changed.daily.closes) if (Date.parse(row.date + "T00:00Z") > Date.parse(cutoff)) row.close *= 3;
  for (const row of changed.daily.snapshots) if (Date.parse(row.ts) > Date.parse(cutoff)) row.score = 0;
  const after = walkForward(buildRows(changed).rows, 7, false, Date.parse(f.readAt));
  const saved = new Map(before.map(r => [r.date, r.predictions]));
  for (const row of after.filter(r => Date.parse(r.ts) <= Date.parse(cutoff))) assert.deepEqual(row.predictions, saved.get(row.date));
});
test("overlap does not create a confidence interval out of less than four blocks", () => {
  assert.equal(pairedInterval(Array(18).fill({ a: 1, b: 2 }), 7), null);
});
test("a duplicate feature carries no new information yet can alter ridge predictions", () => {
  const one = ridgePredict([[0], [1], [2]], [0, 1, 2], [3]);
  const duplicate = ridgePredict([[0, 0], [1, 1], [2, 2]], [0, 1, 2], [3, 3]);
  assert.ok(Math.abs(one - duplicate) > 0.01);
});
