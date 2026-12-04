// Operator-run research archive. Remote side reads files/systemd only; public
// supplementary market requests are GET. Never invoke the production collector.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { evaluateLegacyBtcRadar } from "../../src/btc-radar-model.mjs";

const sha = value => createHash("sha256").update(value).digest("hex");
const json = value => JSON.stringify(value, null, 2) + "\n";
const validTime = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

// Self-contained so the identical redactor runs before any data leaves VPS.
export function publicExport(inputs, latest) {
  const sources = {
    btcMarket: "https://www.okx.com/api/v5/market/candles?instId=BTC-USDT&bar=1D&limit=60",
    gold: "https://www.okx.com/api/v5/market/candles?instId=XAUT-USDT&bar=1D&limit=15",
    funding: "https://www.okx.com/api/v5/public/funding-rate-history?instId=BTC-USDT-SWAP",
    openInterest: "https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-history",
    treasury: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv",
    fed: "https://gamma-api.polymarket.com/events", sentiment: "OKX authenticated market-sentiment cache (no account data; no API call)"
  };
  const denyPrivate = value => {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (/api.?key|secret|password|passphrase|credential|wallet|account|positions|authorization|cookie/i.test(key)) throw Error("Unexpected private field in public input");
      denyPrivate(child);
    }
  };
  const selected = {};
  for (const [key, source] of Object.entries(sources)) if (inputs[key]) {
    denyPrivate(inputs[key].value);
    const raw = inputs[key].value, pick = (object, keys) => Object.fromEntries(keys.map(k => [k, object?.[k]]));
    const value = key === "btcMarket" ? pick(raw, ["price", "btc_closes"]) : key === "fed" ?
      pick(raw, ["next_meeting", "p_hike_next", "p_cut_next", "p_hike_2026_any", "p_cut_2026_any"]) : key === "sentiment" ?
        (raw === null ? null : pick(raw, ["bull", "bear"])) : key === "treasury" ? raw.map(r => pick(r, ["date", "y10", "y2"])) : raw;
    if (key === "fed" && (typeof value.next_meeting !== "string" || !["p_hike_next", "p_cut_next", "p_hike_2026_any", "p_cut_2026_any"].every(k => Number.isFinite(value[k]) && value[k] >= 0 && value[k] <= 1)) ||
        key === "sentiment" && value !== null && ![value.bull, value.bear].every(v => Number.isFinite(v) && v >= 0 && v <= 1) ||
        key === "treasury" && !value.every(r => typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && Number.isFinite(r.y10) && Number.isFinite(r.y2))) throw Error("Invalid public scalar");
    if (["gold", "funding"].includes(key) && (!Array.isArray(value) || !value.every(Number.isFinite)) ||
        key === "openInterest" && !Number.isFinite(value) || key === "btcMarket" &&
        (!Number.isFinite(value.price) || !Array.isArray(value.btc_closes) || !value.btc_closes.every(Number.isFinite))) throw Error("Invalid public input shape");
    selected[key] = { value, fetchedAt: inputs[key].fetchedAt ?? null,
      observedAt: null, availableAt: null, source, sourceIdentity: "endpoint-family-from-reviewed-collector-not-per-response-url",
      expired: inputs[key].expired === true, representation: "parsed-production-consumed-value-not-wire-response" };
  }
  if (Object.hasOwn(latest, "score") && !Number.isFinite(latest.score) || Object.hasOwn(latest, "price") && !Number.isFinite(latest.price) ||
      (latest.factors || []).some(f => typeof f.key !== "string" || !["poly", "fed", "ust", "gold", "tech", "deriv"].includes(f.key) ||
        !Number.isFinite(f.weight) || (f.score !== null && !Number.isFinite(f.score)))) throw Error("Invalid public score scalar");
  return { inputs: selected, latest: { ts: latest.ts, modelVersion: latest.modelVersion, price: latest.price, score: latest.score,
    factors: (latest.factors || []).map(f => ({ key: f.key, score: f.score, weight: f.weight })),
    staleSources: (latest.data_status?.staleSources || []).filter(s => Object.hasOwn(sources, s.key)).map(s => ({ key: s.key, status: "STALE" })) } };
}

