// 預測市場標題翻譯排程（方案 D+A）：
// 每日從 Polymarket（gamma-api 公開 API）抓進行中的股市相關事件，讀取 learner/data/poly-zh.json 快取，
// 只翻譯「新增」或「標題 hash 變更」的事件（每批 20–40 則，詞彙表進 prompt、嚴格 JSON schema {id, zh}），
// 經數字／日期、方向詞、否定詞自動檢查通過才寫入；檢查不過該筆略過（前端 fallback 英文），不擋整批。
// 排程見 .github/workflows/poly-translate.yml。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GAMMA, TAGS, normEvent } from "../api/_lib/poly.js";
import { geminiJSON } from "../api/_lib/podcast.js";

const OUT = fileURLToPath(new URL("../learner/data/poly-zh.json", import.meta.url));
export const BATCH_MIN = 20;
export const BATCH_MAX = 40;
export const DEFAULT_BATCH_SIZE = 30;
export const MIN_FETCH_COMPLETENESS = 0.7;
const KEEP_DAYS = 30;
const MAX_ITEMS = 500;

// 詞彙表（方案 A）：直接注入 prompt 約束，不做後處理字串替換、不做半翻譯 fallback
export const GLOSSARY = Object.freeze([
  ["Fed / Federal Reserve", "聯準會"],
  ["FOMC", "FOMC"],
  ["Powell / Jerome Powell", "鮑爾"],
  ["Nvidia / NVDA", "輝達"],
  ["TSMC", "台積電"],
  ["Apple", "蘋果"],
  ["Tesla", "特斯拉"],
  ["Microsoft", "微軟"],
  ["Bitcoin / BTC", "比特幣"],
  ["Ethereum / ETH", "以太幣"],
  ["Trump / Donald Trump", "川普"],
  ["Xi Jinping", "習近平"],
  ["Taiwan", "台灣"],
  ["China", "中國"],
  ["ETF", "ETF（保留英文不翻）"],
  ["CPI / GDP / PCE / IPO", "保留英文縮寫不翻"],
  ["S&P 500", "標普 500"],
  ["Nasdaq", "那斯達克"],
  ["bps", "個基點（或 bps）"],
  ["rate cut", "降息"],
  ["rate hike", "升息"],
  ["recession", "經濟衰退"],
  ["tariff / tariffs", "關稅"],
]);

// Gemini structured output JSON schema：嚴格輸出 [{ id, zh }]
export const RESPONSE_SCHEMA = Object.freeze({
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      id: { type: "STRING" },
      zh: { type: "STRING" },
    },
    required: ["id", "zh"],
  },
});

// 標題正規化後取 SHA-256 前 16 碼 hex 當快取雜湊
export function titleHash(title) {
  const norm = String(title ?? "").trim().replace(/\s+/g, " ");
  return createHash("sha256").update(norm).digest("hex").slice(0, 16);
}

