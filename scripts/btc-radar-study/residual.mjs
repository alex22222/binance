// Offline only. No live collector, account access, scoring changes or tuning.
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildRows, ridgePredict, pairedInterval } from "./incremental.mjs";
import { spearman } from "./v3.mjs";

const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const VERSION = "pressure-v2-no-touch-probability";
export const RESIDUAL_METHOD = Object.freeze({ version: "train-only-orthogonal-residual-v1", lambda: 10, minimumTraining: 20,
  rankTolerance: 1e-10, residualFloor: 1e-8, horizons: [1, 7, 30], labelLagMinutes: 5,
  controls: { technical: ["ma20", "ma50", "mom7"], matched: ["ma20", "ma50", "mom7", "techFactor"] } });

// Centering supplies an unpenalized intercept. Reorthogonalized QR also
// propagates the SAME training column transformations to the held-out point.
export function projectScore(x, scores, target) {
  if (x.length < 2 || x.length !== scores.length || !scores.every(Number.isFinite) ||
      !target.every(Number.isFinite) || x.some(r => r.length !== target.length || !r.every(Number.isFinite))) throw Error("Invalid projection data");
  const centers = target.map((_, j) => mean(x.map(r => r[j])));
  const scales = centers.map((m, j) => Math.sqrt(mean(x.map(r => (r[j] - m) ** 2))) || 1);
  const q = [], atTarget = [], selected = [];
  for (let j = 0; j < target.length; j++) {
    if (Math.max(...x.map(r => r[j])) === Math.min(...x.map(r => r[j]))) continue;
    const v = x.map(r => (r[j] - centers[j]) / scales[j]);
    const originalNorm = Math.sqrt(dot(v, v));
    let t = (target[j] - centers[j]) / scales[j];
    for (let pass = 0; pass < 2; pass++) for (let k = 0; k < q.length; k++) {
      const coefficient = dot(q[k], v);
      for (let i = 0; i < v.length; i++) v[i] -= coefficient * q[k][i];
      t -= coefficient * atTarget[k];
    }
    const norm = Math.sqrt(dot(v, v));
    if (norm <= RESIDUAL_METHOD.rankTolerance * Math.max(1, originalNorm)) continue;
    q.push(v.map(value => value / norm)); atTarget.push(t / norm); selected.push(j);
  }
  const center = mean(scores), centered = scores.map(v => v - center), coefficients = q.map(col => dot(col, centered));
  const residuals = centered.map((v, i) => v - q.reduce((s, col, k) => s + col[i] * coefficients[k], 0));
  const predicted = center + dot(atTarget, coefficients);
  return { rank: q.length, selected, centers, scales, coefficients, scoreCenter: center,
    residuals, predicted, targetProjection: predicted };
}

export function residualForecast(x, scores, y, target, score) {
  const projection = projectScore(x, scores, target);
  const residual = score - projection.predicted, scale = Math.sqrt(mean(projection.residuals.map(v => v ** 2)));
  const base = ridgePredict(x, y, target), average = mean(y);
  // Orthogonality leaves the original ridge block and its penalty unchanged.
  const correction = scale < RESIDUAL_METHOD.residualFloor ? 0 :
    dot(projection.residuals.map(v => v / scale), y.map(v => v - average)) / (y.length + RESIDUAL_METHOD.lambda) * residual / scale;
  const totalVariance = scores.reduce((s, v) => s + (v - projection.scoreCenter) ** 2, 0);
  return { base, augmented: base + correction, mean: average, residual, residualScale: scale, projectionRank: projection.rank,
    trainingExplainedPct: totalVariance > 0 ? 100 * (1 - dot(projection.residuals, projection.residuals) / totalVariance) : null,
    maxOrthogonality: Math.max(Math.abs(mean(projection.residuals)), ...projection.centers.map((m, j) =>
      Math.abs(mean(projection.residuals.map((v, i) => v * (x[i][j] - m) / projection.scales[j]))))) };
}

