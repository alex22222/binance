// Finite research workflow. No trading imports; all wallet access stays in the frozen quote-only driver.
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const RFQ_SCHEDULE = Object.freeze(["2026-11-16", "2026-11-17", "2026-11-18"].flatMap(date => [
  { id: date + "-open", sessionDate: date, phase: "open", at: date + "T14:45:00.000Z" },
  { id: date + "-mid", sessionDate: date, phase: "mid", at: date + "T17:45:00.000Z" },
  { id: date + "-close", sessionDate: date, phase: "close", at: date + "T20:30:00.000Z" }
]));
const symbols = ["SPY", "QQQ", "IWM", "EFA", "EEM", "TLT", "GLD", "DBC"];
const amounts = ["50", "217.66", "250"];
const usdt = "0x55d398326f99059fF775485246999027B3197955";
const sha = v => createHash("sha256").update(v).digest("hex");
const releaseFiles = ["scripts/scheduled-turtle-rfq.mjs", "scripts/research-turtle-rfq-server.mjs", "scripts/research-turtle-rfq.mjs", "scripts/research-turtle-rfq-chain.mjs", "src/turtle-etf-universe.mjs"];
const canonical = value => {
  if (!/^\d+(\.\d+)?$/.test(String(value)) || !(Number(value) > 0)) throw new Error("Invalid quote amount");
  const [whole, fraction = ""] = String(value).split(".");
  return whole.replace(/^0+(?=\d)/, "") + (fraction.replace(/0+$/, "") ? "." + fraction.replace(/0+$/, "") : "");
};

// First wallet call may start up to 10 minutes after the slot. Quotes stay valid until 20 minutes.
export const RFQ_LAUNCH_WINDOW_MS = 600_000;
export const RFQ_QUOTE_WINDOW_MS = 1_200_000;
// After the last valid quote the child still scans the trace, reads fee history, checks the fingerprint, and prints JSON.
export const RFQ_POST_QUOTE_MS = 240_000;
export const RFQ_COLLECT_TIMEOUT_MS = RFQ_QUOTE_WINDOW_MS + RFQ_POST_QUOTE_MS;
// The parent persists that report and receipt, then verifies historical gas.
export const RFQ_SLOT_TIMEOUT_MS = RFQ_COLLECT_TIMEOUT_MS + 120_000;
// systemd must outlive the flock. The final report starts only after that service has exited.
export const RFQ_SERVICE_TIMEOUT_MS = RFQ_SLOT_TIMEOUT_MS + 60_000;
export const RFQ_FINAL_GAP_MS = 300_000;

export function rfqFinalAt(lastSlotAt = RFQ_SCHEDULE.at(-1).at) {
  return new Date(Date.parse(lastSlotAt) + RFQ_SERVICE_TIMEOUT_MS + RFQ_FINAL_GAP_MS).toISOString();
}

export function dueRfqSlot(nowMs, phase) {
  if (!["open", "mid", "close"].includes(phase) || !Number.isFinite(nowMs)) throw new Error("Invalid schedule phase/time");
  // A delayed launch can start at most ten minutes after its fixed slot, never before it.
  return RFQ_SCHEDULE.find(slot => slot.phase === phase && nowMs >= Date.parse(slot.at) && nowMs < Date.parse(slot.at) + RFQ_LAUNCH_WINDOW_MS) ?? null;
}

