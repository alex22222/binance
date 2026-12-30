import assert from "node:assert/strict";
import test from "node:test";
import { buildDashboardSnapshot } from "../src/dashboard.mjs";

const config = {
  mode: "shadow",
  symbols: ["NVDA", "TSLA"],
  maxTradeUsdt: 50,
  dailyLossLimitUsdt: 10,
  maxOpenPositions: 1,
  pollSeconds: 60,
  entryIntervalMinutes: 15,
  disasterStopLossPct: 8,
  atrPeriod: 14,
  atrStopMultiplier: 1.5,
  minInitialStopPct: 1,
  maxInitialStopPct: 3.5,
  initialStopCostBufferPct: 0.5,
  profitProtectionR: 1,
  trailingAtrMultiplier: 1,
  finalTakeProfitR: 2,
  signalReviewHours: 4,
  signalReviewMinR: 0.5,
  minTrend15mPct: 0.8,
  minDirectionalMinutes: 10,
  maxRoundTripCostPct: 0.7,
  slippagePct: 0.5,
  slippageReservePct: 1,
  estimatedRoundTripGasUsdt: 0.1,
  minNetEdgePct: 0.3
};

test("builds a live position snapshot from the latest executable sell quote", () => {
  const nowMs = Date.parse("2026-07-24T13:00:00.000Z");
  const snapshot = buildDashboardSnapshot({
    config,
    state: {
      date: "2026-07-24",
      realizedPnlUsdt: -1,
      updatedAt: "2026-07-24T12:59:30.000Z",
      lastError: null,
      pendingOrder: null,
      position: {
        symbol: "NVDA",
        address: "0xabc",
        quantity: 0.5,
        costBasisUsdt: 50,
        initialRiskPct: 2,
        profitFloorPct: 1.7,
        entryAtr15Pct: 1,
        currentAtr15Pct: 0.9,
        peakReturnPct: 8.5,
        profitProtectionActive: true,
        trailingStopPct: 7.6,
        openedAt: "2026-07-24T12:00:00.000Z",
        lastQuoteProceedsUsdt: 54,
        lastQuoteAt: "2026-07-24T12:59:30.000Z",
        shadow: false
      }
    },
    traceRecords: [],
    nowMs
  });

  assert.equal(snapshot.health.status, "RUNNING");
  assert.equal(snapshot.position.unrealizedPnlUsdt, 4);
  assert.ok(Math.abs(snapshot.position.returnPct - 8) < 1e-9);
  assert.equal(snapshot.risk.dailyLossRemainingUsdt, 9);
  assert.equal(snapshot.risk.disasterStopLossPct, 8);
  assert.equal(snapshot.position.initialRiskPct, 2);
  assert.equal(snapshot.position.profitFloorPct, 1.7);
  assert.equal(snapshot.position.trailingStopPct, 7.6);
  assert.equal(snapshot.position.address, "0xabc");
});

test("shows pending orders and the latest signal for each symbol", () => {
  const snapshot = buildDashboardSnapshot({
    config,
    state: {
      date: "2026-07-24",
      realizedPnlUsdt: 0,
      updatedAt: "2026-07-24T12:59:30.000Z",
      position: null,
      pendingOrder: { side: "BUY", symbol: "TSLA", orderId: "order-1" }
    },
    traceRecords: [
      {
        timestamp: "2026-07-24T12:58:00.000Z",
        sequence: 1,
        event: "candidate_rejected",
        status: "skipped",
        details: { symbol: "NVDA", trend15mPct: -0.2, upMinutes: 6 }
      },
      {
        timestamp: "2026-07-24T12:59:00.000Z",
        sequence: 2,
        event: "candidate_evaluated",
        status: "succeeded",
        details: {
          symbol: "TSLA",
          trend15mPct: 1.1,
          upMinutes: 11,
          roundTripCostPct: 0.4,
          allInCostPct: 0.9,
          netEdgeProxyPct: 0.2,
          atr15Pct: 0.7,
          initialRiskPct: 1.55,
          finalTakeProfitPct: 3.1,
          costCoverageAllowed: false,
          costCoverageReason: "INSUFFICIENT_NET_EDGE"
        }
      }
    ],
    nowMs: Date.parse("2026-07-24T13:00:00.000Z")
  });

  assert.equal(snapshot.pendingOrder.orderId, "order-1");
  assert.equal(snapshot.signals.TSLA.trend15mPct, 1.1);
  assert.equal(snapshot.signals.TSLA.allInCostPct, 0.9);
  assert.equal(snapshot.signals.TSLA.atr15Pct, 0.7);
  assert.equal(snapshot.signals.TSLA.initialRiskPct, 1.55);
  assert.equal(snapshot.signals.TSLA.costCoverageAllowed, false);
  assert.equal(snapshot.signals.NVDA.upMinutes, 6);
});

