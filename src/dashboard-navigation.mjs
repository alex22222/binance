// Presentation routes only. Never accept an action/API URL as a login target.
const views = ["overview", "pnl", "holdings", "analysis", "history"];
export function assetViewFromSearch(search = "") {
  const value = new URLSearchParams(search).get("view");
  return views.includes(value) ? value : "overview";
}
