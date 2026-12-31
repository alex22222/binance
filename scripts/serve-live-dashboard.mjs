import { randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildBawEnvironment } from "../src/baw-runtime.mjs";
import { loadDashboardSnapshot } from "../src/dashboard.mjs";
import { loadNasdaqCompositeIndex } from "../src/nasdaq-index.mjs";
import { createNasdaqStockMarketLoader } from "../src/nasdaq-stock-market.mjs";
import { fetchNasdaqStockQuote } from "../src/theoretical-price.mjs";
import { createAvailableUsdtLoader } from "../src/wallet-balance.mjs";
import { liveDashboardHtml } from "../src/live-dashboard-html.mjs";
import { themeFromCookie } from "../src/site-shell.mjs";
import { dashboardLoginHtml } from "../src/dashboard-login-html.mjs";
import { dashboardDocumentPath, dashboardLoginLocation, safeDashboardReturn } from "../src/dashboard-navigation.mjs";
import { createLoginLimiter, loginClientKey } from "../src/dashboard-login-limit.mjs";
import { dashboardHealth } from "../src/dashboard-health.mjs";
import { strategyLabHtml } from "../src/strategy-lab-html.mjs";
import { loadStrategyResearch, tradeLedgerPath } from "../src/strategy-research.mjs";
import { tradeReviewHtml } from "../src/trade-review-html.mjs";
import { buildReviewOverview } from "../src/trade-review-overview.mjs";
import { emptyTradeLedger, refreshTradeLedger } from "../src/trade-ledger.mjs";
import { btcRadarHtml } from "../src/btc-radar-html.mjs";
import { loadBtcRadarView, saveBtcRadarSettings } from "../src/btc-radar.mjs";
import { loadManagerPage } from "../src/fund-manager-html.mjs";
import { weeklyReportStatus } from "../src/weekly-research-store.mjs";
import { weeklyResearchHtml } from "../src/weekly-research-html.mjs";
import { handlePersonalAssetsRequest } from "../src/personal-assets-routes.mjs";
import { activateEmergencyStop, clearEmergencyStop } from "../src/reliability.mjs";
import { createTracer } from "../src/trace.mjs";
import { approvalDecisionStatus, recordApprovalDecision } from "../src/approvals.mjs";
import { readApprovalControl, writeApprovalControl } from "../src/approval-control.mjs";
import { assertSwitchableStrategy, DEFAULT_STRATEGY_ID, writeStrategyControl } from "../src/strategy-lab.mjs";
import { assertStrategyGate, loadStrategyGate } from "../src/strategy-governance.mjs";
import { createWalletLoginManager } from "../src/wallet-login.mjs";
import * as dashboardAuth from "../src/dashboard-auth.mjs";
import {
  dashboardAllowedOrigins,
  dashboardAuthConfig,
  dashboardCredentialsAuthorized,
  dashboardSessionAuthorized,
  dashboardSessionCookie,
  dashboardRequestAuthorized
} from "../src/dashboard-auth.mjs";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const faviconPath = resolve(projectRoot, "assets/binance-favicon.svg");
const configPath = resolve(projectRoot, process.env.BOT_CONFIG || "config.json");
const host = "127.0.0.1";
const port = Number(process.env.DASHBOARD_PORT || 4173);
const authConfig = dashboardAuthConfig();
const signedOutCookie = "dashboard_session=signed-out";
const allowedOrigins = dashboardAllowedOrigins({ host, port });
const execFileAsync = promisify(execFile);
const tradeReviewDirectory = resolve(
  projectRoot,
  process.env.TRADE_REVIEW_DIR || "state/trade-reviews"
);
const btcRadarDirectory = resolve(projectRoot, process.env.BTC_RADAR_DIR || "state/btc-radar");
const personalAssetsDirectory = resolve(projectRoot, process.env.PERSONAL_ASSETS_DIR || "state");
const loginLimiter = createLoginLimiter();

async function executeBaw(args) {
  let stdout;
  try {
    ({ stdout } = await execFileAsync(
      process.env.BAW_CLI_PATH || "baw",
      [...args, "--json"],
      {
        env: buildBawEnvironment({
          environment: process.env,
          instanceId: process.env.BINANCE_INSTANCE_ID
        }),
        maxBuffer: 1024 * 1024,
        timeout: args[1] === "verify" ? 310_000 : 30_000
      }
    ));
  } catch (error) {
    stdout = error.stdout;
    if (!stdout) throw error;
  }
  const result = JSON.parse(stdout);
  if (!result.success) throw new Error(result.error?.message || "Wallet login failed");
  return result.data;
}