test("shows a fresh approval request as actionable and an expired one as read-only", () => {
  const request = {
    approvalId: "0123456789abcdef01234567",
    status: "PENDING_CONFIRMATION",
    side: "BUY",
    symbol: "NVDA",
    address: "0x1111111111111111111111111111111111111111",
    fromToken: "0x55d398326f99059fF775485246999027B3197955",
    toToken: "0x1111111111111111111111111111111111111111",
    fromTokenQty: "50",
    expectedOutputQty: "0.42",
    createdAt: "2026-07-24T12:59:00.000Z",
    expiresAt: "2026-07-24T13:04:00.000Z",
    dyorRequired: true
  };
  const active = buildDashboardSnapshot({
    config,
    state: {
      date: "2026-07-24",
      realizedPnlUsdt: 0,
      updatedAt: "2026-07-24T12:59:30.000Z",
      position: null,
      pendingOrder: null,
      approvalRequest: request
    },
    traceRecords: [],
    nowMs: Date.parse("2026-07-24T13:00:00.000Z")
  });
  assert.equal(active.approvalRequest.approvalId, request.approvalId);
  assert.equal(active.approvalRequest.canDecide, true);

  const expired = buildDashboardSnapshot({
    config,
    state: {
      date: "2026-07-24",
      realizedPnlUsdt: 0,
      updatedAt: "2026-07-24T13:05:00.000Z",
      position: null,
      pendingOrder: null,
      approvalRequest: request
    },
    traceRecords: [],
    nowMs: Date.parse("2026-07-24T13:05:00.000Z")
  });
  assert.equal(expired.approvalRequest.canDecide, false);
  assert.equal(expired.approvalRequest.displayStatus, "EXPIRED");
});

test("marks an old heartbeat as stale and exposes the last cycle error", () => {
  const snapshot = buildDashboardSnapshot({
    config,
    state: {
      date: "2026-07-24",
      realizedPnlUsdt: 0,
      updatedAt: "2026-07-24T12:50:00.000Z",
      lastError: "Wallet status is UNCONNECTED",
      position: null,
      pendingOrder: null
    },
    traceRecords: [],
    nowMs: Date.parse("2026-07-24T13:00:00.000Z")
  });

  assert.equal(snapshot.health.status, "STALE");
  assert.equal(snapshot.health.lastError, "Wallet status is UNCONNECTED");
});

test("marks a recent heartbeat as degraded when the latest cycle failed", () => {
  const snapshot = buildDashboardSnapshot({
    config,
    state: {
      date: "2026-07-24",
      realizedPnlUsdt: 0,
      updatedAt: "2026-07-24T12:59:59.000Z",
      lastError: "NETWORK_ERROR: Connection reset by server",
      position: null,
      pendingOrder: null
    },
    traceRecords: [],
    nowMs: Date.parse("2026-07-24T13:00:00.000Z")
  });

  assert.equal(snapshot.health.status, "DEGRADED");
});

test("distinguishes a required wallet login from a service degradation", () => {
  const snapshot = buildDashboardSnapshot({
    config,
    state: {
      date: "2026-07-24",
      realizedPnlUsdt: 0,
      updatedAt: "2026-07-24T12:59:59.000Z",
      lastError: "SESSION_EXPIRED: Please log in first.",
      walletSession: {
        status: "EXPIRED",
        errorCode: 10003002,
        errorName: "SESSION_EXPIRED"
      },
      position: null,
      pendingOrder: null
    },
    traceRecords: [],
    nowMs: Date.parse("2026-07-24T13:00:00.000Z")
  });

  assert.equal(snapshot.health.status, "AUTH_REQUIRED");
});

