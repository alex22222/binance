// Independent, exact-decimal research calculator. Does not read/write snapshots,
// select accounts, acquire statements, or certify the referenced evidence.
const SCALE = 100000000n;
const amount = value => {
  if (typeof value !== "string" || !/^-?(?:0|[1-9]\d{0,12})(?:\.\d{1,8})?$/.test(value)) throw Error("金额须为最多八位小数的原始十进制文本");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  return (BigInt(whole) * SCALE + BigInt(fraction.padEnd(8, "0"))) * (value.startsWith("-") ? -1n : 1n);
};
const decimal = value => `${value < 0 ? "-" : ""}${(value < 0 ? -value : value) / SCALE}.${((value < 0 ? -value : value) % SCALE).toString().padStart(8, "0")}`;
const at = value => {
  if (typeof value !== "string") return NaN;
  const match = /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d{1,3})?(Z|[+-](\d\d):(\d\d))$/.exec(value);
  if (!match || !Number.isFinite(Date.parse(value)) || new Date(`${match[1]}T00:00:00Z`).toISOString().slice(0, 10) !== match[1] || +match[2] > 23 || +match[3] > 59 || +match[4] > 59 || match[5] !== "Z" && (+match[6] > 14 || +match[7] > 59 || +match[6] === 14 && +match[7] !== 0)) return NaN;
  return Date.parse(value);
};
const evidence = value => Array.isArray(value) && value.length > 0 && value.every(ref => typeof ref === "string" && ref.trim().length > 0 && ref.length <= 300);
const types = new Set(["external_flow", "internal_transfer", "price_pnl", "fx_pnl", "income", "fee", "liability", "coverage", "correction", "split"]);
const sum = list => list.reduce((total, row) => total + row.value, 0n);

