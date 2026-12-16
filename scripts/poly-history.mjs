// 預測市場機率歷史快照＋已結算事件回顧排程：
// 每日從 Polymarket（gamma-api 公開 API）抓進行中與近期已結算的股市相關事件，
// 依各事件內每個選項（market id）獨立寫入 learner/data/poly-history.json（v2 分選項架構，
// 保留上限 180 天、事件／選項／已結算筆數與 512KB 硬上限控管、
// 抓取完整度不足或既有檔案損壞或修剪後仍超限時 fail-closed 不覆寫舊檔）。
// 排程見 .github/workflows/poly-history.yml。
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GAMMA, TAGS, catBy, normEvent, polyEventUrl } from "../api/_lib/poly.js";

const OUT = fileURLToPath(new URL("../learner/data/poly-history.json", import.meta.url));
export const SCHEMA_VERSION = 2;
export const MAX_DAYS = 180;
export const MAX_EVENTS = 300;
export const MAX_RESOLVED = 60;
export const MAX_OPTIONS_PER_EVENT = 8;
export const MAX_BYTES = 512 * 1024; // 512 KB 檔案大小硬上限
export const MIN_FETCH_COMPLETENESS = 0.7;
export const MAX_ID_LEN = 80;
export const MAX_TITLE_LEN = 240;
export const MAX_CAT_LEN = 40;
export const MAX_URL_LEN = 300;
export const MAX_OPT_LEN = 120;
const RESOLVED_WIN_THRESHOLD = 0.95;
const RESOLVED_LOSE_THRESHOLD = 0.05;

const J = s => {
  try { return Array.isArray(s) ? s : JSON.parse(s || "[]"); } catch { return []; }
};

export const isSafeKey = k => typeof k === "string" && k.length > 0 && k.length <= MAX_ID_LEN && k !== "__proto__" && k !== "constructor" && k !== "prototype";

export function clipText(v, maxLen) {
  const s = String(v ?? "").trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export function safePolyUrl(u) {
  const s = String(u ?? "").trim();
  try {
    const p = new URL(s);
    if (p.protocol === "https:" && !p.username && !p.password && (p.hostname === "polymarket.com" || p.hostname.endsWith(".polymarket.com"))) {
      return clipText(p.href, MAX_URL_LEN);
    }
  } catch {}
  return "https://polymarket.com";
}

export function taipeiDate(now = new Date()) {
  const ms = typeof now === "number" ? now : (now instanceof Date ? now.getTime() : Date.parse(String(now)));
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  return new Date(safeMs + 8 * 3600e3).toISOString().slice(0, 10);
}

export function isValidYmd(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

// 含時刻／時區的字串一律換算成 Asia/Taipei 日期，純 YYYY-MM-DD 直接驗證保留
export function toTaipeiYmd(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isValidYmd(s) ? s : null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? taipeiDate(ms) : null;
}

export function shiftYmd(ymd, deltaDays) {
  if (!isValidYmd(ymd)) return null;
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function normProb(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1) return null;
  return +n.toFixed(4);
}

export function resolveOptionId(m) {
  const rawId = m?.id != null && String(m.id).trim() !== "" ? clipText(m.id, MAX_ID_LEN)
    : (m?.conditionId != null && String(m.conditionId).trim() !== "" ? clipText(m.conditionId, MAX_ID_LEN) : "");
  if (isSafeKey(rawId)) return rawId;
  const lbl = clipText(m?.label || m?.opt || m?.q || "是", MAX_OPT_LEN - 4) || "是";
  const key = `opt:${lbl.toLowerCase()}`;
  return isSafeKey(key) ? key : "opt:default";
}

export function emptyHistory() {
  return {
    version: SCHEMA_VERSION,
    updated: null,
    keepDays: MAX_DAYS,
    events: {},
    resolved: [],
  };
}

export function validateHistorySchema(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("poly-history.json 格式異常（根節點非物件）");
  }
  if (!data.events || typeof data.events !== "object" || Array.isArray(data.events)) {
    throw new Error("poly-history.json 格式異常（events 缺失或型別錯誤）");
  }
  if (data.resolved != null && !Array.isArray(data.resolved)) {
    throw new Error("poly-history.json 格式異常（resolved 型別錯誤）");
  }
  return true;
}

// 正規化單一選項的歷史點位：去重（同日留最新）、依日期升冪排序、依 cutoffDate 與 maxDays 修剪
export function sanitizePts(pts, { cutoffDate = null, maxDays = MAX_DAYS } = {}) {
  const byDate = new Map();
  for (const row of Array.isArray(pts) ? pts : []) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const d = String(row[0] || "").trim();
    const p = normProb(row[1]);
    if (!isValidYmd(d) || p == null) continue;
    if (cutoffDate && d < cutoffDate) continue;
    byDate.set(d, p);
  }
  const sorted = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  return maxDays > 0 && sorted.length > maxDays ? sorted.slice(-maxDays) : sorted;
}