export function auditCapture(capture) {
  const problems = [], inputs = capture.inputs || {}, latest = capture.latest || {};
  if (!validTime(capture.capturedAt) || !validTime(latest.ts) || Date.parse(capture.capturedAt) < Date.parse(latest.ts)) problems.push("INVALID_CAPTURE_TIME");
  if (latest.modelVersion !== "pressure-v2-no-touch-probability") problems.push("UNSUPPORTED_MODEL");
  if (capture.codeHashes?.model !== "a981ee06f225fbdb57801cbb3eaad30798fca5a5abfa0739abcd857df5bce304") problems.push("UNREVIEWED_MODEL_HASH");
  const needed = ["btcMarket", "gold", "funding", "openInterest", "fed", "treasury"];
  for (const key of needed) if (!inputs[key]?.value && inputs[key]?.value !== 0) problems.push(`MISSING:${key}`);
  for (const [key, s] of Object.entries(inputs)) {
    // Production renders score time to seconds, but fetchedAt retains ms.
    if (!validTime(s.fetchedAt) || !validTime(latest.ts) || Date.parse(s.fetchedAt) >= Date.parse(latest.ts) + 1000 ||
        Date.parse(s.fetchedAt) > Date.parse(capture.capturedAt)) problems.push(`SOURCE_TIME:${key}`);
    if (s.expired) problems.push(`EXPIRED:${key}`);
  }
  let replay = null;
  if (!problems.length) {
    try {
      const value = key => inputs[key]?.value;
      const evaluated = evaluateLegacyBtcRadar({ ts: latest.ts, price: value("btcMarket").price, btc_closes: value("btcMarket").btc_closes,
        gold_closes: value("gold"), funding: value("funding"), oi_7d_change_pct: value("openInterest"), sentiment: value("sentiment") ?? null,
        fed: value("fed"), treasury: value("treasury") });
      replay = { score: evaluated.score, factors: evaluated.factors.filter(f => f.weight > 0).map(({ key, weight, score }) => ({ key, weight, score })) };
      if (latest.price !== value("btcMarket").price || latest.score !== replay.score || replay.factors.some(f => {
        const saved = latest.factors.find(r => r.key === f.key); return !saved || saved.score !== f.score || saved.weight !== f.weight;
      })) problems.push("REPLAY_MISMATCH");
    } catch { problems.push("INVALID_SCORING_INPUT"); }
  }
  return { replay, problems, replayPassed: problems.length === 0, firstObservedAt: capture.capturedAt,
    unavailablePublicationTimes: Object.keys(inputs).filter(k => !inputs[k].availableAt),
    truePointInTimeArchive: false, status: problems.length ? "BLOCKED" : "REPLAYABLE_WITH_PROVENANCE_GAPS" };
}

export async function sealArchive(directory, payloads) {
  await mkdir(directory, { mode: 0o700 }); // Exclusive directory: a failed partial seal cannot look complete.
  const files = {};
  for (const [name, value] of Object.entries(payloads)) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw Error("Invalid archive filename");
    const raw = json(value), filename = `${name}.json`;
    await writeFile(join(directory, filename), raw, { flag: "wx", mode: 0o600 });
    files[filename] = sha(raw);
  }
  const manifest = { schemaVersion: 1, sealedAt: new Date().toISOString(), files };
  await writeFile(join(directory, "manifest.json"), json(manifest), { flag: "wx", mode: 0o600 });
  return manifest;
}

export async function verifyArchive(directory) {
  const manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
  if (manifest.schemaVersion !== 1 || !Object.keys(manifest.files || {}).length) throw Error("Invalid manifest");
  for (const [filename, hash] of Object.entries(manifest.files)) {
    if (!/^[a-zA-Z0-9_-]+\.json$/.test(filename) || !validHash(hash)) throw Error("Invalid manifest entry");
    if (sha(await readFile(join(directory, filename))) !== hash) throw Error(`Hash mismatch: ${filename}`);
  }
  const capture = manifest.files["capture.json"] ? JSON.parse(await readFile(join(directory, "capture.json"), "utf8")) : null;
  const replay = capture?.latest ? auditCapture(capture) : null;
  return { ok: replay ? replay.replayPassed : true, integrity: true, replay, files: Object.keys(manifest.files).length };
}