export function qualifyingRfqPairs(report, slot) {
  if (report.collectorProcess?.exitedSuccessfully !== true || report.walletStatus !== "CONNECTED" || report.context?.scope !== "EXACT_RUNNING_BOT_CONTEXT"
    || report.protection?.protectedFingerprintUnchanged !== true || report.protection?.servicePidsUnchanged !== true) return [];
  const launch = Date.parse(report.at), start = Date.parse(slot.at);
  if (!(launch >= start && launch < start + 600000)) return [];
  const seen = new Set(), valid = [];
  for (const pair of report.pairedQuotes ?? []) {
    try {
      const key = pair.symbol + ":" + canonical(pair.amount);
      if (!symbols.includes(pair.symbol) || !amounts.includes(canonical(pair.amount)) || seen.has(key)) continue;
      if (![pair.buySourceHash, pair.sellSourceHash].every(hash => typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash))) continue;
      const instrument = report.instruments?.find(row => row.symbol === pair.symbol);
      if (!instrument || instrument.contractAddress !== pair.contractAddress || instrument.statusSource?.payload?.data?.marketStatus !== "regular"
        || report.market?.payload?.data?.marketStatus !== "regular" || report.market?.payload?.data?.openState !== true || pair.regularSessionEligible !== true) continue;
      if (pair.buyRequest?.fromToken !== usdt || pair.buyRequest?.toToken !== pair.contractAddress || pair.sellRequest?.fromToken !== pair.contractAddress || pair.sellRequest?.toToken !== usdt
        || pair.buyRequest?.binanceChainId !== "56" || pair.sellRequest?.binanceChainId !== "56") continue;
      if (pair.buyResponse?.fromCoinSymbol !== "USDT" || pair.buyResponse?.toCoinSymbol !== instrument.tokenSymbol
        || pair.sellResponse?.fromCoinSymbol !== instrument.tokenSymbol || pair.sellResponse?.toCoinSymbol !== "USDT") continue;
      if (![pair.buyRequest.fromTokenQty, pair.buyResponse.fromCoinAmount].every(v => canonical(v) === canonical(pair.amount))) continue;
      if (![pair.sellRequest.fromTokenQty, pair.sellResponse.fromCoinAmount].every(v => canonical(v) === canonical(pair.buyResponse.toCoinAmount))) continue;
      if (canonical(pair.returnedUsdt) !== canonical(pair.sellResponse.toCoinAmount)) continue;
      const from = Date.parse(pair.startedAt), to = Date.parse(pair.endedAt);
      if (!(from >= start && to >= from && to - from <= 30000 && to < start + RFQ_QUOTE_WINDOW_MS)) continue;
      const loss = (1 - Number(pair.returnedUsdt) / Number(pair.amount)) * 100;
      if (!Number.isFinite(loss) || !Number.isFinite(pair.quotedRoundTripPct) || Math.abs(loss - pair.quotedRoundTripPct) > 1e-10) continue;
      seen.add(key); valid.push({ ...pair, scheduledSlot: slot.id });
    } catch { /* Invalid evidence remains in the raw report, never counts as a valid sample. */ }
  }
  return valid;
}

async function json(path) { return JSON.parse(await readFile(path, "utf8")); }
function parseSavedReport(raw) {
  try {
    const report = JSON.parse(raw);
    return report && typeof report === "object" ? report : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}
async function readReceipt(path) {
  try { return await json(path); }
  catch (error) {
    if (error.code === "ENOENT") return null;
    if (error instanceof SyntaxError) return { status: "INVALID_RECEIPT" };
    throw error;
  }
}

// Publish complete evidence once. Only the derived progress snapshot is replaceable.
export async function atomicRfqJson(path, value, { replace = false } = {}) {
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2), { flag: "wx", mode: 0o600 });
    if (replace) await rename(temporary, path);
    else await link(temporary, path);
  } finally { await unlink(temporary).catch(error => { if (error.code !== "ENOENT") throw error; }); }
}