// 取得事件目前機率最高的選項（僅供參考摘要，歷史快照本身按選項獨立儲存）
export function pickPrimaryMarket(ev) {
  const ms = Array.isArray(ev?.markets) ? ev.markets.filter(m => normProb(m?.yes) != null) : [];
  if (!ms.length) return null;
  const top = ms.reduce((a, b) => (Number(b.yes) > Number(a.yes) ? b : a), ms[0]);
  return {
    id: resolveOptionId(top),
    opt: clipText(top.label || top.q || "是", MAX_OPT_LEN) || "是",
    prob: normProb(top.yes),
  };
}

// 正規化已結算事件（Polymarket closed=true）
export function normClosedEvent(raw) {
  if (!raw || raw.id == null) return null;
  const id = clipText(raw.id, MAX_ID_LEN);
  if (!isSafeKey(id)) return null;
  const c = catBy(raw.title, raw.tags || []);
  if (!c) return null;
  const vol = Math.round(+raw.volume || 0);
  if (vol < 50000) return null;
  const rawMarkets = Array.isArray(raw.markets) ? raw.markets : [];
  if (!rawMarkets.length) return null;

  const parsedMarkets = rawMarkets.map(m => {
    const o = J(m.outcomes);
    const p = J(m.outcomePrices).map(Number);
    const iy = o.findIndex(x => /^yes$/i.test(x));
    const yes = p.length ? (iy >= 0 ? p[iy] : p[0]) : null;
    const q = clipText(m.question || "", MAX_OPT_LEN);
    const label = clipText(m.groupItemTitle || (o.length === 2 && iy >= 0 ? "" : o[0] || ""), MAX_OPT_LEN);
    const mid = m.id != null && String(m.id).trim() !== "" ? String(m.id).trim()
      : (m.conditionId != null && String(m.conditionId).trim() !== "" ? String(m.conditionId).trim() : null);
    return {
      optId: resolveOptionId({ id: mid, label, q }),
      q,
      label,
      yes: Number.isFinite(yes) ? +yes.toFixed(4) : null,
      closed: Boolean(m.closed),
      isBinaryYesNo: o.length === 2 && iy >= 0 && o.some(x => /^no$/i.test(x)),
    };
  }).filter(m => m.yes != null);

  if (!parsedMarkets.length) return null;

  let outcome = null;
  let outcomeId = null;
  let outcomeYes = null;
  const isSingleBinary = parsedMarkets.length === 1 && parsedMarkets[0].isBinaryYesNo;

  if (isSingleBinary) {
    const m = parsedMarkets[0];
    outcomeId = m.optId;
    if (m.yes >= RESOLVED_WIN_THRESHOLD) {
      outcome = "是";
      outcomeYes = true;
    } else if (m.yes <= RESOLVED_LOSE_THRESHOLD) {
      outcome = "否";
      outcomeYes = false;
    }
  } else {
    const winners = parsedMarkets.filter(m => m.yes >= RESOLVED_WIN_THRESHOLD);
    if (winners.length === 1) {
      outcome = clipText(winners[0].label || winners[0].q || "是", MAX_OPT_LEN);
      outcomeId = winners[0].optId;
      outcomeYes = true;
    }
  }

  const closedRaw = raw.closedTime || raw.updatedAt || raw.endDate || "";
  const resolvedAt = toTaipeiYmd(closedRaw);

  return {
    id,
    title: clipText(raw.title || "", MAX_TITLE_LEN),
    cat: clipText(c.cat, MAX_CAT_LEN),
    url: polyEventUrl(raw.slug),
    end: toTaipeiYmd(raw.endDate),
    resolvedAt,
    vol,
    isSingleBinary,
    outcome,
    outcomeId,
    outcomeYes,
  };
}