const walletLogin = createWalletLoginManager({ executeBaw });
const loadAvailableUsdt = createAvailableUsdtLoader({
  executeBalance: () => executeBaw([
    "wallet",
    "balance",
    "--symbol",
    "USDT",
    "--binanceChainId",
    "56"
  ])
});
const loadStockMarketChanges = createNasdaqStockMarketLoader({
  fetchQuote: fetchNasdaqStockQuote
});

async function loadConfig() {
  return JSON.parse(await readFile(configPath, "utf8"));
}

function approvalControlPath(config) {
  return resolve(dirname(resolve(projectRoot, config.stateFile)), "approval-control.json");
}

async function stopBot(config, reason) {
  await activateEmergencyStop(resolve(projectRoot, config.emergencyStopFile), {
    reason,
    requestedBy: "dashboard"
  });
  try {
    const pid = Number((await readFile(resolve(projectRoot, config.processLockFile), "utf8")).trim());
    if (Number.isInteger(pid) && pid > 1) process.kill(pid, "SIGTERM");
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error;
  }
}

async function traceOperatorAction(config, event, status, details) {
  const trace = createTracer(resolve(projectRoot, config.traceFile), { runId: randomUUID() });
  await trace(event, status, details);
}

async function readJsonBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1_024) throw new Error("Request body too large");
  }
  return body ? JSON.parse(body) : {};
}

async function readFormBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 4_096) throw new Error("Request body too large");
  }
  return new URLSearchParams(body);
}

function requireAllowedOrigin(request) {
  const origin = request.headers.origin;
  if (origin && !allowedOrigins.has(origin.replace(/\/$/, ""))) {
    const error = new Error("Cross-origin request rejected");
    error.statusCode = 403;
    throw error;
  }
}