// These records are local research only; not orders, alerts or automatic jobs.
export async function appendPrediction(directory, record, now = new Date().toISOString()) {
  if (!validTime(now) || !validTime(record.issuedAt) || Math.abs(Date.parse(now) - Date.parse(record.issuedAt)) > 1000) throw Error("Invalid issued time; cannot backdate");
  if (!validTime(record.originAt) || !validTime(record.endAt) || Date.parse(record.originAt) > Date.parse(now) || Date.parse(record.endAt) <= Date.parse(record.originAt) ||
      !(record.entryPrice > 0) || !Number.isFinite(record.entryPrice) || !Number.isFinite(record.prediction) || !validHash(record.archiveSha256) || !validHash(record.methodSha256)) throw Error("Invalid prediction");
  if (!["forward", "retrospective"].includes(record.kind)) throw Error("Invalid prediction kind");
  if (record.kind === "forward" && (Date.parse(now) - Date.parse(record.originAt) > 60_000 || Date.parse(record.endAt) <= Date.parse(now))) throw Error("Delayed or matured observation cannot be forward");
  if (!record.archiveDirectory || !(await verifyArchive(record.archiveDirectory)).ok) throw Error("Invalid archive evidence");
  const manifestRaw = await readFile(join(record.archiveDirectory, "manifest.json")), manifest = JSON.parse(manifestRaw);
  if (sha(manifestRaw) !== record.archiveSha256 || manifest.files["method.json"] !== record.methodSha256) throw Error("Evidence hash mismatch");
  const captured = JSON.parse(await readFile(join(record.archiveDirectory, "capture.json"), "utf8"));
  if (captured.latest.ts !== record.originAt || captured.latest.price !== record.entryPrice || Date.parse(captured.capturedAt) > Date.parse(now)) throw Error("Prediction origin does not match archive");
  if (![1, 7, 30].includes(record.horizonDays) || !Number.isInteger(record.trainingN) || record.trainingN < 20 || !validTime(record.maxTrainingAvailableAt) || Date.parse(record.maxTrainingAvailableAt) > Date.parse(record.originAt)) throw Error("Invalid training provenance");
  const originDay = new Date(Date.parse(record.originAt) + 8 * 3600000).toISOString().slice(0, 10);
  if (Date.parse(record.endAt) !== Date.parse(originDay + "T00:00Z") + record.horizonDays * 86400000) throw Error("Invalid label end");
  if (record.kind === "forward" && auditCapture(captured).unavailablePublicationTimes.length) throw Error("Forward provenance incomplete");
  const id = sha(JSON.stringify(record));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(join(directory, `${id}.prediction.json`), json({ ...record, id }), { flag: "wx", mode: 0o600 });
  return id;
}

export async function appendOutcome(directory, id, candle, now = new Date().toISOString()) {
  if (!validHash(id)) throw Error("Invalid prediction ID");
  const record = JSON.parse(await readFile(join(directory, `${id}.prediction.json`), "utf8"));
  const { id: savedId, ...body } = record;
  if (id !== savedId || sha(JSON.stringify(body)) !== id) throw Error("Prediction hash mismatch");
  if (!validTime(now) || Date.parse(now) < Date.parse(record.endAt) + 300_000) throw Error("Outcome not mature");
  if (candle.confirmed !== true || !(candle.close > 0) || !Number.isFinite(candle.close) || !validHash(candle.sha256)) throw Error("Need confirmed close and source hash");
  if (candle.endAt !== record.endAt) throw Error("Candle end mismatch");
  if (!validTime(candle.retrievedAt) || Date.parse(candle.retrievedAt) > Date.parse(now) || Date.parse(candle.retrievedAt) < Date.parse(candle.endAt)) throw Error("Invalid candle retrieval time");
  if (!candle.archiveDirectory || !(await verifyArchive(candle.archiveDirectory)).integrity) throw Error("Invalid outcome archive");
  const supplementary = JSON.parse(await readFile(join(candle.archiveDirectory, "supplementary.json"), "utf8"));
  const source = supplementary["1Dutc"];
  if (!source?.raw || sha(source.raw) !== candle.sha256 || source.retrievedAt !== candle.retrievedAt) throw Error("Candle hash mismatch");
  const row = JSON.parse(source.raw).data?.find(r => Number(r[0]) + 86400000 === Date.parse(record.endAt));
  if (!row || row[8] !== "1" || Number(row[4]) !== candle.close) throw Error("Candle value mismatch");
  await writeFile(join(directory, `${id}.outcome.json`), json({ predictionId: id, recordedAt: now, candle,
    returnPct: (candle.close / record.entryPrice - 1) * 100, kind: record.kind }), { flag: "wx", mode: 0o600 });
}