// 根據分選項歷史快照推算結算前領先選項、機率與市場猜對與否；無分選項資料或資料不足時誠實回傳 null
export function evaluateResolved(closedEv, histEntry) {
  const optsMap = histEntry?.options && typeof histEntry.options === "object" && !Array.isArray(histEntry.options)
    ? histEntry.options
    : null;
  const resDate = closedEv.resolvedAt || closedEv.end || null;

  const candidates = [];
  if (optsMap) {
    for (const optId of Object.keys(optsMap)) {
      if (!isSafeKey(optId) || !Object.hasOwn(optsMap, optId)) continue;
      const optRec = optsMap[optId];
      const pts = Array.isArray(optRec?.pts) ? optRec.pts : [];
      if (!pts.length) continue;
      // 優先找「結算日前最後一筆、且尚未變成 0/1」的點位，避免誤把已結算價格當成結算前機率
      const beforePts = resDate ? pts.filter(([d]) => d < resDate) : pts.slice(0, -1);
      const nonExtreme = beforePts.filter(([, p]) => p > 0.01 && p < 0.99);
      const chosen = nonExtreme.length ? nonExtreme[nonExtreme.length - 1]
        : (beforePts.length ? beforePts[beforePts.length - 1] : null);
      if (!chosen) continue;
      const prob = normProb(chosen[1]);
      if (prob == null) continue;
      candidates.push({
        optId,
        opt: clipText(optRec.opt || optId, MAX_OPT_LEN),
        date: chosen[0],
        prob,
      });
    }
  }

  let preDate = null;
  let preProb = null;
  let preOpt = null;
  let preOptId = null;
  let hit = null;

  if (candidates.length) {
    preDate = candidates.reduce((mx, c) => (c.date > mx ? c.date : mx), candidates[0].date);
    const sameDay = candidates
      .filter(c => c.date === preDate)
      .sort((a, b) => (b.prob - a.prob) || a.optId.localeCompare(b.optId));
    const lead = sameDay[0];
    preProb = lead.prob;
    preOpt = lead.opt;
    preOptId = lead.optId;

    if (closedEv.outcome != null && preProb != null) {
      if (closedEv.isSingleBinary && closedEv.outcomeYes != null) {
        if (preProb > 0.5) hit = closedEv.outcomeYes === true;
        else if (preProb < 0.5) hit = closedEv.outcomeYes === false;
        else hit = null; // 剛好 50% 五五波
      } else if (sameDay.length >= 2 && sameDay[1].prob === lead.prob) {
        hit = null; // 多選項最高機率平手
      } else if (preOpt || preOptId) {
        const norm = s => String(s || "").trim().toLowerCase();
        hit = (preOptId && closedEv.outcomeId)
          ? preOptId === closedEv.outcomeId
          : norm(preOpt) === norm(closedEv.outcome);
      }
    }
  }

  return {
    id: closedEv.id,
    title: clipText(closedEv.title, MAX_TITLE_LEN),
    cat: clipText(closedEv.cat, MAX_CAT_LEN),
    url: safePolyUrl(closedEv.url),
    end: closedEv.end || null,
    resolvedAt: closedEv.resolvedAt || null,
    isSingleBinary: Boolean(closedEv.isSingleBinary),
    outcome: closedEv.outcome != null ? clipText(closedEv.outcome, MAX_OPT_LEN) : null,
    outcomeId: closedEv.outcomeId || null,
    outcomeYes: closedEv.outcomeYes ?? null,
    preProb,
    preDate,
    preOpt,
    preOptId,
    hit,
  };
}

function eventLatestDate(ev) {
  let latest = "";
  const opts = ev?.options && typeof ev.options === "object" ? ev.options : {};
  for (const optId of Object.keys(opts)) {
    if (!Object.hasOwn(opts, optId)) continue;
    const d = opts[optId]?.pts?.at(-1)?.[0] || "";
    if (d > latest) latest = d;
  }
  return latest;
}

function clipResolvedRecord(r) {
  if (!r || typeof r !== "object") return null;
  const id = clipText(r.id, MAX_ID_LEN);
  if (!isSafeKey(id)) return null;
  return {
    id,
    title: clipText(r.title || "", MAX_TITLE_LEN),
    cat: clipText(r.cat || "", MAX_CAT_LEN),
    url: safePolyUrl(r.url),
    end: toTaipeiYmd(r.end),
    resolvedAt: toTaipeiYmd(r.resolvedAt),
    isSingleBinary: typeof r.isSingleBinary === "boolean" ? r.isSingleBinary : undefined,
    outcome: r.outcome != null ? clipText(r.outcome, MAX_OPT_LEN) : null,
    outcomeId: r.outcomeId != null && isSafeKey(clipText(r.outcomeId, MAX_ID_LEN)) ? clipText(r.outcomeId, MAX_ID_LEN) : null,
    outcomeYes: r.outcomeYes ?? null,
    preProb: r.preProb != null ? normProb(r.preProb) : null,
    preDate: isValidYmd(r.preDate) ? r.preDate : null,
    preOpt: r.preOpt != null ? clipText(r.preOpt, MAX_OPT_LEN) : null,
    preOptId: r.preOptId != null && isSafeKey(clipText(r.preOptId, MAX_ID_LEN)) ? clipText(r.preOptId, MAX_ID_LEN) : null,
    hit: typeof r.hit === "boolean" ? r.hit : null,
  };
}

