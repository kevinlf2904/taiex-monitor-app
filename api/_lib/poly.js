// 預測市場：Polymarket 公開 API（gamma-api，不需要金鑰）裡會影響股市的賭盤，給 learner/watch.html「大盤 → 預測市場」使用。
// GET /api/poly → { ok, at, events: [{ id, title, url, cat, by, tags, vol, vol24, low, end, endAt, markets: [{ q, label, yes, d1, vol }], impact }] }
// end＝YYYY-MM-DD（既有日期欄位相容）；endAt＝完整 ISO-8601 UTC 時間（前端換算 Asia/Taipei 結算分組用），無效或缺少為 null
// by＝歸類依據 { src: "title"|"tag", kw: 命中的字, tag?: 命中的標籤 }（P1a：畫面顯示「為什麼歸到這一類」）
// impact＝台股關聯 { dir, channel, level, sectors, stocks } 或 null（P1b：靜態規則對照，無命中不猜）
// low＝24 小時成交低於 LOW_VOL24（交易量低，機率參考性有限；畫面加標記）
// 失敗（全部標籤都抓不到或沒有符合的事件）也快取 FAIL_TTL，避免每次請求都重打 11 次標籤查詢
// tags＝事件全部標籤的名稱（去重、全部保留）：給畫面搜尋用，不影響分類（分類只看 catBy）
// 依標籤抓成交量最大的進行中事件，再用關鍵字分類（聯準會、經濟數據、關稅貿易、地緣政治、美股、加密貨幣…），快取 5 分鐘。
import { errText } from "./_err.js";
export const GAMMA = "https://gamma-api.polymarket.com/events";
export const TAGS = ["fed-rates", "economy", "finance", "business", "tariffs", "geopolitics", "stocks", "crypto", "china", "taiwan", "politics"];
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
// 台股關聯（P1b）：靜態規則對照，依分類＋關鍵字命中方向、影響管道、關聯程度、受惠／承壓產業與概念股；無命中回 null（不猜）
const SECTOR_STOCKS = {
  半導體: [{ code: "2330", name: "台積電" }, { code: "2454", name: "聯發科" }],
  AI: [{ code: "2317", name: "鴻海" }, { code: "2382", name: "廣達" }, { code: "3231", name: "緯創" }],
  "AI 伺服器": [{ code: "2317", name: "鴻海" }, { code: "2382", name: "廣達" }, { code: "3231", name: "緯創" }],
  電子代工: [{ code: "2317", name: "鴻海" }, { code: "2382", name: "廣達" }, { code: "3231", name: "緯創" }],
  軍工: [{ code: "2634", name: "漢翔" }, { code: "8033", name: "雷虎" }],
  航運: [{ code: "2603", name: "長榮" }, { code: "2609", name: "陽明" }],
  塑化: [{ code: "1301", name: "台塑" }],
  金融: [{ code: "2881", name: "富邦金" }, { code: "2882", name: "國泰金" }],
};
const stocksFor = sectors => {
  const seen = new Set(), out = [];
  for (const s of sectors || []) for (const st of SECTOR_STOCKS[s.name] || []) if (!seen.has(st.code)) { seen.add(st.code); out.push({ ...st }); }
  return out;
};
const NEG_CTX = /\b(?:not|will\s+not|cannot|never|no|without|(?:is|are|was|were|has|have|had|do|does|did|wo|ca|should|would|could|must|need|might|sha|ai)n't)\b/i;
const FED_CUT = /\brate cuts?\b|\b(?:cut|lower|reduce|decrease)(?:s|d|ing)?(?:\s+or\s+(?:hike|raise|increase|hold))?\s+(?:the\s+)?(?:interest\s+|fed\s+|policy\s+|federal\s+funds?\s+)?rates?\b|\b(?:interest\s+|fed\s+)?rates?\s+(?:cut|cuts|decrease|reduction)\b|\b\d+\+?\s*bps?\s+(?:cut|decrease|lower)\b|\bdovish\b|\b(?:rate|monetary)\s+easing\b/i;
const FED_HIKE = /\brate hikes?\b|\b(?:hike|raise|increase)(?:s|d|ing)?(?:\s+or\s+(?:cut|lower|decrease|hold))?\s+(?:the\s+)?(?:interest\s+|fed\s+|policy\s+|federal\s+funds?\s+)?rates?\b|\b(?:interest\s+|fed\s+)?rates?\s+(?:hike|hikes|increase)\b|\b\d+\+?\s*bps?\s+(?:hike|increase|raise)\b|\bhawkish\b|\b(?:rate|monetary)\s+tightening\b/i;
const TW_GEO = /\btaiwan\b|strait|cross-strait/i;
const US_AI = /nvidia|\bnvda\b|\btsmc\b|\bai\b|semiconductor/i;
const US_POS = /\bbeats?\b|\b(?:above|over|exceeds?|surpass(?:es)?)\s*\$\d|\b(?:surge|rally|rallies|soar|outperform)(?:s|d|ed|ing)?\b|\b(?:all-time|record|new)\s+high\b|\blargest\s+company\b|\b\$?\d+(?:\.\d+)?\s*trillion\b|\b(?:reach|hit)(?:es|s)?\s*\$\d|\b(?:revenue|earnings|profit|sales)\s+grow(?:th|s)?\b/i;
const US_NEG_BASE = /\bmiss(?:es|ed)?\b|\b(?:below|under)\s*\$\d|\b(?:drop|fall|crash|plunge|slump|decline|tumble)(?:s|ped|ed|ing)?\b|\b(?:cut|slash)(?:s|ting)?\s+(?:guidance|forecast|outlook|orders?|production|revenue|dividend|target)\b|\b(?:delay|postpone)(?:s|ed|ing)?\s+(?:launch|release|shipment|production|delivery|chip|blackwell|rubin)\b/i;
const US_BAN = /\b(?:impose|face|hit\s+with|new|export|chip|sales?|trade)\s+(?:a\s+|an\s+|the\s+)?ban\b|\bban\s+on\b|\bbanned\s+(?:from|in)\b/i;
const US_BAN_AVOID = /\b(?:avoid|exempt|escape|lift|end|remove|overturn|prevent|block|without|no)(?:s|ed|ing)?(?:\s+from)?\s+(?:a\s+|an\s+|the\s+)?(?:(?:export|chip|sales?|trade|us|china|new)\s+)*ban\b/i;
const isUsNeg = t => !NEG_CTX.test(t) && (US_NEG_BASE.test(t) || (US_BAN.test(t) && !US_BAN_AVOID.test(t)));
export const IMPACT = {
  聯準會與利率: [
    { match: t => !NEG_CTX.test(t) && FED_CUT.test(t) && !FED_HIKE.test(t), dir: "正面", level: "高", channel: "降息預期使美元走弱、資金回流，電子股估值受惠，金融利差相對承壓", sectors: [{ name: "半導體", dir: "受惠" }, { name: "AI", dir: "受惠" }, { name: "金融", dir: "承壓" }] },
    { match: t => !NEG_CTX.test(t) && FED_HIKE.test(t) && !FED_CUT.test(t), dir: "負面", level: "高", channel: "升息預期推升美元與美債殖利率，電子股估值承壓，金融利差相對受惠", sectors: [{ name: "半導體", dir: "承壓" }, { name: "AI", dir: "承壓" }, { name: "金融", dir: "受惠" }] },
    { match: /\bfed\b|fomc|interest rate|rate|powell|federal reserve|bps\b|treasury yield|10-year/i, dir: "不明確", level: "高", channel: "聯準會利率路徑牽動美元、美債殖利率與外資動向，方向視決議結果而定", sectors: [] },
  ],
  經濟數據與衰退: [
    { match: /recession|stagflation|contraction|downturn|hard landing|unemployment.*(?:rise|above|spike|surge)/i, dir: "負面", level: "中", channel: "衰退機率升高壓抑出口需求，半導體與航運族群承壓", sectors: [{ name: "半導體", dir: "承壓" }, { name: "航運", dir: "承壓" }] },
    { match: /soft landing|disinflation|inflation.*(?:cool|fall|drop|below|ease|down|under)|(?:cpi|pce).*(?:below|under|cool|fall|drop)/i, dir: "正面", level: "中", channel: "通膨降溫減輕升息壓力，資金偏好回流電子與成長股", sectors: [{ name: "半導體", dir: "受惠" }, { name: "AI", dir: "受惠" }] },
  ],
  關稅與貿易: [
    { match: /trade deal|trade agreement|(?:lift|remove|cut|drop|end)\s+tariffs?|tariff.*(?:pause|delay|exempt|drop|end|deal)/i, dir: "正面", level: "高", channel: "貿易協議或關稅緩和降低供應鏈不確定性，半導體與電子代工受惠", sectors: [{ name: "半導體", dir: "受惠" }, { name: "電子代工", dir: "受惠" }] },
    { match: /tariff|export control|trade war|sanction|customs|\bban\b|restrict/i, dir: "負面", level: "高", channel: "加徵關稅與出口管制推升供應鏈成本，半導體與電子代工承壓", sectors: [{ name: "半導體", dir: "承壓" }, { name: "電子代工", dir: "承壓" }] },
  ],
  台海與地緣政治: [
    { match: /ceasefire|peace deal|peace talk|truce|de-?escalat|end.*war/i, dir: "正面", level: t => (TW_GEO.test(t) ? "高" : "中"), channel: t => (TW_GEO.test(t) ? "台海局勢緩和有助降低地緣風險溢價與外資避險賣壓" : "地緣衝突緩和有助全球風險偏好回升"), sectors: [{ name: "全市場", dir: "受惠" }] },
    { match: /invad|invasion|blockade|\bwar\b|conflict|strike|attack|military|escalat|clash|seize/i, dir: "負面", level: t => (TW_GEO.test(t) ? "高" : "中"), channel: t => (TW_GEO.test(t) ? "台海衝突或封鎖風險衝擊全市場與外資持股，軍工族群相對受惠" : "地緣衝突升溫壓抑市場風險偏好，軍工族群相對受惠"), sectors: [{ name: "全市場", dir: "承壓" }, { name: "軍工", dir: "受惠" }] },
  ],
  美股與企業: [
    { match: t => !NEG_CTX.test(t) && US_AI.test(t) && US_POS.test(t) && !isUsNeg(t), dir: "正面", level: "中", channel: "美股 AI 與半導體龍頭表現強勁，帶動台股半導體與 AI 伺服器供應鏈", sectors: [{ name: "半導體", dir: "受惠" }, { name: "AI 伺服器", dir: "受惠" }] },
    { match: t => US_AI.test(t) && isUsNeg(t) && !US_POS.test(t), dir: "負面", level: "中", channel: "美股 AI 與半導體龍頭承壓，連帶影響台股半導體與 AI 伺服器供應鏈", sectors: [{ name: "半導體", dir: "承壓" }, { name: "AI 伺服器", dir: "承壓" }] },
    { match: /s&p|nasdaq|dow jones|\bspx\b|stock|nvidia|nvda|tesla|apple|microsoft|tsmc|ipo\b|earnings|market cap|largest company|\bai\b/i, dir: "不明確", level: "中", channel: "美股大盤與科技權值動向影響台股供應鏈與外資情緒，方向視結果而定", sectors: [] },
  ],
  美國政治與財政: [
    { match: /shutdown|debt ceiling|default/i, dir: "負面", level: "中", channel: "美國政府關門或債務上限爭議推升波動，風險偏好下降", sectors: [{ name: "全市場", dir: "承壓" }] },
    { match: /election|president|senate|congress|midterm|primary|nominee|vote|trump/i, dir: "不明確", level: "中", channel: "美國選舉結果牽動後續財政與關稅方向，對台股影響尚待明朗", sectors: [] },
  ],
  原物料與加密貨幣: [
    { match: /(?:\boil\b|crude|opec).*(?:above|over|hit|reach|surge|rise|high|\$)|(?:above|over|rise|surge).*(?:\boil\b|crude)/i, dir: "負面", level: "低", channel: "油價上漲推升運輸與原料成本，能源受惠、航運與塑化承壓", sectors: [{ name: "能源", dir: "受惠" }, { name: "航運", dir: "承壓" }, { name: "塑化", dir: "承壓" }] },
    { match: /\bgold\b.*(?:above|over|hit|reach|surge|rise|high|record|\$)|(?:above|over|rise|surge).*\bgold\b/i, dir: "負面", level: "低", channel: "黃金走強反映市場避險情緒升溫，對股市風險偏好偏保守", sectors: [] },
    { match: /bitcoin|\bbtc\b|ethereum|\beth\b|crypto/i, dir: "不明確", level: "低", channel: "加密貨幣主要反映全球風險胃納，與台股直接關聯度低", sectors: [] },
  ],
};
export function impactOf(title, cat, tags = []) {
  const rules = IMPACT[cat];
  if (!rules) return null;
  const txt = [title, ...(Array.isArray(tags) ? tags.map(t => (typeof t === "string" ? t : t?.label)) : [])].filter(Boolean).join(" ");
  if (!txt) return null;
  for (const r of rules) {
    const ok = typeof r.match === "function" ? r.match(txt) : r.match.test(txt);
    if (!ok) continue;
    const sectors = (r.sectors || []).map(s => ({ ...s }));
    return {
      dir: r.dir,
      channel: typeof r.channel === "function" ? r.channel(txt) : r.channel,
      level: typeof r.level === "function" ? r.level(txt) : r.level,
      sectors,
      stocks: stocksFor(sectors),
    };
  }
  return null;
}
export function polyEventUrl(slug) {
  const s = String(slug ?? "").trim();
  if (!s || s === "." || s === ".." || s.includes("..") || !/^[a-zA-Z0-9._~-]+$/.test(s)) {
    return "https://polymarket.com";
  }
  return `https://polymarket.com/event/${encodeURIComponent(s)}`;
}
export function normEndAt(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
export function normEvent(e) {
  const c = catBy(e.title, e.tags || []); if (!c) return null; const { cat, by } = c;
  const markets = (e.markets || []).filter(m => !m.closed && m.active !== false).map(m => {
    const o = J(m.outcomes), p = J(m.outcomePrices).map(Number), iy = o.findIndex(x => /^yes$/i.test(x));
    const yes = p.length ? (iy >= 0 ? p[iy] : p[0]) : null;
    const mid = m.id != null && String(m.id).trim() !== "" ? String(m.id).trim()
      : (m.conditionId != null && String(m.conditionId).trim() !== "" ? String(m.conditionId).trim() : null);
    const d1Raw = m.oneDayPriceChange;
    const d1Num = typeof d1Raw === "number" ? d1Raw : (typeof d1Raw === "string" && d1Raw.trim() !== "" ? Number(d1Raw) : NaN);
    return { ...(mid ? { id: mid } : {}), q: m.question || "", label: m.groupItemTitle || (o.length === 2 && iy >= 0 ? "" : o[0] || ""), yes: Number.isFinite(yes) ? +yes.toFixed(4) : null, d1: Number.isFinite(d1Num) ? +d1Num.toFixed(4) : null, vol: +m.volumeNum || +m.volume || 0 };
  })
    .filter(m => m.yes != null).sort((a, b) => b.yes - a.yes).slice(0, 8);
  if (!markets.length) return null;
  const tags = [...new Set((Array.isArray(e.tags) ? e.tags : []).map(t => String(t?.label || "").trim()).filter(Boolean))]; // 上游沒有保證標籤數的上限：全部保留，搜尋才不會漏
  return { id: String(e.id), title: e.title || "", url: polyEventUrl(e.slug), cat, by, tags, vol: Math.round(+e.volume || 0), vol24: Math.round(+e.volume24hr || 0), low: isLowVol({ vol24: +e.volume24hr || 0 }) /* 用原始值判斷：9999.6 四捨五入成 10000 會漏標 */, end: String(e.endDate || "").slice(0, 10) || null, endAt: normEndAt(e.endDate), markets, impact: impactOf(e.title, cat, tags) };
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
