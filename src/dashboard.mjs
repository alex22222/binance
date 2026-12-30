import { readFile } from "node:fs/promises";
import { approvalDecisionStatus, loadApprovalDecision } from "./approvals.mjs";
import { readEmergencyStop } from "./reliability.mjs";

function finiteNumber(value, fallback = 0) {
  if (value == null || value === "") return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function latestSignals(traceRecords) {
  const signals = {};
  for (const record of traceRecords) {
    if (!["candidate_rejected", "candidate_evaluated", "candidate_selected", "candidate_evaluation"].includes(record.event)) continue;
    const symbol = record.details?.symbol;
    if (!symbol) continue;
    signals[symbol] = {
      event: record.event,
      status: record.status,
      timestamp: record.timestamp,
      trend15mPct: finiteNumber(record.details.trend15mPct, null),
      upMinutes: finiteNumber(record.details.upMinutes, null),
      roundTripCostPct: finiteNumber(record.details.roundTripCostPct, null),
      allInCostPct: finiteNumber(record.details.allInCostPct, null),
      netEdgeProxyPct: finiteNumber(record.details.netEdgeProxyPct, null),
      costCoverageAllowed: record.details.costCoverageAllowed ?? null,
      costCoverageReason: record.details.costCoverageReason || null,
      atr15Pct: finiteNumber(record.details.atr15Pct, null),
      initialRiskPct: finiteNumber(record.details.initialRiskPct, null),
      finalTakeProfitPct: finiteNumber(record.details.finalTakeProfitPct, null),
      reason: record.details.reason || null
    };
  }
  return signals;
}

export function buildDashboardSnapshot({ config, state, traceRecords, decision, nowMs = Date.now() }) {
  const updatedAtMs = Date.parse(state.updatedAt || "");
  const staleAfterMs = Math.max(15_000, finiteNumber(config.pollSeconds, 60) * 3_000);
  const heartbeatAgeMs = Number.isFinite(updatedAtMs) ? nowMs - updatedAtMs : null;
  const lastStop = traceRecords.findLast((record) =>
    (record.event === "shutdown" && record.status === "succeeded") ||
    (record.event === "emergency_stop" && record.status === "cleared")
  );
  let status = "RUNNING";
  if (state.emergencyStop?.active) status = "HALTED";
  else if (lastStop && Date.parse(lastStop.timestamp) >= (updatedAtMs || 0)) status = "STOPPED";
  else if (state.walletSession?.status === "EXPIRED") status = "AUTH_REQUIRED";
  else if (heartbeatAgeMs == null) status = "WAITING";
  else if (heartbeatAgeMs < 0 || heartbeatAgeMs > staleAfterMs) status = "STALE";
  else if (state.lastError) status = "DEGRADED";

  const realizedPnlUsdt = finiteNumber(state.realizedPnlUsdt, null);
  const dailyLossLimitUsdt = finiteNumber(config.dailyLossLimitUsdt, null);
  const costBasisUsdt = finiteNumber(state.position?.costBasisUsdt, null);
  const lastQuoteProceedsUsdt = finiteNumber(state.position?.lastQuoteProceedsUsdt, null);
  const priced = lastQuoteProceedsUsdt != null && costBasisUsdt > 0;
  const position = state.position
    ? {
        ...state.position,
        quantity: finiteNumber(state.position.quantity, null),
        costBasisUsdt,
        initialRiskPct: finiteNumber(state.position.initialRiskPct, null),
        profitFloorPct: finiteNumber(state.position.profitFloorPct, null),
        entryAtr15Pct: finiteNumber(state.position.entryAtr15Pct, null),
        currentAtr15Pct: finiteNumber(state.position.currentAtr15Pct, null),
        peakReturnPct: finiteNumber(state.position.peakReturnPct, null),
        trailingStopPct: finiteNumber(state.position.trailingStopPct, null),
        lastQuoteProceedsUsdt,
        unrealizedPnlUsdt: priced ? lastQuoteProceedsUsdt - costBasisUsdt : null,
        returnPct: priced ? (lastQuoteProceedsUsdt / costBasisUsdt - 1) * 100 : null
      }
    : null;
  let approvalRequest = null;
  const request = state.approvalRequest;
  if (request) {
    const outcome = approvalDecisionStatus(request, decision, nowMs).status;
    const canDecide = request.status === "PENDING_CONFIRMATION" && outcome === "WAITING";
    const matchesPosition = request.side === "BUY" ? !position :
      request.side === "SELL" && position?.shadow === false && position.symbol === request.symbol &&
      position.address?.toLowerCase() === request.address?.toLowerCase();
    approvalRequest = {
      ...request,
      canDecide,
      canApprove: canDecide && config.mode === "live" && status === "RUNNING" && !state.pendingOrder &&
        Boolean(request.symbol && request.address && matchesPosition),
      displayStatus: outcome === "WAITING" ? request.status :
        outcome === "APPROVED" ? "APPROVED_PENDING_REVALIDATION" : outcome
    };
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    mode: config.mode,
    executionPolicy: "PER_TRADE_CONFIRMATION_REQUIRED",
    health: {
      status,
      updatedAt: state.updatedAt || null,
      heartbeatAgeMs,
      lastError: state.lastError || null,
      walletSession: state.walletSession || null,
      emergencyStop: state.emergencyStop || null
    },
    risk: {
      maxTradeUsdt: finiteNumber(config.maxTradeUsdt),
      date: state.date || null,
      dailyLossLimitUsdt,
      realizedPnlUsdt,
      dailyLossRemainingUsdt: realizedPnlUsdt == null || dailyLossLimitUsdt == null
        ? null : Math.max(0, dailyLossLimitUsdt + realizedPnlUsdt),
      maxOpenPositions: config.maxOpenPositions,
      disasterStopLossPct: finiteNumber(config.disasterStopLossPct),
      minInitialStopPct: finiteNumber(config.minInitialStopPct),
      maxInitialStopPct: finiteNumber(config.maxInitialStopPct),
      profitProtectionR: finiteNumber(config.profitProtectionR),
      finalTakeProfitR: finiteNumber(config.finalTakeProfitR)
    },
    strategy: {
      symbols: config.symbols,
      pollSeconds: config.pollSeconds,
      entryIntervalMinutes: config.entryIntervalMinutes,
      minTrend15mPct: config.minTrend15mPct,
      minDirectionalMinutes: config.minDirectionalMinutes,
      maxRoundTripCostPct: config.maxRoundTripCostPct,
      slippagePct: config.slippagePct,
      slippageReservePct: config.slippageReservePct,
      estimatedRoundTripGasUsdt: config.estimatedRoundTripGasUsdt,
      minNetEdgePct: config.minNetEdgePct,
      atrPeriod: config.atrPeriod,
      atrStopMultiplier: config.atrStopMultiplier,
      initialStopCostBufferPct: config.initialStopCostBufferPct,
      trailingAtrMultiplier: config.trailingAtrMultiplier,
      signalReviewHours: config.signalReviewHours,
      signalReviewMinR: config.signalReviewMinR
    },
    position,
    approvalRequest,
    lastApprovalDecision: state.lastApprovalDecision || null,
    pendingOrder: state.pendingOrder || null,
    signals: latestSignals(traceRecords),
    recentActions: traceRecords.slice(-80).reverse()
  };
}

export async function loadDashboardSnapshot({ config, statePath, tracePath, emergencyStopPath, approvalDecisionDirectory, nowMs }) {
  const [stateText, traceText, emergencyStop] = await Promise.all([
    readFile(statePath, "utf8").catch((error) => error.code === "ENOENT" ? "{}" : Promise.reject(error)),
    readFile(tracePath, "utf8").catch((error) => error.code === "ENOENT" ? "" : Promise.reject(error)),
    emergencyStopPath ? readEmergencyStop(emergencyStopPath) : null
  ]);
  const traceRecords = traceText
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const state = JSON.parse(stateText);
  const decision = state.approvalRequest
    ? await loadApprovalDecision(approvalDecisionDirectory, state.approvalRequest.approvalId)
    : null;
  return buildDashboardSnapshot({
    config,
    state: { ...state, emergencyStop },
    decision,
    traceRecords,
    nowMs
  });
}