// 檔案大小控制：超過 maxBytes 時依序修剪最舊的非活躍事件、已結算筆數、各選項點位上限；修剪後仍超限直接丟錯中止輸出
export function trimHistoryToSize(data, { maxBytes = MAX_BYTES, activeIds = new Set() } = {}) {
  const out = {
    version: SCHEMA_VERSION,
    updated: data.updated ?? null,
    keepDays: data.keepDays ?? MAX_DAYS,
    events: { ...(data.events || {}) },
    resolved: Array.isArray(data.resolved) ? data.resolved.slice() : [],
  };
  const byteLen = () => Buffer.byteLength(JSON.stringify(out) + "\n", "utf8");
  if (byteLen() <= maxBytes) return out;

  // 1. 先移除最舊的非活躍事件
  const inactive = Object.keys(out.events)
    .filter(id => Object.hasOwn(out.events, id) && !activeIds.has(id))
    .map(id => [id, eventLatestDate(out.events[id])])
    .sort((a, b) => a[1].localeCompare(b[1]));
  for (const [id] of inactive) {
    if (byteLen() <= maxBytes) break;
    delete out.events[id];
  }
  if (byteLen() <= maxBytes) return out;

  // 2. 修剪已結算回顧（保留最新至少 10 筆）
  while (out.resolved.length > 10 && byteLen() > maxBytes) {
    out.resolved.pop();
  }
  if (byteLen() <= maxBytes) return out;

  // 3. 逐步縮減各選項點位上限（從較舊的點位裁起）
  for (const cap of [120, 90, 60, 30, 14, 7, 2]) {
    if (byteLen() <= maxBytes) break;
    for (const id of Object.keys(out.events)) {
      if (!Object.hasOwn(out.events, id)) continue;
      const ev = out.events[id];
      if (!ev?.options || typeof ev.options !== "object") continue;
      const nextOpts = {};
      for (const optId of Object.keys(ev.options)) {
        if (!Object.hasOwn(ev.options, optId)) continue;
        const o = ev.options[optId];
        nextOpts[optId] = Array.isArray(o?.pts) && o.pts.length > cap
          ? { ...o, pts: o.pts.slice(-cap) }
          : o;
      }
      out.events[id] = { ...ev, options: nextOpts };
    }
  }
  if (byteLen() <= maxBytes) return out;

  // 4. 若仍超過，清空剩餘已結算回顧
  while (out.resolved.length > 0 && byteLen() > maxBytes) {
    out.resolved.pop();
  }
  if (byteLen() <= maxBytes) return out;

  throw new Error(`poly-history.json 修剪後仍超過 ${maxBytes} bytes 硬上限（目前 ${byteLen()} bytes），中止輸出`);
}

function sanitizeEventOptions(rawOpts, { cutoffDate, keepDays }) {
  const clean = {};
  if (!rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) return clean;
  for (const optId of Object.keys(rawOpts)) {
    if (!isSafeKey(optId) || !Object.hasOwn(rawOpts, optId)) continue;
    const o = rawOpts[optId];
    const pts = sanitizePts(o?.pts, { cutoffDate, maxDays: keepDays });
    if (!pts.length) continue;
    clean[optId] = {
      opt: clipText(o?.opt || optId, MAX_OPT_LEN) || optId,
      pts,
    };
  }
  return capOptions(clean);
}

function capOptions(optsObj, priorityIds = new Set()) {
  const keys = Object.keys(optsObj).filter(k => isSafeKey(k) && Object.hasOwn(optsObj, k));
  if (keys.length <= MAX_OPTIONS_PER_EVENT) return optsObj;
  keys.sort((a, b) => {
    const pa = priorityIds.has(a) ? 1 : 0;
    const pb = priorityIds.has(b) ? 1 : 0;
    if (pa !== pb) return pb - pa;
    const la = optsObj[a].pts.at(-1) || ["", 0];
    const lb = optsObj[b].pts.at(-1) || ["", 0];
    return lb[0].localeCompare(la[0]) || (lb[1] - la[1]) || a.localeCompare(b);
  });
  const out = {};
  for (const k of keys.slice(0, MAX_OPTIONS_PER_EVENT)) out[k] = optsObj[k];
  return out;
}

