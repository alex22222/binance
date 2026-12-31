// Presentation routes only. Never accept an action/API URL as a login target.
const views = ["overview", "pnl", "holdings", "analysis", "history"];
export function assetViewFromSearch(search = "") {
  const value = new URLSearchParams(search).get("view");
  return views.includes(value) ? value : "overview";
}
const parameters = {
  "/": { period: /^(1d|5d|20d)$/ }, "/market": { period: /^(1d|5d|20d)$/ },
  "/assets": { view: /^(overview|pnl|holdings|analysis|history)$/, settings: /^(statement-passwords|refresh-schedule|fixed-expenses)$/, month: /^\d{4}-(0[1-9]|1[0-2])$/, category: /^[\p{Script=Han}A-Za-z]{1,40}$/u },
  "/dashboard": { view: /^execution$/, wallet: /^(binance|okx)$/ },
  "/operations": {}, "/strategies": {}, "/reviews": { period: /^(7d|30d|90d|all)$/ },
  "/fund-manager": { date: /^\d{4}-\d{2}-\d{2}$/, edition: /^(daily|preview)$/ },
  "/weekly-strategy": { week: /^\d{4}-\d{2}-\d{2}$/ },
  "/btc-radar": { view: /^detail$/ }, "/crypto": { view: /^(btc|favorites)$/, sort: /^(24h|7d|name)$/ },
  "/crypto/desk": { shift: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/ }, "/agentic-wallet/okx": {}, "/gmgn": {}
};
const expenseParameters = { category: /^(AI 与数字订阅)?$/, edit: /^[a-z0-9-]{1,48}$/, saved: /^1$/ };
export function dashboardDocumentPath(value) {
  try { return Object.hasOwn(parameters, new URL(value, "http://localhost").pathname.replace(/\/$/, "") || "/"); } catch { return false; }
}
export function safeDashboardReturn(value) {
  if (typeof value !== "string" || value.length > 1024 || !value.startsWith("/") || value.startsWith("//") || /[\x00-\x20\x7f\\]/.test(value)) return "/";
  try {
    const url = new URL(value, "http://localhost"), path = url.pathname.replace(/\/$/, "") || "/";
    if (!Object.hasOwn(parameters, path) || url.origin !== "http://localhost" || /%|\.\./.test(value.split(/[?#]/)[0])) return "/";
    const expenses = path === "/assets" && url.searchParams.get("settings") === "fixed-expenses";
    const keys = [...url.searchParams.keys()];
    if (new Set(keys).size !== keys.length) return "/";
    for (const [key, value] of url.searchParams) {
      if (!parameters[path][key]?.test(value) && !(expenses && expenseParameters[key]?.test(value))) return "/";
    }
    if (url.hash && !/^#[A-Za-z0-9_-]{1,100}$/.test(url.hash)) return "/";
    return path + url.search + url.hash;
  } catch { return "/"; }
}
export function dashboardLoginLocation(value) {
  const next = safeDashboardReturn(value);
  return next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}