export function reconcileAssetPeriod(period) {
  const result = { status: "INCOMPLETE", gaps: [], currency: period?.currency || null, components: null, unexplained: null, investmentPnl: null, twrPct: null, mwrPct: null, benchmarkReturnPct: null,
    evidenceNotice: "仅检查所提供凭证引用与计算一致性，尚未独立核验原始结单；不是整站收益。" };
  try {
    if (period?.schemaVersion !== 1 || !/^[A-Z]{3,5}$/.test(period.currency || "") || !Array.isArray(period.accountIds) || !period.accountIds.length || new Set(period.accountIds).size !== period.accountIds.length) throw Error("先明确唯一账户子集、报告币种与版本");
    const { opening, closing } = period;
    const start = at(opening?.at), end = at(closing?.at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw Error("期初期末必须是有时区且递增的同一结单周期");
    for (const point of [opening, closing]) {
      if (!evidence(point.evidence) || point.currency !== period.currency || !Array.isArray(point.accountIds) || JSON.stringify([...point.accountIds].sort()) !== JSON.stringify([...period.accountIds].sort())) throw Error("期初期末账户范围、币种或结单凭证不一致");
    }
    if (!Array.isArray(period.events) || period.events.length > 10000) throw Error("需要完整事件列表，最多一万条");
    const seen = new Map(), rows = [];
    for (const event of period.events) {
      if (!event || !types.has(event.type) || !period.accountIds.includes(event.accountId) || typeof event.source !== "string" || !event.source.trim() || typeof event.sourceId !== "string" || !event.sourceId.trim() || !evidence(event.evidence) || typeof event.sourceTimeZone !== "string" || !event.sourceTimeZone.trim() || !Number.isFinite(at(event.firstAvailableAt)) || at(event.firstAvailableAt) < at(event.at)) throw Error("事件缺少类型、账户、来源唯一编号、时区、首次可用时间或凭证引用");
      if (!Number.isFinite(at(event.at)) || at(event.at) <= start || at(event.at) > end) throw Error("事件必须落在期初开、期末闭的结单区间");
      const key = JSON.stringify([event.source, event.sourceId]), signature = JSON.stringify(Object.fromEntries(Object.entries(event).sort(([a], [b]) => a.localeCompare(b))));
      if (seen.has(key)) { if (seen.get(key) !== signature) throw Error("来源唯一编号冲突；保留原证据，不覆盖更正"); continue; }
      seen.set(key, signature);
      const original = amount(event.originalAmount), value = amount(event.amount);
      if (event.currency !== period.currency || !/^[A-Z]{3,5}$/.test(event.originalCurrency || "")) throw Error("事件原币及报告币种未明确");
      if (event.originalCurrency === period.currency) { if (original !== value) throw Error("同币种原币与报告金额不一致"); }
      else {
        if (!evidence(event.fxEvidence) || !Number.isFinite(at(event.fxAt)) || at(event.fxAt) > at(event.firstAvailableAt)) throw Error("跨币种折算缺少有效汇率时点和凭证");
        const rate = amount(event.fxRate);
        if (rate <= 0n) throw Error("汇率必须为正");
        const product = original * rate, rounded = (product < 0n ? -1n : 1n) * (((product < 0n ? -product : product) + SCALE / 2n) / SCALE);
        if (rounded !== value) throw Error("事件折算金额不匹配：采用八位小数、半数远离零舍入");
      }
      if (event.type === "fee" && value < 0n) throw Error("费用用正数记录，拆解时统一扣减");
      if (event.type === "split" && (value !== 0n || typeof event.quantityBefore !== "string" || typeof event.quantityAfter !== "string" || amount(event.quantityBefore) <= 0n || amount(event.quantityAfter) <= 0n)) throw Error("拆分事件须保留前后精确数量且本身不制造损益");
      rows.push({ ...event, key, value });
    }
    for (const row of rows.filter(row => row.includedIn)) {
      const parent = rows.find(other => other.key === row.includedIn);
      if (!["income", "fee"].includes(row.type) || !parent || parent.includedIn || !["price_pnl", "income"].includes(parent.type) || parent.accountId !== row.accountId) throw Error("分红或费用净额关联缺失或跨账户，不能重复计入");
    }
    const transfers = new Map();
    for (const row of rows.filter(row => row.type === "internal_transfer")) {
      if (!row.transferId) throw Error("内部转账缺少配对编号");
      transfers.set(row.transferId, [...(transfers.get(row.transferId) || []), row]);
    }
    for (const pair of transfers.values()) {
      if (pair.length !== 2 || pair[0].accountId === pair[1].accountId || pair[0].originalCurrency !== pair[1].originalCurrency || sum(pair) !== 0n || amount(pair[0].originalAmount) + amount(pair[1].originalAmount) !== 0n) result.gaps.push("内部转账未成对或金额/币种不匹配；不能当作收益");
    }
    const components = Object.fromEntries([...types].map(type => [type, sum(rows.filter(row => row.type === type && !row.includedIn))]));
    const delta = amount(closing.amount) - amount(opening.amount);
    const explained = components.external_flow + components.price_pnl + components.fx_pnl + components.income - components.fee + components.liability + components.coverage + components.correction;
    const residual = delta - explained;
    result.components = Object.fromEntries(Object.entries({ valuationChange: delta, ...components }).map(([key, value]) => [key, decimal(value)]));
    result.unexplained = decimal(residual);
    // Reconcile exactly at the published precision. A discrepancy stays visible;
    // it never becomes inferred price P&L or a hidden tolerance bucket.
    if (residual !== 0n) result.gaps.push("存在未解释差额；不归入价格损益");
    if (period.sourceComplete !== true) result.gaps.push("尚未确认结单、交易与现金流凭证完整");
    if (result.gaps.length) return result;
    result.status = "BALANCED_REFERENCES_ONLY";
    result.investmentPnl = decimal(components.price_pnl + components.fx_pnl + components.income - components.fee);
    if (components.coverage !== 0n || components.correction !== 0n || components.liability !== 0n) { result.gaps.push("覆盖、更正或负债变化需独立复核；暂不发布收益率"); return result; }
    if (!Array.isArray(period.segments) || !period.segments.length || period.segments.length > 1000) { result.gaps.push("缺少现金流时点对应的可靠分段估值；暂不计算 TWR/MWR 与超额收益"); return result; }
    let previous = opening, factor = 1;
    const usedFlows = new Set();
    for (const segment of period.segments) {
      if (at(segment.from) !== at(previous.at) || amount(segment.opening) !== amount(previous.amount) || !Number.isFinite(at(segment.to)) || at(segment.to) <= at(segment.from) || at(segment.to) > end || !evidence(segment.evidence)) throw Error("分段估值断档、时间或金额不连续");
      const flows = rows.filter(row => row.type === "external_flow" && at(row.at) > at(segment.from) && at(row.at) <= at(segment.to));
      if (flows.some(row => at(row.at) !== at(segment.to))) throw Error("段内现金流未在发生时点分段");
      for (const row of flows) usedFlows.add(row.key);
      const capital = amount(segment.opening), terminal = amount(segment.closing) - sum(flows);
      if (capital <= 0n || terminal < 0n) throw Error("分段资本为零/负数或估值无效，收益率不适用");
      factor *= Number(terminal) / Number(capital);
      previous = { at: segment.to, amount: segment.closing };
    }
    if (at(previous.at) !== end || amount(previous.amount) !== amount(closing.amount) || usedFlows.size !== rows.filter(row => row.type === "external_flow").length || !Number.isFinite(factor)) throw Error("分段未覆盖整个周期与全部现金流");
    result.twrPct = (factor - 1) * 100;
    result.gaps.push("MWR 与同口径基准未建立，未计算超额收益；真实凭证仍待人工核验");
    return result;
  } catch (error) {
    result.gaps.push(error.message);
    result.status = "INCOMPLETE"; result.twrPct = null; result.investmentPnl = null;
    return result;
  }
}