// 合併今日進行中事件與已結算事件到既有歷史（v1 舊混合資料不沿用，改以 v2 分選項重新累積）
export function updateHistory(
  prevData,
  activeEvents,
  closedEvents = [],
  {
    now = new Date().toISOString(),
    keepDays = MAX_DAYS,
    maxEvents = MAX_EVENTS,
    maxResolved = MAX_RESOLVED,
    maxBytes = MAX_BYTES,
  } = {}
) {
  const today = taipeiDate(now);
  const cutoffDate = shiftYmd(today, -(keepDays - 1));
  const isV2 = Number(prevData?.version) === SCHEMA_VERSION;
  const prevEvents = isV2 && prevData?.events && typeof prevData.events === "object" ? prevData.events : {};
  const nextEvents = {};

  // 1. 保留既有 v2 事件各選項在保留期內的點位
  for (const id of Object.keys(prevEvents)) {
    if (!isSafeKey(id) || !Object.hasOwn(prevEvents, id)) continue;
    const entry = prevEvents[id];
    const options = sanitizeEventOptions(entry?.options, { cutoffDate, keepDays });
    if (!Object.keys(options).length) continue;
    nextEvents[id] = {
      title: clipText(entry.title || "", MAX_TITLE_LEN),
      cat: clipText(entry.cat || "", MAX_CAT_LEN),
      url: safePolyUrl(entry.url),
      end: toTaipeiYmd(entry.end),
      options,
    };
  }

  // 2. 寫入今日進行中事件各選項快照（每個選項獨立儲存，不混淆領先翻轉）
  const activeIds = new Set();
  for (const ev of Array.isArray(activeEvents) ? activeEvents : []) {
    const id = clipText(ev?.id ?? "", MAX_ID_LEN);
    if (!isSafeKey(id)) continue;
    const ms = Array.isArray(ev?.markets) ? ev.markets.filter(m => normProb(m?.yes) != null).slice(0, MAX_OPTIONS_PER_EVENT) : [];
    if (!ms.length) continue;

    const existing = Object.hasOwn(nextEvents, id) ? nextEvents[id] : null;
    const options = existing ? { ...existing.options } : {};
    const priorityIds = new Set();

    for (const m of ms) {
      const prob = normProb(m.yes);
      if (prob == null) continue;
      const optId = resolveOptionId(m);
      priorityIds.add(optId);
      const prevPts = Object.hasOwn(options, optId) ? options[optId].pts : [];
      const pts = sanitizePts([...prevPts, [today, prob]], { cutoffDate, maxDays: keepDays });
      if (!pts.length) continue;
      options[optId] = {
        opt: clipText(m.label || m.q || (Object.hasOwn(options, optId) ? options[optId].opt : "") || "是", MAX_OPT_LEN) || "是",
        pts,
      };
    }

    if (!Object.keys(options).length) continue;
    activeIds.add(id);
    nextEvents[id] = {
      title: clipText(ev.title || existing?.title || "", MAX_TITLE_LEN),
      cat: clipText(ev.cat || existing?.cat || "", MAX_CAT_LEN),
      url: safePolyUrl(ev.url || existing?.url),
      end: toTaipeiYmd(ev.endAt || ev.end) || existing?.end || null,
      options: capOptions(options, priorityIds),
    };
  }

  // 3. 事件數量上限修剪（活躍事件優先，其餘依最後快照日期降冪保留）
  const entries = Object.keys(nextEvents)
    .filter(id => Object.hasOwn(nextEvents, id))
    .map(id => [id, nextEvents[id]]);
  if (entries.length > maxEvents) {
    entries.sort((a, b) => {
      const aa = activeIds.has(a[0]) ? 1 : 0;
      const ba = activeIds.has(b[0]) ? 1 : 0;
      if (aa !== ba) return ba - aa;
      return eventLatestDate(b[1]).localeCompare(eventLatestDate(a[1]));
    });
    const keep = new Set(entries.slice(0, maxEvents).map(([id]) => id));
    for (const id of Object.keys(nextEvents)) {
      if (!keep.has(id)) delete nextEvents[id];
    }
  }

  // 4. 合併已結算事件回顧
  const resMap = new Map();
  if (isV2) {
    for (const rawR of Array.isArray(prevData?.resolved) ? prevData.resolved : []) {
      const r = clipResolvedRecord(rawR);
      if (!r) continue;
      const d = r.resolvedAt || r.end || "";
      if (d && cutoffDate && d < cutoffDate) continue;
      resMap.set(r.id, r);
    }
  }
  for (const rawClosed of Array.isArray(closedEvents) ? closedEvents : []) {
    const c = rawClosed?.outcome !== undefined ? rawClosed : normClosedEvent(rawClosed);
    if (!c || !isSafeKey(c.id)) continue;
    if (c.resolvedAt && cutoffDate && c.resolvedAt < cutoffDate) continue;
    const histEntry = Object.hasOwn(nextEvents, c.id)
      ? nextEvents[c.id]
      : (Object.hasOwn(prevEvents, c.id) ? prevEvents[c.id] : null);
    const prevRec = resMap.get(c.id);
    const evaluated = evaluateResolved(c, histEntry);
    // 若既有紀錄已有結算前快照而新計算沒有，保留既有結算前快照與判斷
    if (prevRec && prevRec.preProb != null && evaluated.preProb == null) {
      resMap.set(c.id, {
        ...evaluated,
        preProb: prevRec.preProb,
        preDate: prevRec.preDate,
        preOpt: prevRec.preOpt,
        preOptId: prevRec.preOptId ?? null,
        hit: prevRec.hit,
      });
    } else {
      resMap.set(c.id, evaluated);
    }
  }

  const resolved = [...resMap.values()]
    .sort((a, b) => String(b.resolvedAt || b.end || "").localeCompare(String(a.resolvedAt || a.end || "")) || String(b.id).localeCompare(String(a.id)))
    .slice(0, maxResolved);

  return trimHistoryToSize(
    {
      version: SCHEMA_VERSION,
      updated: now,
      keepDays,
      events: nextEvents,
      resolved,
    },
    { maxBytes, activeIds }
  );
}