export async function summarizeScheduledRfq(directory, nowMs = Date.now()) {
  const rows = [];
  for (const slot of RFQ_SCHEDULE) {
    const location = resolve(directory, "slots", slot.id);
    const receipt = await readReceipt(resolve(location, "receipt.json"));
    let raw;
    try { raw = await readFile(resolve(location, "quote-report.json"), "utf8"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const report = raw ? parseSavedReport(raw) : null;
    const valid = report && receipt?.quoteReportHash === sha(raw) ? qualifyingRfqPairs(report, slot) : [];
    rows.push({ ...slot, status: receipt?.status ?? (nowMs >= Date.parse(slot.at) + RFQ_LAUNCH_WINDOW_MS ? "MISSED_WINDOW" : "PENDING"), qualifyingPairs: valid.length,
      missing: symbols.flatMap(symbol => amounts.map(amount => ({ symbol, amount }))).filter(target => !valid.some(p => p.symbol === target.symbol && canonical(p.amount) === target.amount)), quoteReportHash: raw ? sha(raw) : null });
  }
  const count = rows.reduce((n, row) => n + row.qualifyingPairs, 0);
  const result = { generatedAt: new Date(nowMs).toISOString(), status: count === 216 ? "QUOTE_COVERAGE_COMPLETE_COST_REVIEW_REQUIRED" : "INCOMPLETE_WITHHOLD",
    requiredPairs: 216, qualifyingPairs: count, slots: rows, currentUserGasDebitVerified: false, automaticTradingEligible: false };
  await atomicRfqJson(resolve(directory, "progress.json"), result, { replace: true });
  return result;
}

// A killed collector can leave quote-report.json without receipt.json. Seal that file once.
// Never call the wallet again, and never treat a bare claim as coverage.
export async function sealSavedRfqReceipt(location, slot) {
  const receiptPath = resolve(location, "receipt.json");
  const existing = await readReceipt(receiptPath);
  if (existing) return { receipt: existing, created: false };
  let raw;
  try { raw = await readFile(resolve(location, "quote-report.json"), "utf8"); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  const report = parseSavedReport(raw);
  const pairs = report ? qualifyingRfqPairs(report, slot) : [];
  const receipt = { slot: slot.id, completedAt: new Date().toISOString(), status: pairs.length === 24 ? "COLLECTED_24" : "PARTIAL_OR_BLOCKED", qualifyingPairs: pairs.length, quoteReportHash: sha(raw), sealedFromSavedReport: true, automaticTradingEligible: false };
  try { await atomicRfqJson(receiptPath, receipt); }
  catch (error) { if (error.code !== "EEXIST") throw error; return { receipt: await readReceipt(receiptPath), created: false }; }
  return { receipt, created: true };
}

export async function runScheduledRfq({ directory, releaseDirectory, phase, nowMs = Date.now(), collect }) {
  const slot = dueRfqSlot(nowMs, phase);
  if (!slot) return { status: "OUTSIDE_WINDOW_NO_WALLET_CALL", phase };
  const manifest = await json(resolve(releaseDirectory, "release.json"));
  if (manifest.schemaVersion !== 1 || manifest.kind !== "FINITE_TURTLE_RFQ_READ_ONLY" || manifest.scheduleHash !== sha(JSON.stringify(RFQ_SCHEDULE))
    || JSON.stringify(Object.keys(manifest.sources ?? {}).sort()) !== JSON.stringify([...releaseFiles].sort())) throw new Error("Invalid frozen research manifest");
  for (const [file, expected] of Object.entries(manifest.sources)) {
    if (!/^(scripts|src)\/[a-z0-9-]+\.mjs$/.test(file) || sha(await readFile(resolve(releaseDirectory, file))) !== expected) throw new Error("Frozen research source changed");
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lockPath = resolve(directory, "runner.lock");
  let lock;
  try { lock = await open(lockPath, "wx", 0o600); }
  catch (error) { if (error.code === "EEXIST") return { status: "RESEARCH_RUN_ALREADY_LOCKED" }; throw error; }
  try {
    const location = resolve(directory, "slots", slot.id);
    await mkdir(location, { recursive: true, mode: 0o700 });
    let claimedNow = false;
    try { await writeFile(resolve(location, "claim.json"), JSON.stringify({ slot, claimedAt: new Date(nowMs).toISOString() }), { flag: "wx", mode: 0o600 }); claimedNow = true; }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    const sealed = await sealSavedRfqReceipt(location, slot);
    if (!claimedNow) {
      if (!sealed?.created) return { status: "SLOT_ALREADY_CLAIMED_NO_REPEAT", slot: slot.id };
      const progress = await summarizeScheduledRfq(directory);
      return { ...sealed.receipt, totalQualifyingPairs: progress.qualifyingPairs, needsFinalResearchReport: slot.id === RFQ_SCHEDULE.at(-1).id };
    }
    let receipt;
    try {
      const report = await collect(location, { slotAt: slot.at }), raw = await readFile(resolve(location, "quote-report.json"), "utf8");
      const saved = parseSavedReport(raw);
      const pairs = saved ? qualifyingRfqPairs(saved, slot) : [];
      receipt = { slot: slot.id, completedAt: new Date().toISOString(), status: pairs.length === 24 ? "COLLECTED_24" : "PARTIAL_OR_BLOCKED", qualifyingPairs: pairs.length, quoteReportHash: sha(raw), automaticTradingEligible: false };
    } catch (error) { receipt = { slot: slot.id, completedAt: new Date().toISOString(), status: "FAILED_WITHOUT_BACKFILL", error: error.message, automaticTradingEligible: false }; }
    await atomicRfqJson(resolve(location, "receipt.json"), receipt);
    const progress = await summarizeScheduledRfq(directory);
    return { ...receipt, totalQualifyingPairs: progress.qualifyingPairs, needsFinalResearchReport: slot.id === RFQ_SCHEDULE.at(-1).id };
  } finally { await lock.close(); await unlink(lockPath); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const releaseDirectory = resolve(import.meta.dirname, "..");
  const manifest = await json(resolve(releaseDirectory, "release.json"));
  if (process.argv[2] === "--status") {
    console.log(JSON.stringify(await summarizeScheduledRfq(manifest.stateDirectory)));
  } else {
    throw new Error("Use the server-native RFQ runner for scheduled collection");
  }
}
