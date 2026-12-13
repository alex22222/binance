import assert from "node:assert/strict";
import test from "node:test";
import { projectScore, residualForecast, walkResidual } from "../scripts/btc-radar-study/residual.mjs";

const near = (a, b, tolerance = 1e-9) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);
test("OLS residuals are orthogonal and exact technical duplicates add no signal", () => {
  const x = Array.from({ length: 30 }, (_, i) => [i, Math.sin(i), i * 2, 1]);
  const s = x.map(r => 40 + 2 * r[0] - 3 * r[1]);
  const fit = projectScore(x, s, [35, .5, 70, 1]);
  assert.equal(fit.rank, 2);
  assert.equal(projectScore(Array.from({ length: 30 }, () => [.1]), s, [.1]).rank, 0);
  near(fit.targetProjection, 108.5);
  fit.residuals.forEach(v => near(v, 0));
  const y = x.map(r => r[0] + Math.cos(r[0]));
  const p = residualForecast(x, s, y, [35, .5, 70, 1], 40 + 70 - 1.5);
  near(p.base, p.augmented);
  const q = projectScore(x, s.map((v, i) => v + Math.cos(i)), [35, .5, 70, 1]);
  near(q.residuals.reduce((a, v) => a + v, 0), 0);
  for (let j = 0; j < 4; j++) near(q.residuals.reduce((a, v, i) => a + v * x[i][j], 0), 0, 1e-7);
});
test("pure residual information can improve a forecast without changing the baseline penalty", () => {
  const x = Array.from({ length: 40 }, (_, i) => [i - 20]);
  const s = x.map((r, i) => r[0] * 2 + Math.cos(i));
  const y = x.map((r, i) => Math.cos(i) * 4);
  const fit = residualForecast(x, s, y, [20], 40 + Math.cos(40));
  assert.ok(Math.abs(fit.augmented - 4 * Math.cos(40)) < Math.abs(fit.base - 4 * Math.cos(40)));
});
test("residual walk-forward purges immature labels and future changes cannot alter past forecasts", () => {
  const start = Date.parse("2026-01-01T00:43Z"), day = 86400000;
  const rows = Array.from({ length: 55 }, (_, i) => ({ date: new Date(start + i * day).toISOString().slice(0, 10), ts: new Date(start + i * day).toISOString(),
    features: { ma20: i, ma50: Math.sin(i), mom7: Math.cos(i), techFactor: i % 5, score: i % 7 },
    labels: { 7: { value: Math.sin(i / 3), availableAt: start + (i + 7) * day } } }));
  const before = walkResidual(rows, 7, false, start + 60 * day, ["ma20", "ma50", "mom7"]);
  assert.ok(before.length > 0);
  before.forEach(r => assert.ok(r.maxTrainingAvailableAt <= Date.parse(r.ts) && r.trainingN >= 20));
  const changed = structuredClone(rows);
  changed.slice(45).forEach(r => { r.features.score = 999; r.features.ma20 = -333; r.labels[7].value = 100; });
  const after = walkResidual(changed, 7, false, start + 60 * day, ["ma20", "ma50", "mom7"]);
  assert.deepEqual(after.filter(r => Date.parse(r.ts) < start + 45 * day), before.filter(r => Date.parse(r.ts) < start + 45 * day));
  assert.ok(before.every(r => Math.abs(r.placebo - r.base) < 1e-10));
});