// push 前語意合併遠端與本機 poly-history.json：保留雙方各選項日期點位與已結算紀錄，並套用上限與檔案大小修剪
export function mergeHistoryData(
  remoteData,
  localData,
  { now, keepDays = MAX_DAYS, maxEvents = MAX_EVENTS, maxResolved = MAX_RESOLVED, maxBytes = MAX_BYTES } = {}
) {
  const rIsV2 = Number(remoteData?.version) === SCHEMA_VERSION;
  const lIsV2 = Number(localData?.version) === SCHEMA_VERSION;
  const rUp = rIsV2 ? (Date.parse(remoteData?.updated || "") || 0) : 0;
  const lUp = lIsV2 ? (Date.parse(localData?.updated || "") || 0) : 0;
  const updated = rUp > lUp ? remoteData.updated : (localData?.updated ?? remoteData?.updated ?? null);
  const refIso = now || updated || new Date().toISOString();
  const today = taipeiDate(refIso);
  const cutoffDate = shiftYmd(today, -(keepDays - 1));

  const rEvents = rIsV2 && remoteData?.events && typeof remoteData.events === "object" ? remoteData.events : {};
  const lEvents = lIsV2 && localData?.events && typeof localData.events === "object" ? localData.events : {};
  const allIds = new Set([
    ...Object.keys(rEvents).filter(k => isSafeKey(k) && Object.hasOwn(rEvents, k)),
    ...Object.keys(lEvents).filter(k => isSafeKey(k) && Object.hasOwn(lEvents, k)),
  ]);
  const mergedEvents = {};

  for (const id of allIds) {
    const re = Object.hasOwn(rEvents, id) ? rEvents[id] : undefined;
    const le = Object.hasOwn(lEvents, id) ? lEvents[id] : undefined;
    const first = lUp >= rUp ? re : le;
    const second = lUp >= rUp ? le : re;

    const fOpts = first?.options && typeof first.options === "object" ? first.options : {};
    const sOpts = second?.options && typeof second.options === "object" ? second.options : {};
    const optIds = new Set([
      ...Object.keys(fOpts).filter(k => isSafeKey(k) && Object.hasOwn(fOpts, k)),
      ...Object.keys(sOpts).filter(k => isSafeKey(k) && Object.hasOwn(sOpts, k)),
    ]);

    const mergedOpts = {};
    for (const optId of optIds) {
      const fo = Object.hasOwn(fOpts, optId) ? fOpts[optId] : undefined;
      const so = Object.hasOwn(sOpts, optId) ? sOpts[optId] : undefined;
      const pts = sanitizePts([...(fo?.pts || []), ...(so?.pts || [])], { cutoffDate, maxDays: keepDays });
      if (!pts.length) continue;
      mergedOpts[optId] = {
        opt: clipText(so?.opt || fo?.opt || optId, MAX_OPT_LEN) || optId,
        pts,
      };
    }

    const cappedOpts = capOptions(mergedOpts);
    if (!Object.keys(cappedOpts).length) continue;
    const meta = second || first;
    mergedEvents[id] = {
      title: clipText(meta?.title || first?.title || "", MAX_TITLE_LEN),
      cat: clipText(meta?.cat || first?.cat || "", MAX_CAT_LEN),
      url: safePolyUrl(meta?.url || first?.url),
      end: toTaipeiYmd(meta?.end || first?.end),
      options: cappedOpts,
    };
  }

  const evEntries = Object.keys(mergedEvents)
    .filter(id => Object.hasOwn(mergedEvents, id))
    .map(id => [id, mergedEvents[id]]);
  if (evEntries.length > maxEvents) {
    evEntries.sort((a, b) => eventLatestDate(b[1]).localeCompare(eventLatestDate(a[1])));
    const keep = new Set(evEntries.slice(0, maxEvents).map(([id]) => id));
    for (const id of Object.keys(mergedEvents)) {
      if (!keep.has(id)) delete mergedEvents[id];
    }
  }

  const resMap = new Map();
  const addRes = list => {
    for (const rawR of Array.isArray(list) ? list : []) {
      const r = clipResolvedRecord(rawR);
      if (!r) continue;
      const d = r.resolvedAt || r.end || "";
      if (d && cutoffDate && d < cutoffDate) continue;
      const prev = resMap.get(r.id);
      if (!prev || (prev.preProb == null && r.preProb != null)) {
        resMap.set(r.id, r);
      } else if (r.outcome != null && prev.outcome == null) {
        resMap.set(r.id, r);
      }
    }
  };
  if (lUp >= rUp) {
    if (rIsV2) addRes(remoteData?.resolved);
    if (lIsV2) addRes(localData?.resolved);
  } else {
    if (lIsV2) addRes(localData?.resolved);
    if (rIsV2) addRes(remoteData?.resolved);
  }

  const resolved = [...resMap.values()]
    .sort((a, b) => String(b.resolvedAt || b.end || "").localeCompare(String(a.resolvedAt || a.end || "")) || String(b.id).localeCompare(String(a.id)))
    .slice(0, maxResolved);

  return trimHistoryToSize(
    { version: SCHEMA_VERSION, updated, keepDays, events: mergedEvents, resolved },
    { maxBytes }
  );
}

