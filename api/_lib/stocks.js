// 股票代號與名稱清單：給 learner/watch.html 的搜尋（輸入「台積」也找得到 2330）。
// GET /api/stocks → { ok, list: [["2330", "台積電", "上市", "半導體"], ...] }（第 4 欄是產業別，拿不到時省略）
// 來源：證交所 OpenAPI（上市，含 ETF）、櫃買中心 OpenAPI（上櫃）。清單一天更新一次就夠，快取一天。
// 其中一邊拿不到時仍回 ok: true，用 missingMarkets 標明缺哪個市場，而且只用短快取（stocks、warn、screen 三支同一個格式）。

import { errText } from "./_err.js";
import { companies, getJSON } from "./_tw.js";
// missingMarkets：資料不完整的市場，固定順序的字串陣列 []、["上市"]、["上櫃"] 或 ["上市", "上櫃"]；[] 表示來源都有拿到
export const marketList = missing => ["上市", "上櫃"].filter(m => missing.has(m));
// 缺市場時的 CDN 快取：和 market.js 部分來源失敗時相同，很快就會重抓，不把缺一邊的結果當成完整結果存很久
export const PARTIAL_CACHE = "s-maxage=30, stale-while-revalidate=60";
const clean = s => String(s ?? "").trim();
export function parseTwse(rows) { return (Array.isArray(rows) ? rows : []).map(r => [clean(r.Code), clean(r.Name), "上市"]).filter(([c, n]) => /^\d{4,6}[A-Z]?$/.test(c) && n); }
export function parseTpex(rows) { return (Array.isArray(rows) ? rows : []).map(r => [clean(r.SecuritiesCompanyCode ?? r.Code), clean(r.CompanyName ?? r.Name), "上櫃"]).filter(([c, n]) => /^\d{4,6}[A-Z]?$/.test(c) && n); }

export default async function handler(req, res) {
  const [a, b, info] = await Promise.allSettled([
    getJSON("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL").then(parseTwse),
    getJSON("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes").then(parseTpex),
    companies(),
  ]);
  const seen = new Set(), I = info.value || new Map();
  const list = [...(a.value || []), ...(b.value || [])].filter(([c]) => !seen.has(c) && seen.add(c)).map(r => (I.get(r[0])?.ind ? [...r, I.get(r[0]).ind] : r));
  if (!list.length) return res.status(200).json({ ok: false, error: `拿不到股票清單（${[a.reason && errText(a.reason), b.reason && errText(b.reason)].filter(Boolean).join("；")}）` });
  // 兩個市場都不可能沒有任何一檔股票：拿到空清單和連線失敗一樣算缺
  const missingMarkets = marketList(new Set([!a.value?.length && "上市", !b.value?.length && "上櫃"]));
  res.setHeader("Cache-Control", missingMarkets.length ? PARTIAL_CACHE : "s-maxage=86400, stale-while-revalidate=604800");
  return res.status(200).json({ ok: true, count: list.length, list, missingMarkets });
}
