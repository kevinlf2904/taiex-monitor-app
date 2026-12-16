// 共用：高頻 API 回應欄位裁剪（CPU 治理 B）
// 只保留前端實際使用的欄位，移除未定義值與內部／多餘上游欄位，縮小傳輸量與 JSON 序列化成本。

export const QUOTE_FIELDS = new Set([
  "code", "name", "market", "price", "prev", "open", "high", "low", "vol",
  "chg", "chgPct", "time", "date", "dataDate", "sourceTime", "sourceTimeTW",
  "sourceDateTW", "epochMs", "tz", "fetchedAt", "source", "updateMode",
  "dataStatus", "isStale", "expectedDate", "holiday", "isFallback", "bids",
  "asks", "estimated", "delayed", "us", "currency", "session", "ext",
  "extType", "extChg", "extChgPct", "src", "limitUp", "limitDown", "halt",
]);

export const FUTURES_BAR_FIELDS = new Set(["d", "t", "o", "h", "l", "c", "v", "vNa", "s"]);

export function pickFields(obj, allowed) {
  if (!obj || typeof obj !== "object") return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (allowed.has(k)) out[k] = v;
  }
  return out;
}

export function trimQuoteItem(q) {
  return pickFields(q, QUOTE_FIELDS);
}

export function trimFuturesBar(b) {
  return pickFields(b, FUTURES_BAR_FIELDS);
}