// 分批（預設 30 則，落在 20–40 區間）
export function chunkItems(list, size = DEFAULT_BATCH_SIZE) {
  const n = Math.max(1, Math.floor(Number(size) || DEFAULT_BATCH_SIZE));
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

// 篩出需要翻譯的事件：快取無該 id，或標題 hash 變更，或舊譯文為空
export function selectPending(events, cache) {
  const items = cache?.items && typeof cache.items === "object" ? cache.items : {};
  const hit = [], pending = [];
  for (const e of events || []) {
    const id = String(e?.id ?? "").trim();
    const title = String(e?.title ?? "").trim();
    if (!id || !title) continue;
    const hash = titleHash(title);
    const prev = items[id];
    if (prev && prev.hash === hash && (!prev.source_title || prev.source_title === title) && typeof prev.zh === "string" && prev.zh.trim()) {
      hit.push({ id, title, hash, entry: prev });
    } else {
      pending.push({ id, title, hash });
    }
  }
  return { hit, pending };
}

export function buildPrompt(batch, glossary = GLOSSARY) {
  const glossLines = glossary.map(([en, zh]) => `- ${en} → ${zh}`).join("\n");
  const inputJson = JSON.stringify(batch.map(x => ({ id: x.id, title: x.title })));
  return `你是台灣財經媒體的專業翻譯編輯。請將以下 Polymarket 預測市場事件標題（英文）翻譯為自然、精確的繁體中文（台灣財經用語）。

【詞彙表（必須遵守）】
${glossLines}

【嚴格規則】
1. 忠實呈現原意，不可增刪事實、不可編造數字或時間。
2. 保留所有數字、年份、金額、百分比與日期（年份與日期請使用阿拉伯數字，例如「2026 年」「10 月 29 日」「25 個基點」「100,000 美元」）。
3. 絕對不可翻轉方向詞：above/over/rise/hike 必須譯為高於／超過／上漲／升息；below/under/fall/cut 必須譯為低於／跌破／下跌／降息。
4. 絕對不可翻轉否定詞：not/won't/never/no/without/fail to 等否定含義必須在中文明確保留（如「不會」「未」「不」「沒有」），不可譯成肯定句。
5. 只輸出 JSON 陣列，每筆包含 {"id":"原 id","zh":"繁體中文標題"}，不可包含 HTML 標籤或額外說明文字。

【待翻譯清單】
${inputJson}`;
}

export function parseResponse(text) {
  let s = String(text || "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  const a = s.indexOf("["), b = s.lastIndexOf("]");
  if (a < 0 || b < a) return [];
  let arr;
  try { arr = JSON.parse(s.slice(a, b + 1)); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  return arr
    .filter(x => x && (typeof x.id === "string" || typeof x.id === "number") && typeof x.zh === "string")
    .map(x => ({ id: String(x.id).trim(), zh: x.zh.replace(/\s+/g, " ").trim() }))
    .filter(x => x.id && x.zh);
}

// ---------- 自動品質檢查（檢查不過該筆不寫入，前端 fallback 英文） ----------
const MONTHS = [
  [/\bjan(?:uary)?\b/i, 1, "一"],
  [/\bfeb(?:ruary)?\b/i, 2, "二"],
  [/\bmar(?:ch)?\b/i, 3, "三"],
  [/\bapr(?:il)?\b/i, 4, "四"],
  [/\bmay\b/i, 5, "五"],
  [/\bjun(?:e)?\b/i, 6, "六"],
  [/\bjul(?:y)?\b/i, 7, "七"],
  [/\baug(?:ust)?\b/i, 8, "八"],
  [/\bsep(?:t(?:ember)?)?\b/i, 9, "九"],
  [/\boct(?:ober)?\b/i, 10, "十"],
  [/\bnov(?:ember)?\b/i, 11, "十一"],
  [/\bdec(?:ember)?\b/i, 12, "十二"],
];

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function numInZh(zhNoComma, rawVal, unit) {
  const valStr = rawVal.replace(/,/g, "");
  const num = Number(valStr);
  if (!Number.isFinite(num)) return true;
  // 直接數字出現（去掉千分位比對，避免前後黏到別的數字）
  const directRe = new RegExp(`(?<!\\d)${escapeRe(valStr)}(?!\\d)`);
  if (directRe.test(zhNoComma)) return true;
  // 去掉尾端多餘 0（例如 2.50 -> 2.5）
  const compact = String(num);
  if (compact !== valStr && new RegExp(`(?<!\\d)${escapeRe(compact)}(?!\\d)`).test(zhNoComma)) return true;
  // 常見中文大數換算：100000 -> 10萬、100k -> 10萬／100千、5000 -> 5千
  const u = (unit || "").toLowerCase();
  const candidates = [];
  if (u === "k") {
    if (num * 1000 >= 10000) candidates.push(`${+(num / 10).toFixed(4)}萬`);
    candidates.push(`${num}千`, `${num * 1000}`);
  } else if (u === "m") {
    candidates.push(`${num}百萬`, `${+(num * 100).toFixed(4)}萬`);
    if (num >= 10) candidates.push(`${+(num / 100).toFixed(4)}億`);
  } else if (u === "b") {
    candidates.push(`${+(num * 10).toFixed(4)}億`, `${num}十億`);
  } else if (u === "t") {
    candidates.push(`${num}兆`);
  } else if (num >= 10000 && num % 1000 === 0) {
    candidates.push(`${+(num / 10000).toFixed(4)}萬`);
    if (num >= 1e8) candidates.push(`${+(num / 1e8).toFixed(4)}億`);
  }
  const compactZh = zhNoComma.replace(/\s+/g, "");
  return candidates.some(c => compactZh.includes(c));
}

export function checkNumbersAndDates(en, zh) {
  const sEn = String(en || ""), sZh = String(zh || "");
  const zhNoComma = sZh.replace(/(?<=\d),(?=\d)/g, "");

  // 1. 年份雙向檢查：原文有的 4 位數年份譯文必有；譯文不能憑空冒出不同年份
  const enYears = [...new Set([...sEn.matchAll(/\b((?:19|20)\d{2})\b/g)].map(m => m[1]))];
  const zhYears = [...new Set([...zhNoComma.matchAll(/(?<!\d)((?:19|20)\d{2})(?!\d)/g)].map(m => m[1]))];
  for (const y of enYears) {
    if (!zhYears.includes(y)) return { ok: false, reason: `缺少或竄改年份 ${y}` };
  }
  for (const y of zhYears) {
    if (!enYears.includes(y)) return { ok: false, reason: `多出原文未出現的年份 ${y}` };
  }

  // 2. 數值檢查：原文每個數值（含可選 k/m/b/t 單位）在譯文都能對上
  const numRe = /(?<![A-Za-z0-9])\$?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|m|b|t)?(?![A-Za-z0-9])/gi;
  for (const m of sEn.matchAll(numRe)) {
    const rawVal = m[1], unit = m[2] || "";
    if (!numInZh(zhNoComma, rawVal, unit)) {
      return { ok: false, reason: `數值不一致：${m[0].trim()}` };
    }
  }

  // 3. 英文月份檢查：原文指名月份時，譯文須有對應月份
  for (const [re, num, cn] of MONTHS) {
    if (!re.test(sEn)) continue;
    const mRe = new RegExp(`(?:(?<!\\d)0?${num}\\s*月|${cn}月)`);
    if (!mRe.test(sZh)) return { ok: false, reason: `缺少或竄改月份 ${num} 月` };
  }

  return { ok: true };
}

const OVER_NUM = String.raw`over(?=\s+(?:[$€£¥]\s*)?\d)`;
const UNDER_NUM = String.raw`under(?=\s+(?:[$€£¥]\s*)?\d)`;
const EN_HIKE = /\b(?:rate\s+hikes?|(?:hike|raise|increase)(?:s|d|ing)?\s+(?:the\s+)?(?:interest\s+|fed\s+)?rates?)\b/i;
const EN_CUT = /\b(?:rate\s+cuts?|(?:cut|lower|decrease)(?:s|d|ing)?\s+(?:the\s+)?(?:interest\s+|fed\s+)?rates?)\b/i;
const EN_UP = new RegExp(String.raw`\b(?:above|${OVER_NUM}|exceeds?|surpass(?:es)?|higher\s+than|more\s+than|at\s+least|rise|rises|rising|surge|soar|rally|gain(?:s|ed|ing)?|increas(?:e|es|ed|ing)|record\s+highs?|(?:reach|hit)(?:es|ed|ing)?(?!\s+(?:a\s+|an\s+|new\s+)?(?:record\s+)?lows?\b))\b`, "i");
const EN_DOWN = new RegExp(String.raw`\b(?:below|${UNDER_NUM}|less\s+than|lower\s+than|at\s+most|fall|falls|falling|drop|drops|decline|plunge|crash|los(?:e|es|ing)|lost|decreas(?:e|es|ed|ing)|record\s+lows?)\b`, "i");
const EN_ABOVE = new RegExp(String.raw`\b(?:above|${OVER_NUM}|exceeds?|surpass(?:es)?|higher\s+than|more\s+than|at\s+least)\b`, "i");
const EN_BELOW = new RegExp(String.raw`\b(?:below|${UNDER_NUM}|less\s+than|lower\s+than|at\s+most)\b`, "i");

const ZH_UP = /高於|超過|突破|以上|上漲|大漲|上升|攀升|飆升|升息|調升|加息|調高|達到|觸及|攻上|站上|創(?:下)?新高|新高|增加|成長|獲利|走高|上揚/;
const ZH_DOWN = /低於|跌破|不到|以下|下跌|大跌|下降|下滑|暴跌|降息|調降|減息|調低|創(?:下)?新低|新低|減少|流失|虧損|跌至|走低|縮水/;
const ZH_ABOVE = /高於|超過|以上|突破/;
const ZH_BELOW = /低於|跌破|以下|不到/;

const BI_PAIRS = [
  [/\b(?:rise|rises|rising|up|higher|above|over|hike|hikes|raise|raises|increase|increases|gain|gains)\s+(?:or|\/)\s+(?:fall|falls|falling|down|lower|below|under|cut|cuts|decrease|decreases|lose|loses)\b/i, "up-first"],
  [/\b(?:fall|falls|falling|down|lower|below|under|cut|cuts|decrease|decreases|lose|loses)\s+(?:or|\/)\s+(?:rise|rises|rising|up|higher|above|over|hike|hikes|raise|raises|increase|increases|gain|gains)\b/i, "down-first"],
];

export function checkDirection(en, zh) {
  const sEn = String(en || ""), sZh = String(zh || "");

  // 1. 雙向句檢查（例如 rise or fall、cut or hike）：必須同時保留兩個方向且順序不可對調
  let biOrder = null;
  for (const [re, order] of BI_PAIRS) {
    if (re.test(sEn)) { biOrder = order; break; }
  }
  const enHike = EN_HIKE.test(sEn), enCut = EN_CUT.test(sEn);
  const enAbove = EN_ABOVE.test(sEn), enBelow = EN_BELOW.test(sEn);
  const enUp = EN_UP.test(sEn), enDown = EN_DOWN.test(sEn);
  const isBidir = Boolean(biOrder) || (enHike && enCut) || (enAbove && enBelow) || (enUp && enDown);

  if (isBidir) {
    const upIdx = sZh.search(ZH_UP);
    const downIdx = sZh.search(ZH_DOWN);
    if (upIdx < 0 || downIdx < 0) {
      return { ok: false, reason: "雙向句遺失其中一個方向" };
    }
    if (biOrder === "up-first" && downIdx < upIdx) {
      return { ok: false, reason: "雙向方向順序對調（應先正向後負向）" };
    }
    if (biOrder === "down-first" && upIdx < downIdx) {
      return { ok: false, reason: "雙向方向順序對調（應先負向後正向）" };
    }
    return { ok: true };
  }

  // 2. 單向「升息 vs 降息」不可顛倒
  if (enHike && /降息|減息/.test(sZh)) return { ok: false, reason: "方向翻轉：原文升息卻譯為降息" };
  if (enCut && /升息|加息/.test(sZh)) return { ok: false, reason: "方向翻轉：原文降息卻譯為升息" };

  // 3. 單向「above/over vs below/under」不可顛倒
  if (enAbove && ZH_BELOW.test(sZh) && !ZH_ABOVE.test(sZh)) {
    return { ok: false, reason: "方向翻轉：原文高於／以上卻譯為低於／以下" };
  }
  if (enBelow && ZH_ABOVE.test(sZh) && !ZH_BELOW.test(sZh)) {
    return { ok: false, reason: "方向翻轉：原文低於／以下卻譯為高於／以上" };
  }

  // 4. 一般單向漲跌不可顛倒
  if (enUp && ZH_DOWN.test(sZh) && !ZH_UP.test(sZh)) {
    return { ok: false, reason: "方向翻轉：原文正向／上升卻譯為下降" };
  }
  if (enDown && ZH_UP.test(sZh) && !ZH_DOWN.test(sZh)) {
    return { ok: false, reason: "方向翻轉：原文負向／下降卻譯為上升" };
  }

  return { ok: true };
}

const EN_NEG = /\b(?:not|won't|will\s+not|cannot|can't|never|without|fail\s+to|fails\s+to|doesn't|don't|didn't|isn't|aren't|wouldn't|shouldn't|couldn't|no\s+(?:rate|cut|hike|deal|recession|change|agreement|ceasefire|invasion|shutdown|longer|new|more))\b/i;
// 排除語氣詞／雙重否定／不表示否定動作的常見片語（如「不確定」「不一定」「不得不」）
const ZH_NEG_NOISE = /不確定|不知道|不清楚|不一定|不論|不管|不僅|不只|不但|不幸|不妨|不時|不斷|不無|不可避免|不得不|無庸置疑|毫無疑問|無疑/g;
// 英文否定對象與對應中文核心動作詞（未對應到核心動作詞視為作用範圍不明，拒絕寫入）
const EN_TO_ZH_NEG_ACTIONS = [
  [/\b(?:rate\s+cuts?|cuts?|cutting|lower(?:s|ed|ing)?)\b/i, /(?:降息|減息|調降|下調|降低|削減)/],
  [/\b(?:rate\s+hikes?|hikes?|hiking|raise[sd]?|raising)\b/i, /(?:升息|加息|調升|調高|提高)/],
  [/\b(?:changes?|changing|changed)\b/i, /(?:變動|改變|調整)/],
  [/\brecession\b/i, /(?:經濟衰退|衰退)/],
  [new RegExp(String.raw`\b(?:reach(?:es|ed|ing)?|hit(?:s|ting)?|exceed(?:s|ed|ing)?|surpass(?:es|ed|ing)?|break(?:s|ing)?|above|${OVER_NUM})\b`, "i"), /(?:達到|觸及|突破|超過|高於|攻上|站上|創(?:下)?新高)/],
  [new RegExp(String.raw`\b(?:below|${UNDER_NUM}|fall(?:s|ing)?|fell|drop(?:s|ped|ping)?|los[et]|losing|declin(?:e|es|ed|ing)|plunge|crash)\b`, "i"), /(?:低於|跌破|下跌|跌至|減少|流失|虧損|創(?:下)?新低)/],
  [/\b(?:ris[en]|rising|rose|gain(?:s|ed|ing)?|increas(?:e|es|ed|ing)|surge|soar|rally)\b/i, /(?:上漲|上升|攀升|飆升|增加|成長|獲利|走高|上揚)/],
  [/\b(?:deal|agreement)\b/i, /(?:協議|共識|達成)/],
  [/\bceasefire\b/i, /停火/],
  [/\b(?:invasion|invade[sd]?)\b/i, /(?:入侵|侵略|出兵)/],
  [/\bshutdown\b/i, /(?:關門|停擺)/],
  [/\bdefault(?:s|ed|ing)?\b/i, /違約/],
  [/\b(?:bankrupt(?:cy)?)\b/i, /破產/],
  [/\b(?:ban(?:s|ned|ning)?)\b/i, /(?:禁止|封殺|禁令)/],
  [/\b(?:approv(?:e|es|ed|ing)|pass(?:es|ed|ing)?|sign(?:s|ed|ing)?)\b/i, /(?:批准|通過|簽署|核准)/],
  [/\b(?:launch(?:es|ed|ing)?|releas(?:e|es|ed|ing)|announc(?:e|es|ed|ing))\b/i, /(?:推出|發布|發表|宣布|公布)/],
  [/\bresign(?:s|ed|ing)?\b/i, /(?:辭職|下台)/],
  [/\b(?:win(?:s|ning)?|won)\b/i, /(?:勝選|當選|贏得|獲勝)/],
  [/\btariffs?\b/i, /(?:關稅|課徵|加徵|開徵)/],
  [/\benter(?:s|ed|ing)?\b/i, /(?:陷入|進入|加入)/],
  [/\b(?:pause|halt|suspend)\b/i, /(?:暫停|中止|停止)/],
  [/\bIPOs?\b/i, /(?:IPO|上市|掛牌|公開發行|首次公開募股)/],
  [/\b(?:be|become[sd]?|becoming)\b/i, /(?:是|為|成為|擔任|屬於|處於|位於|存在|有)/],
  [/\bremain(?:s|ed|ing)?\b/i, /(?:維持|保持|留任|仍是|仍為|繼續|依然|停留)/],
  [/\b(?:run|runs|running|ran)\b/i, /(?:參選|競選|角逐|連任|運作|執行|經營|運行)/],
  [/\b(?:happen(?:s|ed|ing)?|occur(?:s|red|ring)?)\b/i, /(?:發生|出現|成真)/],
  [/\b(?:buy|buys|buying|bought|acquir(?:e|es|ed|ing)|sell(?:s|ing)?|sold)\b/i, /(?:買入|買進|購買|收購|併購|賣出|出售|拋售)/],
  [/\b(?:hold(?:s|ing)?|held|keep(?:s|ing)?|kept)\b/i, /(?:持有|維持|保持|保留|舉行|召開)/],
  [/\b(?:meet(?:s|ing)?|met)\b/i, /(?:會面|見面|召開|舉行|達到|符合)/],
];
const ZH_NEG_MARKERS = /(?:不會|不曾|不再|尚未|並未|沒有|沒|未|無|非|別|免|不(?![會曾再]))/g;
// 否定詞與核心動作詞之間若夾著態度／影響動詞（例如「不會影響降息」「不看好降息」），不算否定該核心動作
const INTERVENING_NON_TARGET = /影響|干預|妨礙|阻礙|看好|看壞|認為|覺得|預期|保證|擔心|懷疑|確定|清楚|知道|表示|代表|意味|等於|否認|反對|排除/;

export function checkNegation(en, zh) {
  const sEn = String(en || ""), sZh = String(zh || "");
  if (!EN_NEG.test(sEn)) return { ok: true };
  const targetActions = EN_TO_ZH_NEG_ACTIONS.filter(([re]) => re.test(sEn)).map(([, zhRe]) => zhRe);
  if (!targetActions.length) {
    return { ok: false, reason: "否定作用範圍不明：無法對應原文核心動作詞" };
  }
  const cleaned = sZh.replace(ZH_NEG_NOISE, "");
  const clauses = cleaned.split(/[？?。！!；;，,\n]+/).map(c => c.trim()).filter(Boolean);
  const isNoChange = /\b(?:not|never|without|won't|will\s+not|doesn't|don't|didn't|isn't|aren't|wouldn't|shouldn't|couldn't|cannot|can't)\s+(?:[\w-]+\s+){0,2}chang(?:e|es|ed|ing)\b|\bno\s+(?:[\w-]+\s+){0,2}changes?\b/i.test(sEn);
  const hasScopedNeg = clauses.some(c => {
    if (isNoChange && /(?:維持不變|按兵不動)/.test(c)) return true;
    for (const m of c.matchAll(ZH_NEG_MARKERS)) {
      const after = c.slice(m.index + m[0].length);
      for (const actRe of targetActions) {
        const hit = after.match(actRe);
        if (!hit) continue;
        const between = after.slice(0, hit.index);
        if (between.length <= 26 && !INTERVENING_NON_TARGET.test(between)) return true;
      }
    }
    return false;
  });
  if (!hasScopedNeg) {
    return { ok: false, reason: "否定詞遺失或作用範圍不明：否定詞後未出現對應核心動作詞" };
  }
  return { ok: true };
}

export function validateTranslation(en, zh) {
  const s = String(zh ?? "").trim();
  if (s.length < 2 || s.length > 240) return { ok: false, reason: "譯文長度異常" };
  if (!/[\u4e00-\u9fff]/.test(s)) return { ok: false, reason: "譯文不含中文字元" };
  if (/<\/?[a-z][^>]*>/i.test(s)) return { ok: false, reason: "譯文含 HTML 標籤" };
  const c1 = checkNumbersAndDates(en, s); if (!c1.ok) return c1;
  const c2 = checkDirection(en, s); if (!c2.ok) return c2;
  const c3 = checkNegation(en, s); if (!c3.ok) return c3;
  return { ok: true };
}

// ---------- 抓事件（沿用 api/_lib/poly.js 的 TAGS 與 normEvent） ----------
export async function fetchEvents({ fetchImpl = fetch } = {}) {
  const got = await Promise.allSettled(
    TAGS.map(async t => {
      const r = await fetchImpl(
        `${GAMMA}?active=true&closed=false&archived=false&limit=40&order=volume24hr&ascending=false&tag_slug=${t}`,
        { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; kline-school-learner)" }, signal: AbortSignal.timeout(12000) }
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
  );
  const seen = new Set(), events = [];
  let okCount = 0, failCount = 0;
  for (const g of got) {
    if (g.status !== "fulfilled" || !Array.isArray(g.value)) {
      failCount++;
      continue;
    }
    okCount++;
    for (const e of g.value) {
      if (seen.has(String(e.id))) continue;
      seen.add(String(e.id));
      const x = normEvent(e);
      if (x && x.vol >= 50000) events.push(x);
    }
  }
  events.sort((a, b) => b.vol24 - a.vol24);
  return { events: events.slice(0, 80), okCount, failCount, totalTags: TAGS.length };
}

export function isFetchComplete({ okCount = 0, totalTags = 0 } = {}, minRatio = MIN_FETCH_COMPLETENESS) {
  return totalTags > 0 && okCount / totalTags >= minRatio;
}

export async function callGeminiBatch(batch, key, { deadline = Date.now() + 90000, geminiJSONImpl = geminiJSON } = {}) {
  const prompt = buildPrompt(batch);
  const r = await geminiJSONImpl(
    [{ text: prompt }],
    key,
    deadline,
    { responseSchema: RESPONSE_SCHEMA, temperature: 0.1 }
  );
  return { rows: parseResponse(r.text), model: r.model || "gemini" };
}

// 核心翻譯管線（可完整單元測試，不連外）
export async function translateEvents(
  events,
  cache,
  { translateBatch, batchSize = DEFAULT_BATCH_SIZE, now = new Date().toISOString(), keepDays = KEEP_DAYS, maxItems = MAX_ITEMS, log = () => {} } = {}
) {
  const prevItems = cache?.items && typeof cache.items === "object" ? cache.items : {};
  const { hit, pending } = selectPending(events, cache);
  const nextItems = {};

  // 先保留目前事件的快取命中項（補齊 source_title 供前端比對）
  for (const h of hit) {
    nextItems[h.id] = h.entry.source_title === h.title ? h.entry : { ...h.entry, source_title: h.title };
  }

  // 逐批翻譯新增或 hash 變更的事件
  const batches = chunkItems(pending, batchSize);
  let translated = 0, rejected = 0, batchErrors = 0;
  for (const batch of batches) {
    const byId = new Map(batch.map(x => [x.id, x]));
    let res;
    try {
      res = await translateBatch(batch);
    } catch (e) {
      batchErrors++;
      log(`::warning::批次翻譯失敗（${batch.length} 則）：${e?.message || e}`);
      continue;
    }
    const rows = Array.isArray(res?.rows) ? res.rows : [];
    const model = String(res?.model || "unknown");
    for (const row of rows) {
      const target = byId.get(String(row.id));
      if (!target) continue;
      const check = validateTranslation(target.title, row.zh);
      if (!check.ok) {
        rejected++;
        log(`::warning::翻譯檢查未過（id=${target.id}，${check.reason}）：${target.title} -> ${row.zh}`);
        continue;
      }
      nextItems[target.id] = {
        id: target.id,
        hash: target.hash,
        source_title: target.title,
        zh: String(row.zh).trim(),
        translated_at: now,
        model,
      };
      translated++;
      byId.delete(target.id);
    }
  }

  // 保留尚未在本次前 80 出現、但仍在保留期內的舊快取（避免短暫掉出前 80 隔天又重翻）
  // 注意：若本次事件 hash 已變更但翻譯失敗，不可沿用舊譯文
  const currentIds = new Set((events || []).map(e => String(e?.id ?? "").trim()).filter(Boolean));
  const nowMs = Date.parse(now) || Date.now();
  const cutoff = nowMs - keepDays * 86400e3;
  const carry = [];
  for (const [id, entry] of Object.entries(prevItems)) {
    if (currentIds.has(id) || nextItems[id]) continue;
    const t = Date.parse(entry?.translated_at || "");
    if (Number.isFinite(t) && t >= cutoff && typeof entry?.zh === "string" && entry.zh.trim()) {
      carry.push([id, entry, t]);
    }
  }
  carry.sort((a, b) => b[2] - a[2]);
  for (const [id, entry] of carry) {
    if (Object.keys(nextItems).length >= maxItems) break;
    nextItems[id] = entry;
  }

  return {
    data: { updated: now, items: nextItems },
    stats: { total: events.length, hit: hit.length, pending: pending.length, batches: batches.length, translated, rejected, batchErrors },
  };
}

// push 前合併遠端與本機 poly-zh.json：保留雙方新增與較新 translated_at 的紀錄，並套用保留期與上限修剪
export function mergeCacheData(remoteData, localData, { now, keepDays = KEEP_DAYS, maxItems = MAX_ITEMS } = {}) {
  const rItems = remoteData?.items && typeof remoteData.items === "object" ? remoteData.items : {};
  const lItems = localData?.items && typeof localData.items === "object" ? localData.items : {};
  const merged = {};
  const addEntry = (id, entry) => {
    if (!entry || typeof entry !== "object") return;
    const prev = merged[id];
    if (!prev) {
      merged[id] = entry;
      return;
    }
    const eMs = Date.parse(entry.translated_at || "") || 0;
    const pMs = Date.parse(prev.translated_at || "") || 0;
    if (eMs > pMs) merged[id] = entry;
  };
  for (const [id, lEntry] of Object.entries(lItems)) addEntry(id, lEntry);
  for (const [id, rEntry] of Object.entries(rItems)) addEntry(id, rEntry);

  const rUp = Date.parse(remoteData?.updated || "") || 0;
  const lUp = Date.parse(localData?.updated || "") || 0;
  const updated = rUp > lUp ? remoteData.updated : (localData?.updated ?? remoteData?.updated ?? null);
  const refMs = (now != null ? Date.parse(now) : Date.parse(updated || "")) || Date.now();
  const cutoff = refMs - keepDays * 86400e3;

  const kept = Object.entries(merged)
    .map(([id, entry]) => [id, entry, Date.parse(entry?.translated_at || "")])
    .filter(([, entry, t]) => Number.isFinite(t) && t >= cutoff && typeof entry?.zh === "string" && entry.zh.trim())
    .sort((a, b) => b[2] - a[2])
    .slice(0, maxItems);

  const items = {};
  for (const [id, entry] of kept) items[id] = entry;

  return {
    updated,
    items,
  };
}

export async function pushMergedCache({
  cwd = process.cwd(),
  branch = process.env.GITHUB_REF_NAME || "main",
  msg = "預測市場標題翻譯：每日更新",
  relPath = "learner/data/poly-zh.json",
  commitName = process.env.COMMIT_NAME || "poly-translate",
  dataPushToken = process.env.DATA_PUSH_TOKEN || "",
  serverUrl = process.env.GITHUB_SERVER_URL || "https://github.com",
  maxRetries = 5,
  sleepImpl = ms => new Promise(r => setTimeout(r, ms)),
  execFileSyncImpl = execFileSync,
  onBeforePush = null,
  log = console.log,
} = {}) {
  const targetPath = join(cwd, relPath);
  if (!existsSync(targetPath)) {
    log("找不到快取檔，略過寫回");
    return { pushed: false, reason: "no_file" };
  }
  const localData = JSON.parse(readFileSync(targetPath, "utf8"));
  const git = (...args) => execFileSyncImpl("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

  git("config", "user.name", commitName);
  git("config", "user.email", `${commitName}@users.noreply.github.com`);
  if (dataPushToken) {
    const key = `http.${serverUrl}/.extraheader`;
    const auth = Buffer.from(`x-access-token:${dataPushToken}`).toString("base64");
    log(`::add-mask::${auth}`);
    try { git("config", "--local", "--unset-all", key); } catch {}
    git("config", "--local", key, `AUTHORIZATION: basic ${auth}`);
    log("用排程專用 GitHub App 的 token 推送");
  } else {
    log("::notice::沒有 DATA_PUSH_TOKEN（未設定排程專用 GitHub App），用預設 GITHUB_TOKEN 推送");
  }

  const readRemote = () => {
    const listed = git("ls-tree", "--name-only", `origin/${branch}`, "--", relPath).trim();
    if (!listed) return null;
    const raw = git("show", `origin/${branch}:${relPath}`);
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`遠端 ${relPath} JSON 損壞，停止寫回：${err?.message || err}`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`遠端 ${relPath} 格式異常，停止寫回`);
    }
    if (!parsed.items || typeof parsed.items !== "object" || Array.isArray(parsed.items)) {
      throw new Error(`遠端 ${relPath} 格式異常（items 缺失或型別錯誤），停止寫回`);
    }
    return parsed;
  };

  for (let i = 1; i <= maxRetries; i++) {
    git("fetch", "-q", "origin", branch);
    const remoteData = readRemote();
    const merged = mergeCacheData(remoteData, localData);
    // 回到最新遠端基底並重新寫入語意合併結果，避免 git pull --rebase -X theirs 覆蓋遠端新增
    git("reset", "--hard", "-q", `origin/${branch}`);
    writeFileSync(targetPath, JSON.stringify(merged, null, 2) + "\n", "utf8");
    git("add", "-A", "--", relPath);
    let hasChanges = true;
    try {
      git("diff", "--cached", "--quiet");
      hasChanges = false;
    } catch {}
    if (!hasChanges) {
      log("沒有新資料");
      return { pushed: false, reason: "no_changes" };
    }
    git("commit", "-q", "-m", `${msg} [skip ci]`);
    if (onBeforePush) await onBeforePush({ attempt: i, cwd });
    try {
      git("push", "-q", "origin", `HEAD:${branch}`);
      log(`已寫回 ${branch}`);
      return { pushed: true, attempts: i, data: merged };
    } catch {
      const waitSec = i * 5 + Math.floor(Math.random() * 7);
      log(`::warning::第 ${i} 次寫回失敗，${waitSec} 秒後重新 fetch 並合併重試`);
      if (i < maxRetries) await sleepImpl(waitSec * 1000);
    }
  }
  throw new Error(`寫回 ${branch} 失敗（重試 ${maxRetries} 次）`);
}

export async function main({
  env = process.env,
  fetchEventsImpl = fetchEvents,
  readFileImpl = readFile,
  writeFileImpl = writeFile,
  translateBatchImpl,
  log = console.log,
} = {}) {
  const key = (env.GEMINI_API_KEY || "").trim();
  if (!key) {
    log("::warning::缺少 GEMINI_API_KEY，略過預測市場標題翻譯");
    return { updated: false, reason: "missing_key" };
  }
  const fetched = await fetchEventsImpl();
  if (!isFetchComplete(fetched)) {
    log(`::warning::Polymarket 資料完整度不足（${fetched.okCount}/${fetched.totalTags} 成功，${fetched.failCount} 失敗），保留原本快取不寫入`);
    return { updated: false, reason: "incomplete_fetch", fetched };
  }
  const events = fetched.events || [];
  if (!events.length) {
    log("::warning::沒有抓到任何 Polymarket 事件，保留原本快取");
    return { updated: false, reason: "empty_events" };
  }
  const cache = await readFileImpl(OUT, "utf8").then(JSON.parse).catch(() => ({ updated: null, items: {} }));
  const { data, stats } = await translateEvents(events, cache, {
    batchSize: DEFAULT_BATCH_SIZE,
    translateBatch: translateBatchImpl || (batch => callGeminiBatch(batch, key)),
    log,
  });
  if (stats.batches > 0 && stats.batchErrors === stats.batches) {
    throw new Error(`所有翻譯批次皆失敗（共 ${stats.batches} 批）`);
  }
  if (stats.pending === 0 && cache?.items && Object.keys(cache.items).length === Object.keys(data.items).length) {
    log(`完成：共 ${stats.total} 件事件，全部命中快取（${stats.hit} 件），無需更新`);
    return { updated: false, reason: "cache_hit", stats };
  }
  await writeFileImpl(OUT, JSON.stringify(data, null, 2) + "\n", "utf8");
  log(`完成：共 ${stats.total} 件（快取命中 ${stats.hit}、待翻 ${stats.pending}、成功 ${stats.translated}、檢查未過 ${stats.rejected}、批次失敗 ${stats.batchErrors}）`);
  return { updated: true, stats, data };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const entry = process.argv.includes("--push") ? pushMergedCache : main;
  entry().catch(e => {
    console.error("::error::預測市場標題翻譯失敗：" + (e?.stack || e?.message || e));
    process.exitCode = 1;
  });
}
