// Offline study only: frozen public observations in, local research artifacts out.
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { pyRound } from "../../src/btc-radar-model.mjs";
import { spearman } from "./v3.mjs";

const DAY = 86400000, VERSION = "pressure-v2-no-touch-probability";
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
const date = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
export const MODELS = Object.freeze({ mean: [], ma20: ["ma20"], ma50: ["ma50"], mom7: ["mom7"], score: ["score"],
  technical: ["ma20", "ma50", "mom7"], augmented: ["ma20", "ma50", "mom7", "score"],
  technicalMatched: ["ma20", "ma50", "mom7", "techFactor"], augmentedMatched: ["ma20", "ma50", "mom7", "techFactor", "score"],
  // Post-primary diagnostic: duplicate columns add no information, but alter ridge regularization.
  duplicateMomentum: ["ma20", "ma50", "mom7", "mom7"], duplicateTechFactor: ["ma20", "ma50", "mom7", "techFactor", "techFactor"] });

export function buildRows(snapshot) {
  const close = new Map(), seen = new Set(), rows = [], excluded = [];
  for (const r of snapshot.daily.closes) {
    if (close.has(r.date)) throw Error("Duplicate close date");
    if (!(r.close > 0) || !Number.isFinite(r.close)) throw Error("Invalid close");
    close.set(r.date, r.close);
  }
  for (const r of [...snapshot.daily.snapshots].sort((a, b) => a.ts.localeCompare(b.ts))) {
    if (seen.has(r.date)) throw Error("Duplicate snapshot date");
    seen.add(r.date);
    const ts = Date.parse(r.ts), prior = Array.from({ length: 50 }, (_, i) => close.get(date(r.date, -1 - i)));
    let score = r.score;
    if (r.modelVersion === "legacy") {
      const weights = { fed: 20, ust: 20, gold: 10, tech: 15, deriv: 10 };
      score = Object.keys(weights).every(k => Number.isFinite(r.f?.[k])) ? pyRound(Object.entries(weights).reduce((s, [k, w]) => s + w * r.f[k], 0) / 75, 1) : null;
    } else if (r.modelVersion !== VERSION) score = null;
    if (!Number.isFinite(ts) || ts > Date.parse(snapshot.readAt) || ts < Date.parse(r.date + "T00:05:00Z") || !Number.isFinite(score) || !(r.price > 0) || !prior.every(v => v > 0) || !Number.isFinite(r.f?.tech)) {
      excluded.push({ date: r.date, reason: "Missing or unavailable feature/evidence" }); continue;
    }
    const features = { ma20: (r.price / mean(prior.slice(0, 20)) - 1) * 100, ma50: (r.price / mean(prior) - 1) * 100,
      mom7: (prior[0] / prior[7] - 1) * 100, score, techFactor: r.f.tech };
    const labels = Object.fromEntries([1, 7, 30].map(h => {
      const end = date(r.date, h - 1), availableAt = Date.parse(date(end, 1) + "T00:05:00Z");
      return [h, close.has(end) ? { value: (close.get(end) / r.price - 1) * 100, availableAt, end } : null];
    }));
    rows.push({ date: r.date, ts: r.ts, modelVersion: r.modelVersion, featureEnd: date(r.date, -1), features, labels, stale: Boolean(r.staleSources?.length) });
  }
  return { rows, excluded };
}

export function ridgePredict(x, y, target) {
  const p = target.length, intercept = mean(y);
  if (!p) return intercept;
  const centers = target.map((_, j) => mean(x.map(r => r[j]))), scales = centers.map((m, j) => Math.sqrt(mean(x.map(r => (r[j] - m) ** 2))) || 1);
  const z = x.map(r => r.map((v, j) => (v - centers[j]) / scales[j]));
  const a = Array.from({ length: p }, (_, j) => Array.from({ length: p }, (_, k) => z.reduce((s, r) => s + r[j] * r[k], 0) + (j === k ? 10 : 0)));
  const b = Array.from({ length: p }, (_, j) => z.reduce((s, r, i) => s + r[j] * (y[i] - intercept), 0));
  for (let i = 0; i < p; i++) {
    const pivot = a[i][i];
    for (let j = i; j < p; j++) a[i][j] /= pivot;
    b[i] /= pivot;
    for (let k = 0; k < p; k++) if (k !== i) {
      const factor = a[k][i];
      for (let j = i; j < p; j++) a[k][j] -= factor * a[i][j];
      b[k] -= factor * b[i];
    }
  }
  return intercept + target.reduce((s, v, j) => s + (v - centers[j]) / scales[j] * b[j], 0);
}