// ---------- 抓資料（進行中＋近期已結算） ----------
export async function fetchActiveEvents({ fetchImpl = fetch } = {}) {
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

export async function fetchClosedEvents({ fetchImpl = fetch } = {}) {
  const got = await Promise.allSettled(
    TAGS.map(async t => {
      const r = await fetchImpl(
        `${GAMMA}?closed=true&archived=false&limit=15&order=closedTime&ascending=false&tag_slug=${t}`,
        { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; kline-school-learner)" }, signal: AbortSignal.timeout(12000) }
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
  );
  const seen = new Set(), closed = [];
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
      const x = normClosedEvent(e);
      if (x) closed.push(x);
    }
  }
  return { events: closed, okCount, failCount, totalTags: TAGS.length };
}

export function isFetchComplete({ okCount = 0, totalTags = 0 } = {}, minRatio = MIN_FETCH_COMPLETENESS) {
  return totalTags > 0 && okCount / totalTags >= minRatio;
}

export async function pushMergedHistory({
  cwd = process.cwd(),
  branch = process.env.GITHUB_REF_NAME || "main",
  msg = "預測市場機率歷史：每日快照更新",
  relPath = "learner/data/poly-history.json",
  commitName = process.env.COMMIT_NAME || "poly-history",
  dataPushToken = process.env.DATA_PUSH_TOKEN || "",
  serverUrl = process.env.GITHUB_SERVER_URL || "https://github.com",
  maxRetries = 5,
  sleepImpl = ms => new Promise(r => setTimeout(r, ms)),
  execFileSyncImpl = execFileSync,
  onBeforePush = null,
  log = console.log,
} = {}) {
  const safeBranch = String(branch || "").trim();
  if (!safeBranch || safeBranch.startsWith("-") || /[\s\u0000-\u001f]/.test(safeBranch)) {
    throw new Error(`無效的分支名稱：${safeBranch}`);
  }
  const targetPath = join(cwd, relPath);
  if (!existsSync(targetPath)) {
    log("找不到歷史檔，略過寫回");
    return { pushed: false, reason: "no_file" };
  }
  const localData = JSON.parse(readFileSync(targetPath, "utf8"));
  validateHistorySchema(localData);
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
    const listed = git("ls-tree", "--name-only", `origin/${safeBranch}`, "--", relPath).trim();
    if (!listed) return null;
    const raw = git("show", `origin/${safeBranch}:${relPath}`);
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`遠端 ${relPath} JSON 損壞，停止寫回：${err?.message || err}`);
    }
    validateHistorySchema(parsed);
    return parsed;
  };

  for (let i = 1; i <= maxRetries; i++) {
    git("fetch", "-q", "origin", `refs/heads/${safeBranch}:refs/remotes/origin/${safeBranch}`);
    const remoteData = readRemote();
    const merged = remoteData ? mergeHistoryData(remoteData, localData) : localData;
    const serialized = JSON.stringify(merged) + "\n";
    if (Buffer.byteLength(serialized, "utf8") > MAX_BYTES) {
      throw new Error(`poly-history.json 合併後超過 ${MAX_BYTES} bytes 上限，中止寫回`);
    }
    git("reset", "--hard", "-q", `origin/${safeBranch}`);
    writeFileSync(targetPath, serialized, "utf8");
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
      git("push", "-q", "origin", `HEAD:refs/heads/${safeBranch}`);
      log(`已寫回 ${safeBranch}`);
      return { pushed: true, attempts: i, data: merged };
    } catch {
      const waitSec = i * 5 + Math.floor(Math.random() * 7);
      log(`::warning::第 ${i} 次寫回失敗，${waitSec} 秒後重新 fetch 並合併重試`);
      if (i < maxRetries) await sleepImpl(waitSec * 1000);
    }
  }
  throw new Error(`寫回 ${safeBranch} 失敗（重試 ${maxRetries} 次）`);
}