export const REMOTE_READ = `
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const root='/opt/binance-agentic-stock-bot', radar=root+'/state/btc-radar', hash=v=>createHash('sha256').update(v).digest('hex');
const names=['inputs','latest','daily','history'];
const raw=Object.fromEntries(names.map(n=>[n,fs.readFileSync(radar+'/'+n+'.json','utf8')]));
const exported=(${publicExport.toString()})(JSON.parse(raw.inputs),JSON.parse(raw.latest));
const codeRoot=fs.realpathSync('/opt/binance-agentic-btc-radar/current');
const codeHashes=Object.fromEntries(['model','sources'].map(n=>[n,hash(fs.readFileSync(codeRoot+'/src/btc-radar-'+n+'.mjs'))]));
const protectionFiles=[root+'/config.json','/etc/binance-agentic-stock-bot.env',root+'/state/approval-control.json',root+'/state/strategy-control.json',...fs.readdirSync(root+'/src').filter(f=>f.endsWith('.mjs')).sort().map(f=>root+'/src/'+f)];
const fingerprint=hash(JSON.stringify(protectionFiles.map(p=>[p,hash(fs.readFileSync(p))])));
for(const n of names)if(raw[n]!==fs.readFileSync(radar+'/'+n+'.json','utf8'))throw Error('Concurrent producer update; retry capture');
const processes=execFileSync('systemctl',['show','binance-agentic-stock-bot','binance-agentic-dashboard','-p','MainPID','-p','ActiveEnterTimestamp','-p','ActiveState'],{encoding:'utf8'});
const daily=JSON.parse(raw.daily);
const safeDaily={schemaVersion:daily.schemaVersion,snapshots:daily.snapshots.map(r=>({date:r.date,ts:r.ts,modelVersion:r.modelVersion,score:r.score,price:r.price,
f:Object.fromEntries(['fed','ust','gold','tech','deriv','poly'].filter(k=>r.f&&Object.hasOwn(r.f,k)).map(k=>[k,r.f[k]])),staleSources:r.staleSources?.map(s=>typeof s==='string'?s:s.key)})),closes:daily.closes.map(r=>({date:r.date,close:r.close}))};
const safeHistory=JSON.parse(raw.history).map(r=>({ts:r.ts,price:r.price,score:r.score,modelVersion:r.modelVersion,
f:Object.fromEntries(['fed','ust','gold','tech','deriv','poly'].filter(k=>r.f&&Object.hasOwn(r.f,k)).map(k=>[k,r.f[k]]))}));
const capturedAt=new Date().toISOString();
const supplementary=await (${fetchCandles.toString()})();
console.log(JSON.stringify({capture:{...exported,capturedAt,release:codeRoot,codeHashes,
sourceHashes:Object.fromEntries(names.map(n=>[n,hash(raw[n])])),
daily:safeDaily,history:safeHistory,protection:{fingerprint,processes}},supplementary}));
`;

export async function fetchCandles(fetchImpl = fetch) {
  const supplementary = {};
  for (const bar of ["1D", "1Dutc"]) {
    const url = `https://www.okx.com/api/v5/market/candles?instId=BTC-USDT&bar=${bar}&limit=300`;
    let error;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetchImpl(url, { method: "GET", headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
        const raw = await response.text(), payload = JSON.parse(raw);
        if (!response.ok || payload.code !== "0" || !Array.isArray(payload.data) || !payload.data.length) throw Error("Invalid public candle response");
        supplementary[bar] = { url, retrievedAt: new Date().toISOString(), raw, sha256: createHash("sha256").update(raw).digest("hex"),
          representation: "new-retrieval-not-original-scoring-response", confirmedOnly: payload.data.filter(r => r[8] === "1") }; break;
      } catch (e) { error = e.message; }
    }
    if (!supplementary[bar]) supplementary[bar] = { url, error, status: "UNAVAILABLE" };
  }
  return supplementary;
}

async function capture(directory) {
  const executedRemoteSha256 = sha(REMOTE_READ);
  const launchFileSha256 = sha(await readFile(new URL(import.meta.url)));
  const { stdout } = await promisify(execFile)("ssh", ["-i", join(homedir(), ".ssh/polymtrade_vultr_ed25519"), "-o", "IdentityAgent=none", "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "ControlPath=none", "root@173.199.122.23", "node --input-type=module -e " + "'" + REMOTE_READ.replaceAll("'", "'\\''") + "'"], { timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
  const { capture: captured, supplementary } = JSON.parse(stdout);
  const audit = auditCapture(captured);
  const manifest = await sealArchive(directory, { capture: captured, supplementary, audit,
    method: { launchFileSha256, executedRemoteSha256, sealingFileSha256: sha(await readFile(new URL(import.meta.url))), version: 1, automaticTradingEligible: false } });
  console.log(json({ directory, manifestSha256: sha(json(manifest)), audit, verification: await verifyArchive(directory) }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, directory] = process.argv.slice(2);
  if (!directory || !["capture", "verify"].includes(command)) throw Error("Usage: archive.mjs capture|verify NEW-local-directory");
  if (command === "capture") await capture(resolve(directory));
  else console.log(json(await verifyArchive(resolve(directory))));
}