export function walkResidual(rows, horizon, absolute, readAt, keys) {
  const predictions = [];
  for (const row of rows) {
    const label = row.labels[horizon], time = Date.parse(row.ts);
    if (!label || label.availableAt > readAt) continue;
    const training = rows.filter(r => Date.parse(r.ts) < time && r.labels[horizon]?.availableAt <= time);
    if (training.length < RESIDUAL_METHOD.minimumTraining) continue;
    const x = training.map(r => keys.map(k => r.features[k])), y = training.map(r => absolute ? Math.abs(r.labels[horizon].value) : r.labels[horizon].value);
    const target = keys.map(k => row.features[k]);
    const result = residualForecast(x, training.map(r => r.features.score), y, target, row.features.score);
    const placebo = residualForecast(x, training.map(r => r.features.mom7), y, target, row.features.mom7);
    predictions.push({ date: row.date, ts: row.ts, actual: absolute ? Math.abs(label.value) : label.value, ...result, placebo: placebo.augmented,
      trainingN: training.length, trainingDates: training.map(r => r.date), maxTrainingAvailableAt: Math.max(...training.map(r => r.labels[horizon].availableAt)) });
  }
  return predictions;
}

function summarize(rows, horizon) {
  const metrics = Object.fromEntries(["mean", "base", "augmented", "placebo"].map(k => [k, {
    mse: mean(rows.map(r => (r[k] - r.actual) ** 2)), mae: mean(rows.map(r => Math.abs(r[k] - r.actual))),
    hitRate: mean(rows.map(r => Number(Math.sign(r[k]) === Math.sign(r.actual)))), rankCorrelation: spearman(rows.map(r => [r[k], r.actual])) }]));
  const change = (a, b) => rows.length && metrics[a].mse > 0 ? 100 * (metrics[b].mse / metrics[a].mse - 1) : null;
  return { n: rows.length, start: rows[0]?.date ?? null, end: rows.at(-1)?.date ?? null, metrics,
    mseChangePct: change("base", "augmented"), versusMeanChangePct: change("mean", "augmented"),
    effectiveBlocks: Math.floor(rows.length / Math.max(7, horizon)),
    improvementBlock95Pct: pairedInterval(rows.map(r => ({ a: (r.base - r.actual) ** 2, b: (r.augmented - r.actual) ** 2 })), Math.max(7, horizon)),
    meanExplainedPct: mean(rows.map(r => r.trainingExplainedPct).filter(Number.isFinite)),
    maxOrthogonality: rows.length ? Math.max(...rows.map(r => r.maxOrthogonality)) : null, predictions: rows };
}

export function studyResidual(snapshot) {
  const { rows, excluded } = buildRows(snapshot), result = {}, readAt = Date.parse(snapshot.readAt);
  const cohorts = { all: rows, native: rows.filter(r => r.modelVersion === VERSION), clean: rows.filter(r => !r.stale && r.ts.slice(11, 13) === "08") };
  for (const [name, series] of Object.entries(cohorts)) {
    result[name] = { n: series.length, controls: {} };
    for (const [control, keys] of Object.entries(RESIDUAL_METHOD.controls)) {
      result[name].controls[control] = {};
      for (const h of RESIDUAL_METHOD.horizons) result[name].controls[control][h] = {
        matured: series.filter(r => r.labels[h]?.availableAt <= readAt).length,
        returns: summarize(walkResidual(series, h, false, readAt, keys), h),
        absoluteReturns: summarize(walkResidual(series, h, true, readAt, keys), h) };
    }
  }
  return { method: RESIDUAL_METHOD, inputReadAt: snapshot.readAt, classification: "retrospective-pseudo-out-of-sample", excluded, result, automaticTradingEligible: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw Error("Usage: residual.mjs frozen-snapshot.json NEW-output.json");
  const raw = await readFile(input), result = studyResidual(JSON.parse(raw));
  const sha = v => createHash("sha256").update(v).digest("hex");
  result.inputSha256 = sha(raw);
  result.codeHashes = Object.fromEntries(await Promise.all(["residual.mjs", "incremental.mjs", "v3.mjs", "../../src/btc-radar-model.mjs", "../../src/btc-radar-percentiles.mjs"].map(async p => [p, sha(await readFile(new URL(p, import.meta.url)))])));
  await writeFile(output, JSON.stringify(result, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify({ output, inputSha256: result.inputSha256, classification: result.classification }));
}