test("shows a durable emergency stop as halted even when the last heartbeat is recent", () => {
  const snapshot = buildDashboardSnapshot({
    config,
    state: {
      date: "2026-07-24",
      realizedPnlUsdt: 0,
      updatedAt: "2026-07-24T12:59:59.000Z",
      emergencyStop: {
        active: true,
        reason: "operator",
        activatedAt: "2026-07-24T12:59:58.000Z"
      },
      position: null,
      pendingOrder: null
    },
    traceRecords: [],
    nowMs: Date.parse("2026-07-24T13:00:00.000Z")
  });

  assert.equal(snapshot.health.status, "HALTED");
  assert.equal(snapshot.health.emergencyStop.reason, "operator");
});

test("missing state and unknown position values never become zero balances or an active stop", () => {
  const empty = buildDashboardSnapshot({ config, state: {}, traceRecords: [] });
  assert.equal(empty.health.status, "WAITING");
  assert.equal(empty.risk.realizedPnlUsdt, null);
  assert.equal(empty.risk.dailyLossRemainingUsdt, null);
  const { position, risk } = buildDashboardSnapshot({
    config, traceRecords: [],
    state: {
      date: "2026-07-24",
      realizedPnlUsdt: 0,
      position: { trailingStopPct: null, lastQuoteProceedsUsdt: 52, costBasisUsdt: null }
    }
  });
  assert.equal(position.trailingStopPct, null);
  assert.equal(position.unrealizedPnlUsdt, null);
  assert.equal(position.returnPct, null);
  assert.equal(risk.date, "2026-07-24");
  assert.equal(risk.dailyLossRemainingUsdt, 10);
});

test("a failed evaluation replaces a previously positive signal for the same symbol", () => {
  const { signals } = buildDashboardSnapshot({
    config, state: {},
    traceRecords: [
      { event: "candidate_selected", status: "succeeded", details: { symbol: "NVDA", costCoverageAllowed: true } },
      { event: "candidate_evaluation", status: "failed", details: { symbol: "NVDA", error: "timeout" } }
    ]
  });
  assert.equal(signals.NVDA.status, "failed");
  assert.equal(signals.NVDA.costCoverageAllowed, null);
});

test("a shutdown or cleared marker needs a newer heartbeat before a fresh approval can be accepted", () => {
  const nowMs = Date.parse("2026-07-24T13:00:00Z");
  const state = {
    updatedAt: "2026-07-24T12:59:30Z",
    approvalRequest: { side: "BUY", symbol: "NVDA", address: "0xabc", status: "PENDING_CONFIRMATION", expiresAt: "2026-07-24T13:01:00Z" }
  };
  for (const [event, status] of [["shutdown", "succeeded"], ["emergency_stop", "cleared"]]) {
    const input = {
      config: { ...config, mode: "live" }, state, nowMs,
      traceRecords: [{ event, status, timestamp: "2026-07-24T12:59:40Z" }]
    };
    const stopped = buildDashboardSnapshot(input);
    assert.equal(stopped.health.status, "STOPPED");
    assert.equal(stopped.approvalRequest.canApprove, false);
    const back = buildDashboardSnapshot({ ...input, state: { ...state, updatedAt: "2026-07-24T12:59:59Z" } });
    assert.equal(back.health.status, "RUNNING");
    assert.equal(back.approvalRequest.canApprove, true);
  }
});

test("an unsafe or mismatched context allows rejection but never approval", () => {
  const approvalRequest = { side: "BUY", symbol: "NVDA", address: "0xabc", status: "PENDING_CONFIRMATION", expiresAt: "2026-07-24T13:01:00Z" };
  for (const [mode, extra] of [
    ["shadow", {}],
    ["live", { emergencyStop: { active: true } }],
    ["live", { updatedAt: "2026-07-24T12:01:00Z" }],
    ["live", { updatedAt: "2026-07-24T14:00:00Z" }],
    ["live", { pendingOrder: { status: "REVIEW_REQUIRED" } }],
    ["live", { approvalRequest: { ...approvalRequest, side: "SELL", address: null }, position: { shadow: false, symbol: "NVDA" } }],
    ["live", { approvalRequest: { ...approvalRequest, side: "SELL" }, position: { shadow: true, symbol: "NVDA", address: "0xabc" } }]
  ]) {
    const snapshot = buildDashboardSnapshot({
      config: { ...config, mode },
      state: { updatedAt: "2026-07-24T12:59:30Z", approvalRequest, ...extra },
      traceRecords: [], nowMs: Date.parse("2026-07-24T13:00:00Z")
    });
    assert.equal(snapshot.approvalRequest.canDecide, true);
    assert.equal(snapshot.approvalRequest.canApprove, false);
  }
});