export async function main({
  fetchActiveImpl = fetchActiveEvents,
  fetchClosedImpl = fetchClosedEvents,
  readFileImpl = readFile,
  writeFileImpl = writeFile,
  outPath = OUT,
  now = new Date().toISOString(),
  log = console.log,
} = {}) {
  const fetched = await fetchActiveImpl();
  if (!isFetchComplete(fetched)) {
    log(`::warning::Polymarket 資料完整度不足（${fetched.okCount}/${fetched.totalTags} 成功，${fetched.failCount} 失敗），保留舊檔不覆寫`);
    return { updated: false, reason: "incomplete_fetch", fetched };
  }
  const activeEvents = fetched.events || [];
  if (!activeEvents.length) {
    log("::warning::沒有抓到任何進行中的 Polymarket 事件，保留舊檔不覆寫");
    return { updated: false, reason: "empty_events" };
  }

  let prev = emptyHistory();
  try {
    const raw = await readFileImpl(outPath, "utf8");
    const parsed = JSON.parse(raw);
    validateHistorySchema(parsed);
    prev = parsed;
  } catch (err) {
    if (err?.code !== "ENOENT") {
      throw new Error(`既有 ${outPath} 讀取或解析失敗，fail-closed 不覆寫：${err?.message || err}`);
    }
  }

  let closedEvents = [];
  let closedStats = null;
  try {
    const closedRes = await fetchClosedImpl();
    if (Array.isArray(closedRes)) {
      closedEvents = closedRes;
    } else if (closedRes && typeof closedRes === "object") {
      closedEvents = Array.isArray(closedRes.events) ? closedRes.events : [];
      closedStats = {
        okCount: Number(closedRes.okCount) || 0,
        failCount: Number(closedRes.failCount) || 0,
        totalTags: Number(closedRes.totalTags) || 0,
      };
    }
  } catch (err) {
    log(`::warning::抓取已結算事件失敗（不影響進行中快照）：${err?.message || err}`);
  }
  if (closedStats && closedStats.totalTags > 0) {
    if (closedStats.okCount === 0) {
      log(`::warning::已結算事件分類全失敗（0/${closedStats.totalTags} 成功，${closedStats.failCount} 失敗），保留既有已結算回顧，不阻擋進行中快照`);
    } else if (closedStats.failCount > 0) {
      log(`已結算事件分類抓取：${closedStats.okCount}/${closedStats.totalTags} 成功，${closedStats.failCount} 失敗（取得 ${closedEvents.length} 筆）`);
    }
  }

  const next = updateHistory(prev, activeEvents, closedEvents, { now });
  const serialized = JSON.stringify(next) + "\n";
  const bytes = Buffer.byteLength(serialized, "utf8");
  if (bytes > MAX_BYTES) {
    throw new Error(`poly-history.json 超過 ${MAX_BYTES} bytes 硬上限（${bytes} bytes），中止輸出`);
  }
  await writeFileImpl(outPath, serialized, "utf8");
  const closedSummary = closedStats && closedStats.totalTags > 0
    ? `（已結算分類 ${closedStats.okCount}/${closedStats.totalTags} 成功、${closedStats.failCount} 失敗）`
    : "";
  log(`完成：進行中 ${activeEvents.length} 件、歷史累計 ${Object.keys(next.events).length} 件、已結算回顧 ${next.resolved.length} 件${closedSummary}（${(bytes / 1024).toFixed(1)} KB）`);
  return { updated: true, data: next, bytes, closedStats };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const entry = process.argv.includes("--push") ? pushMergedHistory : main;
  entry().catch(e => {
    console.error("::error::預測市場機率歷史快照失敗：" + (e?.stack || e?.message || e));
    process.exitCode = 1;
  });
}