function requireAuthentication(request, response) {
  // Remember explicit logout so cached browser Basic credentials cannot sign
  // the user straight back in. The login form replaces this invalid cookie.
  const signedOut = authConfig.enabled && String(request.headers.cookie || "").split(";").some((part) => part.trim() === signedOutCookie);
  if (!authConfig.enabled || (!signedOut && dashboardSessionAuthorized(request, authConfig))) return true;
  if (!signedOut && request.headers.authorization?.startsWith("Basic ")) {
    const client = loginClientKey(request);
    const blocked = loginLimiter.blocked(client);
    if (!blocked && dashboardRequestAuthorized(request, authConfig)) {
      loginLimiter.recordSuccess(client);
      return true;
    }
    if (blocked || loginLimiter.recordFailure(client)) {
      response.writeHead(429, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Retry-After": "900",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(JSON.stringify({ error: "Too many login attempts" }));
      return false;
    }
  }
  if (request.method === "GET" && dashboardDocumentPath(request.url) && !String(request.headers.accept || "").includes("application/json")) {
    response.writeHead(303, {
      "Location": dashboardLoginLocation(request.url),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    response.end();
    return false;
  }
  // A page's own fetch (Sec-Fetch-Mode other than navigate) gets no Basic
  // challenge, so an expired session does not pop up the browser's login box;
  // the page sends the user to /login instead. Scripts still get the challenge.
  const pageFetch = Boolean(request.headers["sec-fetch-mode"]) && request.headers["sec-fetch-mode"] !== "navigate";
  response.writeHead(401, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...(pageFetch || signedOut ? {} : { "WWW-Authenticate": 'Basic realm="Agentic Wallet Dashboard", charset="UTF-8"' }),
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify({ error: "Authentication required" }));
  return false;
}

const server = createServer(async (request, response) => {
  try {
    const theme = themeFromCookie(request.headers.cookie);
    if (request.method === "GET" && request.url === "/favicon.svg") {
      response.writeHead(200, {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(await readFile(faviconPath));
      return;
    }
    if (request.method === "GET" && new URL(request.url, "http://localhost").pathname === "/login") {
      const next = safeDashboardReturn(new URL(request.url, "http://localhost").searchParams.get("next"));
      if (dashboardSessionAuthorized(request, authConfig)) {
        response.writeHead(303, { "Location": next, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        response.end();
        return;
      }
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(dashboardLoginHtml({ theme, next }));
      return;
    }
    if (request.method === "POST" && request.url === "/login") {
      requireAllowedOrigin(request);
      if (!String(request.headers["content-type"] || "").startsWith("application/x-www-form-urlencoded")) {
        response.writeHead(415, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        response.end("Form submission required");
        return;
      }
      const body = await readFormBody(request);
      const next = safeDashboardReturn(body.get("next"));
      const client = loginClientKey(request);
      if (loginLimiter.blocked(client)) {
        response.writeHead(429, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Retry-After": "900",
          "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
          "X-Content-Type-Options": "nosniff"
        });
        response.end(dashboardLoginHtml({ theme, limited: true, next }));
        return;
      }
      if (!dashboardCredentialsAuthorized(body.get("username"), body.get("password"), authConfig)) {
        if (loginLimiter.recordFailure(client)) {
          response.writeHead(429, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Retry-After": "900",
            "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
            "X-Content-Type-Options": "nosniff"
          });
          response.end(dashboardLoginHtml({ theme, limited: true, next }));
          return;
        }
        response.writeHead(401, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
          "X-Content-Type-Options": "nosniff"
        });
        response.end(dashboardLoginHtml({ theme, invalid: true, next }));
        return;
      }
      loginLimiter.recordSuccess(client);
      response.writeHead(303, {
        "Location": next,
        "Set-Cookie": dashboardSessionCookie(authConfig, Date.now(), { remember: body.get("remember") === "1" }),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end();
      return;
    }
    if (request.url === "/logout") {
      if (request.method !== "POST") {
        response.writeHead(405, { "Allow": "POST", "Cache-Control": "no-store" });
        response.end();
        return;
      }
      if (!request.headers.origin) {
        const error = new Error("Origin required");
        error.statusCode = 403;
        throw error;
      }
      requireAllowedOrigin(request);
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Set-Cookie": `${signedOutCookie}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(JSON.stringify({ success: true }));
      return;
    }
    // Only the website overlay provides this route. Its handler requires a
    // dedicated Bearer token, independent of browser sessions and login limits.
    if (dashboardAuth.healthIngestGate?.(request)) {
      if (await handlePersonalAssetsRequest({ request, response, stateDir: personalAssetsDirectory, requireAllowedOrigin })) return;
      response.writeHead(401, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ error: "Authentication required" }));
      return;
    }
    if (!requireAuthentication(request, response)) return;
    if (await handlePersonalAssetsRequest({ request, response, stateDir: personalAssetsDirectory, requireAllowedOrigin })) return;
    if (request.method === "GET" && request.url === "/health") {
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(JSON.stringify(await dashboardHealth({
        readIdentity: () => readFile("/opt/binance-agentic-authorization/current/release.json", "utf8")
      })));
      return;
    }
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(liveDashboardHtml({ theme }));
      return;
    }
    if (request.method === "GET" && request.url === "/strategies") {
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(strategyLabHtml({ theme }));
      return;
    }
    if (request.method === "GET" && new URL(request.url, `http://${host}:${port}`).pathname === "/reviews") {
      const nonce = randomBytes(16).toString("base64");
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        "X-Content-Type-Options": "nosniff"
      });
      const period = new URL(request.url, `http://${host}:${port}`).searchParams.get("period");
      const reviewReturn = ["7d", "30d", "all"].includes(period) ? `/reviews?period=${period}` : "/reviews";
      response.end(tradeReviewHtml({ nonce, theme, returnTo: reviewReturn }));
      return;
    }
    if (request.method === "GET" && new URL(request.url, `http://${host}:${port}`).pathname === "/api/review") {
      const config = await loadConfig();
      const statePath = resolve(projectRoot, config.stateFile);
      const saved = (path, fallback) => readFile(path, "utf8").then(JSON.parse)
        .catch((error) => (error.code === "ENOENT" ? fallback : Promise.reject(error)));
      const [ledger, botState, walletHistory, premarket] = await Promise.all([
        refreshTradeLedger({ tracePath: resolve(projectRoot, config.traceFile), ledgerPath: tradeLedgerPath(projectRoot, config) })
          .catch((error) => (error.code === "ENOENT" ? emptyTradeLedger() : Promise.reject(error))),
        saved(statePath, {}),
        saved(resolve(dirname(statePath), "wallet-balance-history.json"), []),
        saved(resolve(tradeReviewDirectory, "premarket-latest.json"), null)
      ]);
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(JSON.stringify(buildReviewOverview({
        ledger, botState, walletHistory, premarket,
        disasterStopLossPct: config.disasterStopLossPct ?? null,
        period: new URL(request.url, `http://${host}:${port}`).searchParams.get("period") || "30d"
      })));
      return;
    }
    if (request.method === "GET" && request.url === "/btc-radar") {
      const nonce = randomBytes(16).toString("base64");
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        "X-Content-Type-Options": "nosniff"
      });
      response.end(btcRadarHtml({ nonce, theme, returnTo: "/btc-radar?view=detail" }));
      return;
    }
    if (request.method === "GET" && request.url === "/api/btc-radar") {
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(JSON.stringify(await loadBtcRadarView(btcRadarDirectory)));
      return;
    }
    if (request.method === "POST" && request.url === "/api/btc-radar/settings") {
      requireAllowedOrigin(request);
      const settings = await saveBtcRadarSettings(btcRadarDirectory, await readJsonBody(request));
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(JSON.stringify({ success: true, settings }));
      return;
    }
    if (request.method === "GET" && new URL(request.url, `http://${host}:${port}`).pathname === "/fund-manager") {
      const parameters = new URL(request.url, `http://${host}:${port}`).searchParams;
      const html = await loadManagerPage(resolve(projectRoot, process.env.FUND_MANAGER_DIR || "state/fund-manager"), {
        date: parameters.get("date"), edition: parameters.get("edition") || "daily", theme
      });
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(html);
      return;
    }
    if (request.method === "GET" && ["/weekly-strategy", "/api/weekly-strategy"].includes(new URL(request.url, "http://localhost").pathname)) {
      const url = new URL(request.url, "http://localhost");
      let status;
      try { status = await weeklyReportStatus(resolve(projectRoot, process.env.WEEKLY_RESEARCH_DIR || "state/weekly-research"), url.searchParams.get("week")); }
      catch (error) { if (error.message.startsWith("Expected Monday")) error.statusCode = 400; throw error; }
      const html = url.pathname === "/weekly-strategy";
      response.writeHead(200, {
        "Content-Type": html ? "text/html; charset=utf-8" : "application/json; charset=utf-8",
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
      });
      const week = url.searchParams.get("week");
      const weeklyReturn = week ? `/weekly-strategy?week=${encodeURIComponent(week)}` : "/weekly-strategy";
      response.end(html ? weeklyResearchHtml(status, { theme, returnTo: weeklyReturn }) : JSON.stringify(status));
      return;
    }
    if (request.method === "GET" && request.url === "/api/strategy-research") {
      const research = await loadStrategyResearch({ projectRoot, configPath });
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(JSON.stringify(research));
      return;
    }
    if (request.method === "GET" && request.url === "/api/snapshot") {
      const config = await loadConfig();
      const marketIndex = process.env.DASHBOARD_MARKET_INDEX_DISABLED === "1"
        ? null
        : await loadNasdaqCompositeIndex();
      const walletAvailableBalance = process.env.DASHBOARD_WALLET_BALANCE_DISABLED === "1"
        ? null
        : await loadAvailableUsdt();
      const stockMarketChanges = process.env.DASHBOARD_STOCK_MARKET_DISABLED === "1"
        ? {}
        : await loadStockMarketChanges(config.symbols);
      const snapshot = await loadDashboardSnapshot({
        configPath,
        statePath: resolve(projectRoot, config.stateFile),
        tracePath: resolve(projectRoot, config.traceFile),
        signalHistoryPath: resolve(projectRoot, "state/dashboard-signal-history.jsonl"),
        walletAvailableBalance,
        marketIndex,
        stockMarketChanges,
        approvalControlPath: approvalControlPath(config),
        emergencyStopPath: resolve(projectRoot, config.emergencyStopFile),
        strategyControlPath: resolve(projectRoot, config.strategyControlFile)
      });
      snapshot.strategy.governance = await loadStrategyGate({ projectRoot, config, strategyId: snapshot.strategy.activeStrategyId });
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(JSON.stringify(snapshot));
      return;
    }
    if (request.method === "GET" && request.url === "/api/strategy-validation") {
      const report = await readFile(resolve(projectRoot, "state/strategy-validation/latest.json"), "utf8")
        .then(JSON.parse)
        .catch((error) => error.code === "ENOENT" ? null : Promise.reject(error));
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(JSON.stringify(report ? { available: true, ...report } : { available: false }));
      return;
    }
    if (request.method === "GET" && request.url === "/api/shadow-outcomes") {
      const report = await readFile(resolve(projectRoot, "state/shadow-outcomes/latest.json"), "utf8")
        .then(JSON.parse)
        .catch((error) => error.code === "ENOENT" ? null : Promise.reject(error));
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(JSON.stringify(report ? { available: true, ...report } : { available: false }));
      return;
    }
    if (request.method === "GET" && request.url.startsWith("/api/trade-reviews")) {
      const requestUrl = new URL(request.url, `http://${host}:${port}`);
      const date = requestUrl.searchParams.get("date");
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        response.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store"
        });
        response.end(JSON.stringify({ available: false, error: "Invalid trading date" }));
        return;
      }
      const reportPath = date
        ? resolve(tradeReviewDirectory, "daily", `${date}.json`)
        : resolve(tradeReviewDirectory, "latest.json");
      const [report, index] = await Promise.all([
        readFile(reportPath, "utf8").then(JSON.parse)
          .catch((error) => error.code === "ENOENT" ? null : Promise.reject(error)),
        readFile(resolve(tradeReviewDirectory, "index.json"), "utf8").then(JSON.parse)
          .catch((error) => error.code === "ENOENT" ? { reports: [] } : Promise.reject(error))
      ]);
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(JSON.stringify(report
        ? { available: true, report, history: index.reports || [] }
        : { available: false, history: index.reports || [] }));
      return;
    }
    if (request.method === "POST" && request.url === "/api/auto-approval") {
      requireAllowedOrigin(request);
      if (!String(request.headers["content-type"] || "").startsWith("application/json")) {
        response.writeHead(415, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ error: "JSON request required" }));
        return;
      }
      const body = await readJsonBody(request);
      const expected = body.enabled === true ? "ENABLE_AUTO_APPROVAL" : "DISABLE_AUTO_APPROVAL";
      if (typeof body.enabled !== "boolean" || body.confirmation !== expected) {
        response.writeHead(400, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ error: "Exact automatic approval confirmation required" }));
        return;
      }
      const control = await writeApprovalControl(
        approvalControlPath(await loadConfig()),
        body.enabled
      );
      const config = await loadConfig();
      await traceOperatorAction(config, "auto_approval", body.enabled ? "enabled" : "disabled", {
        requestedBy: "dashboard",
        appliesTo: "future_approvals"
      });
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify(control));
      return;
    }
    if (request.method === "POST" && request.url === "/api/wallet-login/start") {
      requireAllowedOrigin(request);
      const config = await loadConfig();
      const state = JSON.parse(await readFile(resolve(projectRoot, config.stateFile), "utf8"));
      if (state.walletSession?.status !== "EXPIRED") {
        response.writeHead(409, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ error: "Wallet login is available only after a confirmed disconnect" }));
        return;
      }
      const login = await walletLogin.start();
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify(login));
      return;
    }
    if (request.method === "GET" && request.url === "/api/wallet-login/status") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify(walletLogin.status()));
      return;
    }
    if (request.method === "POST" && request.url === "/api/strategy") {
      requireAllowedOrigin(request);
      if (!String(request.headers["content-type"] || "").startsWith("application/json")) {
        response.writeHead(415, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ success: false, error: "JSON request required" }));
        return;
      }
      const body = await readJsonBody(request);
      const config = await loadConfig();
      const strategy = assertSwitchableStrategy(body.strategyId);
      const governance = await loadStrategyGate({ projectRoot, config, strategyId: strategy.id });
      if (config.mode === "live") assertStrategyGate(governance);
      const control = await writeStrategyControl(
        resolve(projectRoot, config.strategyControlFile),
        strategy.id
      );
      await traceOperatorAction(config, "strategy_switch", "succeeded", {
        strategyId: strategy.id,
        strategyGovernance: governance,
        requestedBy: "dashboard",
        appliesTo: "next_entry"
      });
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ success: true, strategy: control, appliesTo: "next_entry" }));
      return;
    }
    if (request.method === "POST" && request.url === "/api/emergency-stop") {
      requireAllowedOrigin(request);
      const config = await loadConfig();
      await stopBot(config, "dashboard_operator");
      await traceOperatorAction(config, "emergency_stop", "activated", {
        reason: "dashboard_operator",
        requestedBy: "dashboard"
      });
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ success: true, emergencyStop: true }));
      return;
    }
    if (request.method === "POST" && request.url === "/api/emergency-resume") {
      requireAllowedOrigin(request);
      const body = await readJsonBody(request);
      if (body.confirm !== "RESUME") {
        response.writeHead(400, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ success: false, error: "Explicit RESUME confirmation required" }));
        return;
      }
      const config = await loadConfig();
      await clearEmergencyStop(
        resolve(projectRoot, config.emergencyStopFile),
        resolve(projectRoot, config.emergencyStopHistoryDirectory || "state/emergency-stop-history")
      );
      await traceOperatorAction(config, "emergency_stop", "cleared", {
        requestedBy: "dashboard",
        botRestarted: false
      });
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ success: true, emergencyStop: false, botRestarted: false }));
      return;
    }
    if (request.method === "POST" && request.url === "/api/approval-decision") {
      requireAllowedOrigin(request);
      if (!String(request.headers["content-type"] || "").startsWith("application/json")) {
        response.writeHead(415, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ success: false, error: "JSON request required" }));
        return;
      }
      const body = await readJsonBody(request);
      const config = await loadConfig();
      const approvalControl = await readApprovalControl(approvalControlPath(config));
      const state = JSON.parse(await readFile(resolve(projectRoot, config.stateFile), "utf8"));
      const approval = state.approvalRequest;
      const auditUnavailable = approval?.audit?.status === "OFFICIAL_RWA_UNSUPPORTED_ACKNOWLEDGED";
      if (approvalControl.enabled && !auditUnavailable) {
        response.writeHead(409, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({
          success: false,
          error: "Manual decisions are disabled while automatic approval is enabled"
        }));
        return;
      }
      if (!approval || body.approvalId !== approval.approvalId) {
        response.writeHead(409, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ success: false, error: "Approval request is no longer current" }));
        return;
      }
      const expectedConfirmation = `${body.decision}:${approval.approvalId}`;
      if (!["APPROVE", "REJECT"].includes(body.decision) || body.confirmation !== expectedConfirmation) {
        response.writeHead(400, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ success: false, error: "Exact trade confirmation required" }));
        return;
      }
      if (body.decision === "APPROVE" && auditUnavailable && body.auditUnavailableAcknowledged !== true) {
        response.writeHead(400, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ success: false, error: "Explicit acknowledgment of unavailable security audit required" }));
        return;
      }
      if (config.mode === "live" && approval.side === "BUY" && body.decision === "APPROVE") {
        const governance = await loadStrategyGate({ projectRoot, config,
          strategyId: approval.strategyId || config.defaultStrategyId || DEFAULT_STRATEGY_ID });
        if (approval.strategyGovernance?.authorizationId !== governance.authorizationId ||
            approval.strategyGovernance?.identity?.identityHash !== governance.identity.identityHash) {
          governance.allowed = false;
          governance.reasons.push("APPROVED_EVIDENCE_CHANGED");
        }
        assertStrategyGate(governance);
      }
      const decision = {
        approvalId: approval.approvalId,
        decision: body.decision,
        dyorAcknowledged: body.decision === "APPROVE" && body.dyorAcknowledged === true,
        auditUnavailableAcknowledged: body.decision === "APPROVE" && auditUnavailable && body.auditUnavailableAcknowledged === true,
        decidedAt: new Date().toISOString()
      };
      const outcome = approvalDecisionStatus(approval, decision);
      if (!["APPROVED", "REJECTED"].includes(outcome.status)) {
        response.writeHead(409, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify({ success: false, error: `Approval is ${outcome.status}` }));
        return;
      }
      await recordApprovalDecision(
        resolve(projectRoot, config.approvalDecisionDirectory),
        approval,
        decision
      );
      await traceOperatorAction(config, "trade_approval", body.decision === "APPROVE" ? "approved" : "rejected", {
        approvalId: approval.approvalId,
        side: approval.side,
        symbol: approval.symbol,
        address: approval.address,
        requestedBy: "dashboard",
        dyorAcknowledged: decision.dyorAcknowledged,
        auditUnavailableAcknowledged: decision.auditUnavailableAcknowledged
      });
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify({
        success: true,
        approvalId: approval.approvalId,
        decision: body.decision,
        status: body.decision === "APPROVE" ? "APPROVED_PENDING_REVALIDATION" : "REJECTED"
      }));
      return;
    }
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
  } catch (error) {
    response.writeHead(error.statusCode || 500, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    });
    response.end(JSON.stringify({ error: error.message }));
  }
});

server.listen(port, host, () => {
  console.log(`Agentic Wallet dashboard: http://${host}:${port}`);
});
