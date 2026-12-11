// 預測市場：Polymarket 公開 API（gamma-api，不需要金鑰）裡會影響股市的賭盤，給 learner/watch.html「大盤 → 預測市場」使用。
// GET /api/poly → { ok, at, events: [{ id, title, url, cat, by, tags, vol, vol24, low, end, markets: [{ q, label, yes, d1, vol }] }] }
// by＝歸類依據 { src: "title"|"tag", kw: 命中的字, tag?: 命中的標籤 }（P1a：畫面顯示「為什麼歸到這一類」）
// low＝24 小時成交低於 LOW_VOL24（交易量低，機率參考性有限；畫面加標記）
// 失敗（全部標籤都抓不到或沒有符合的事件）也快取 FAIL_TTL，避免每次請求都重打 11 次標籤查詢
// tags＝事件全部標籤的名稱（去重、全部保留）：給畫面搜尋用，不影響分類（分類只看 catBy）
// 依標籤抓成交量最大的進行中事件，再用關鍵字分類（聯準會、經濟數據、關稅貿易、地緣政治、美股、加密貨幣…），快取 5 分鐘。
import { errText } from "./_err.js";
const GAMMA = "https://gamma-api.polymarket.com/events";
const TAGS = ["fed-rates", "economy", "finance", "business", "tariffs", "geopolitics", "stocks", "crypto", "china", "taiwan", "politics"];
// [分類, 關鍵字]：第一個符合的分類；都不符合的事件不列（運動、娛樂…）
export const CATS = [
  ["聯準會與利率", /\bfed\b|fomc|interest rate|rate (cut|hike)|powell|federal reserve|bps\b|treasury yield|10-year/i],
  ["經濟數據與衰退", /recession|inflation|\bcpi\b|\bgdp\b|unemployment|jobs report|payroll|nonfarm|economy|pce\b|soft landing|stagflation/i],
  ["關稅與貿易", /tariff|trade (deal|war)|export control|sanction|customs/i],
  ["台海與地緣政治", /taiwan|china|xi jinping|invade|invasion|blockade|ukraine|russia|israel|iran|\bwar\b|ceasefire|nato|north korea|strait/i],
  ["美股與企業", /s&p|nasdaq|dow jones|\bspx\b|stock|nvidia|nvda|tesla|apple|microsoft|tsmc|ipo\b|earnings|market cap|largest company|\bai\b/i],
  ["美國政治與財政", /shutdown|debt ceiling|budget|government|trump|election|congress|senate|president/i],
  // oil、gold 要整個字：不然 "turmoil" 會算成油價、"Goldman Sachs" 會算成黃金
  ["原物料與加密貨幣", /\boil\b|crude|\bgold\b|bitcoin|\bbtc\b|ethereum|\beth\b|opec/i],
];
// 低成交量門檻（美元，24 小時）：已先過濾總成交 ≥ 5 萬，總成交分不出近況；24 小時成交不到 1 萬美元時，
// 幾百到幾千美元的單子就能把機率推動好幾個百分點，價格也可能是幾小時前的成交，參考性有限
export const LOW_VOL24 = 10000;
export const isLowVol = e => !(Number(e?.vol24) >= LOW_VOL24);
// OK_TTL／FAIL_TTL 是伺服器記憶體 TTL；CDN 快取另計（成功回應 s-maxage=300＋stale-while-revalidate=900，既有行為）
export const OK_TTL = 120e3, FAIL_TTL = 30e3;
const J = s => { try { return Array.isArray(s) ? s : JSON.parse(s || "[]"); } catch { return []; } };
export const catOf = t => CATS.find(([, re]) => re.test(t))?.[0] || null;
// 分類＋依據：依分類順序，先看標題、再看各個標籤，第一個命中的就是依據
export function catBy(title, tags = []) {
  for (const [cat, re] of CATS) {
    const m = String(title || "").match(re); if (m) return { cat, by: { src: "title", kw: m[0] } };
    for (const t of tags) { const x = String(t?.label || "").match(re); if (x) return { cat, by: { src: "tag", kw: x[0], tag: String(t.label) } }; }
  }
  return null;
}
export function normEvent(e) {
  const c = catBy(e.title, e.tags || []); if (!c) return null; const { cat, by } = c;
  const markets = (e.markets || []).filter(m => !m.closed && m.active !== false).map(m => { const o = J(m.outcomes), p = J(m.outcomePrices).map(Number), iy = o.findIndex(x => /^yes$/i.test(x));
    const yes = p.length ? (iy >= 0 ? p[iy] : p[0]) : null; return { q: m.question || "", label: m.groupItemTitle || (o.length === 2 && iy >= 0 ? "" : o[0] || ""), yes: Number.isFinite(yes) ? +yes.toFixed(4) : null, d1: Number.isFinite(+m.oneDayPriceChange) ? +(+m.oneDayPriceChange).toFixed(4) : null, vol: +m.volumeNum || +m.volume || 0 }; })
    .filter(m => m.yes != null).sort((a, b) => b.yes - a.yes).slice(0, 8);
  if (!markets.length) return null;
  const tags = [...new Set((Array.isArray(e.tags) ? e.tags : []).map(t => String(t?.label || "").trim()).filter(Boolean))]; // 上游沒有保證標籤數的上限：全部保留，搜尋才不會漏
  return { id: String(e.id), title: e.title || "", url: e.slug ? `https://polymarket.com/event/${e.slug}` : "https://polymarket.com", cat, by, tags, vol: Math.round(+e.volume || 0), vol24: Math.round(+e.volume24hr || 0), low: isLowVol({ vol24: +e.volume24hr || 0 }) /* 用原始值判斷：9999.6 四捨五入成 10000 會漏標 */, end: String(e.endDate || "").slice(0, 10) || null, markets };
}

let memo = null;
export const resetPolyMemo = () => { memo = null; }; // 測試用
export default async function handler(req, res) {
  if (memo && Date.now() - memo.at < (memo.v.ok ? OK_TTL : FAIL_TTL)) { res.setHeader("Cache-Control", memo.v.ok ? "s-maxage=300, stale-while-revalidate=900" : "no-store"); return res.status(200).json(memo.v); }
  const got = await Promise.allSettled(TAGS.map(async t => { const r = await fetch(`${GAMMA}?active=true&closed=false&archived=false&limit=40&order=volume24hr&ascending=false&tag_slug=${t}`, { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; kline-school-learner)" }, signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }));
  const seen = new Set(), events = [];
  for (const g of got) if (g.status === "fulfilled" && Array.isArray(g.value)) for (const e of g.value) { if (seen.has(String(e.id))) continue; seen.add(String(e.id)); const x = normEvent(e); if (x && x.vol >= 50000) events.push(x); }
  if (!events.length) { const v = { ok: false, error: `暫時拿不到 Polymarket 資料（${got.map(g => g.reason && errText(g.reason)).filter(Boolean)[0] || "沒有符合的事件"}）` }; memo = { at: Date.now(), v }; res.setHeader("Cache-Control", "no-store"); return res.status(200).json(v); }
  events.sort((a, b) => b.vol24 - a.vol24);
  const v = { ok: true, at: new Date().toISOString(), source: "Polymarket（gamma-api 公開資料）", events: events.slice(0, 80) };
  memo = { at: Date.now(), v };
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=900");
  return res.status(200).json(v);
}