export function walkForward(rows, horizon, absolute, readAt) {
  const result = [];
  for (const row of rows) {
    const label = row.labels[horizon];
    if (!label || label.availableAt > readAt) continue;
    const time = Date.parse(row.ts);
    const training = rows.filter(r => Date.parse(r.ts) < time && r.labels[horizon]?.availableAt <= time);
    if (training.length < 20) continue;
    const y = training.map(r => absolute ? Math.abs(r.labels[horizon].value) : r.labels[horizon].value);
    const predictions = Object.fromEntries(Object.entries(MODELS).map(([name, keys]) => [name,
      ridgePredict(training.map(r => keys.map(k => r.features[k])), y, keys.map(k => row.features[k]))]));
    result.push({ date: row.date, ts: row.ts, actual: absolute ? Math.abs(label.value) : label.value, predictions,
      trainingN: training.length, trainingDates: training.map(r => r.date), maxTrainingAvailableAt: Math.max(...training.map(r => r.labels[horizon].availableAt)) });
  }
  return result;
}

export function pairedInterval(losses, block) {
  if (Math.floor(losses.length / block) < 4) return null;
  let seed = 731, results = [];
  const random = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  for (let i = 0; i < 3000; i++) {
    const sample = [];
    while (sample.length < losses.length) {
      const start = Math.floor(random() * losses.length);
      for (let j = 0; j < block && sample.length < losses.length; j++) sample.push(losses[(start + j) % losses.length]);
    }
    results.push(100 * (1 - mean(sample.map(r => r.b)) / mean(sample.map(r => r.a))));
  }
  results.sort((a, b) => a - b);
  return [results[Math.floor(.025 * results.length)], results[Math.floor(.975 * results.length)]];
}

function summarize(predictions, horizon) {
  const metrics = Object.fromEntries(Object.keys(MODELS).map(name => [name, { n: predictions.length,
    mse: mean(predictions.map(r => (r.predictions[name] - r.actual) ** 2)), mae: mean(predictions.map(r => Math.abs(r.predictions[name] - r.actual))),
    hitRate: mean(predictions.map(r => Number(Math.sign(r.predictions[name]) === Math.sign(r.actual)))),
    rankCorrelation: spearman(predictions.map(r => [r.predictions[name], r.actual])) }]));
  const comparisons = [["technical", "augmented"], ["technicalMatched", "augmentedMatched"]].map(([base, added]) => {
    const improvement = predictions.length && metrics[base].mse > 0 ? 100 * (1 - metrics[added].mse / metrics[base].mse) : null;
    return { base, added, mseImprovementPct: improvement, pairedBlock95Pct: pairedInterval(predictions.map(r => ({ a: (r.predictions[base] - r.actual) ** 2, b: (r.predictions[added] - r.actual) ** 2 })), Math.max(7, horizon)) };
  });
  return { n: predictions.length, start: predictions[0]?.date ?? null, end: predictions.at(-1)?.date ?? null, effectiveBlocks: Math.floor(predictions.length / Math.max(7, horizon)), metrics, comparisons, predictions };
}

export function studyIncremental(snapshot) {
  const { rows, excluded } = buildRows(snapshot), readAt = Date.parse(snapshot.readAt), result = {};
  const cohorts = { all: rows, native: rows.filter(r => r.modelVersion === VERSION), clean: rows.filter(r => !r.stale && r.ts.slice(11, 13) === "08") };
  for (const [name, series] of Object.entries(cohorts)) {
    result[name] = { n: series.length, start: series[0]?.date, end: series.at(-1)?.date, horizons: {} };
    for (const h of [1, 7, 30]) result[name].horizons[h] = { matured: series.filter(r => r.labels[h]?.availableAt <= readAt).length,
      returns: summarize(walkForward(series, h, false, readAt), h), absoluteReturns: summarize(walkForward(series, h, true, readAt), h) };
  }
  return { inputReadAt: snapshot.readAt, parameters: { lambda: 10, minimumTraining: 20, horizons: [1, 7, 30], labelLagMinutes: 5, models: MODELS }, excluded, result, automaticTradingEligible: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const input = resolve(process.argv[2] || "state/research/btc-score-20261202/snapshot.json"), output = resolve(process.argv[3] || "state/research/btc-score-20261202/incremental.json");
  const raw = await readFile(input), report = studyIncremental(JSON.parse(raw));
  report.inputSha256 = createHash("sha256").update(raw).digest("hex");
  report.codeSha256 = createHash("sha256").update(await readFile(new URL(import.meta.url))).digest("hex");
  await writeFile(output, JSON.stringify(report, null, 2), { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify({ output, excluded: report.excluded, cohorts: Object.fromEntries(Object.entries(report.result).map(([name, c]) => [name,
    Object.fromEntries(Object.entries(c.horizons).map(([h, v]) => [h, { matured: v.matured, n: v.returns.n, comparisons: v.returns.comparisons, absolute: v.absoluteReturns.comparisons }]))])) }, null, 2));
}
