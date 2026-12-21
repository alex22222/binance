// Readonly projections over the existing counted rows. No IO or ledger mutation.
export function portfolioCoverage(state, summary, now = new Date()) {
  const portfolio = state.portfolio;
  const included = new Set(summary.included.map(row => row.id));
  const providers = Object.values(state.sync?.providers || {});
  const accounts = portfolio.accounts.map(account => {
    const rows = portfolio.entries.filter(row => row.accountId === account.id && row.kind === (account.basis === "total" ? "total" : "holding"));
    const sources = providers.filter(row => row?.targetAccountId === account.id && row.lastAppliedAt);
    const funds = (state.funds?.bindings || []).filter(row => row.accountId === account.id);
    const counted = rows.filter(row => included.has(row.id));
    const amount = counted.length ? counted.reduce((sum, row) => sum + row.amount * (row.currency === "CNY" ? 1 : portfolio.rates[row.currency].value), 0) : null;
    const stale = rows.some(row => now.getTime() - Date.parse(row.asOf) > 30 * 86400000) || sources.some(row => row.overdue || row.lastError) || funds.some(row => row.delayed || row.lastError);
    const partial = sources.some(row => row.lastValuationComplete === false) || counted.length !== rows.length;
    const missingPrices = sources.flatMap(row => (row.lastUnpricedAssets || []).map(asset => ({ ...asset, accountId: account.id, accountName: account.name })));
    return { accountId: account.id, name: account.name, platform: account.platform, amount, stale, partial,
      pending: account.reviewStatus === "pending" || account.platform === "待确认", empty: !rows.length && !sources.some(row => row.lastAppliedAt),
      unknownDates: rows.filter(row => row.asOfBasis === "imported").length, dates: rows.filter(row => row.asOfBasis !== "imported").map(row => row.asOf).sort(),
      missingPrices, missingPricesUnknown: sources.some(row => row.lastValuationComplete === false && !row.lastUnpricedAssets?.length) };
  });
  const dates = accounts.filter(row => row.amount !== null && !row.pending).flatMap(row => row.dates).sort();
  const pendingAmounts = {};
  for (const row of summary.pending) {
    const account = portfolio.accounts.find(account => account.id === row.accountId);
    if (row.kind === (account?.basis === "total" ? "total" : "holding")) pendingAmounts[row.currency] = (pendingAmounts[row.currency] || 0) + row.amount;
  }
  return { currency: "CNY", countedAmount: summary.total, reconciledAmount: null, pendingAmounts, accounts,
    dates: { from: dates[0] || null, to: dates.at(-1) || null }, missingFxCount: summary.missing.length,
    missingPrices: accounts.flatMap(row => row.missingPrices), missingPricesUnknown: accounts.some(row => row.missingPricesUnknown),
    unknownDateCount: accounts.reduce((sum, row) => sum + row.unknownDates, 0),
    performanceStatus: "RECONCILIATION_REQUIRED", returnPct: null, benchmarkReturnPct: null };
}

export function portfolioRisk(portfolio, summary, classifySleeve) {
  const clusters = new Map();
  for (const row of summary.included) {
    const account = portfolio.accounts.find(account => account.id === row.accountId);
    const sleeve = classifySleeve(row, account);
    const cluster = row.category === "永续合约" ? "衍生品净权益（非名义敞口）"
      : row.category === "现金" ? /受限|冻结|restricted/i.test(row.name) ? "受限现金（名称识别）" : "现金 / 现金欠额"
      : row.category === "稳定币" ? "稳定币（非银行存款）"
      : row.kind === "total" ? "未穿透组合"
      : ["标普500", "纳指100", "BTC", "短期美债"].includes(sleeve.group) ? sleeve.group
      : ["股票", "股票ETF"].includes(row.category) ? "其他股票与 ETF"
      : ["组合资产", "未分类", "其他"].includes(row.category) || row.kind === "total" ? "未穿透组合"
      : row.category;
    const tokenized = /Agentic|TokenPocket/.test(account.platform) || /代币化|tokeni[sz]ed|\b(?:SPY|QQQ|SGOV)on\b/i.test(row.name);
    const value = row.amount * (row.currency === "CNY" ? 1 : portfolio.rates[row.currency].value);
    const group = clusters.get(cluster) || { name: cluster, amount: 0, rows: [] };
    group.amount += value;
    group.rows.push({ accountId: account.id, accountName: account.name, platform: account.platform, entryId: row.id, name: row.name, amount: value, currency: row.currency, asOf: row.asOf, tokenized });
    clusters.set(cluster, group);
  }
  const rows = [...clusters.values()];
  const equity = rows.filter(row => ["标普500", "纳指100", "其他股票与 ETF"].includes(row.name)).reduce((sum, row) => sum + row.amount, 0);
  return { currency: "CNY", clusters: rows, derivativeNotionalLong: null, derivativeNotionalShort: null, margin: null, leverage: null, liquidationPrice: null,
    equityDown20PctImpact: equity ? -equity * 0.2 : null,
    scenarioScope: "仅已核算且明确分类的股票/ETF；未穿透组合、缺价资产与衍生品不在此假设中。不是整体组合压力损失。" };
}
