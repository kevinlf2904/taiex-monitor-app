// 預測市場機率歷史快照＋已結算事件回顧排程：
// 每日從 Polymarket（gamma-api 公開 API）抓進行中與近期已結算的股市相關事件，
// 寫入 learner/data/poly-history.json（保留上限 180 天、事件與已結算筆數與檔案大小上限控管、
// 抓取完整度不足或既有檔案損壞時 fail-closed 不覆寫舊檔）。
// 排程見 .github/workflows/poly-history.yml。
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GAMMA, TAGS, catBy, normEvent } from "../api/_lib/poly.js";

const OUT = fileURLToPath(new URL("../learner/data/poly-history.json", import.meta.url));
export const SCHEMA_VERSION = 1;
export const MAX_DAYS = 180;
export const MAX_EVENTS = 300;
export const MAX_RESOLVED = 60;
export const MAX_BYTES = 512 * 1024; // 512 KB 檔案大小硬上限
export const MIN_FETCH_COMPLETENESS = 0.7;
const RESOLVED_WIN_THRESHOLD = 0.95;
const RESOLVED_LOSE_THRESHOLD = 0.05;

const J = s => {
  try { return Array.isArray(s) ? s : JSON.parse(s || "[]"); } catch { return []; }
};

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

// 正規化單一事件的歷史點位：去重（同日留最新）、依日期升冪排序、依 cutoffDate 與 maxDays 修剪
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

// 取得事件的主選項（目前機率最高的選項）
export function pickPrimaryMarket(ev) {
  const ms = Array.isArray(ev?.markets) ? ev.markets.filter(m => normProb(m?.yes) != null) : [];
  if (!ms.length) return null;
  const top = ms.reduce((a, b) => (Number(b.yes) > Number(a.yes) ? b : a), ms[0]);
  return {
    opt: String(top.label || top.q || "是").trim() || "是",
    prob: normProb(top.yes),
  };
}

// 正規化已結算事件（Polymarket closed=true）
export function normClosedEvent(raw) {
  if (!raw || raw.id == null) return null;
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
    return {
      q: String(m.question || "").trim(),
      label: String(m.groupItemTitle || (o.length === 2 && iy >= 0 ? "" : o[0] || "")).trim(),
      yes: Number.isFinite(yes) ? +yes.toFixed(4) : null,
      closed: Boolean(m.closed),
      isBinaryYesNo: o.length === 2 && iy >= 0 && o.some(x => /^no$/i.test(x)),
    };
  }).filter(m => m.yes != null);

  if (!parsedMarkets.length) return null;

  let outcome = null;
  let outcomeYes = null;
  const isSingleBinary = parsedMarkets.length === 1 && parsedMarkets[0].isBinaryYesNo;

  if (isSingleBinary) {
    const m = parsedMarkets[0];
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
      outcome = winners[0].label || winners[0].q || "是";
      outcomeYes = true;
    }
  }

  const closedRaw = raw.closedTime || raw.updatedAt || raw.endDate || "";
  const resolvedAt = isValidYmd(String(closedRaw).slice(0, 10))
    ? String(closedRaw).slice(0, 10)
    : (Date.parse(closedRaw) ? taipeiDate(Date.parse(closedRaw)) : null);

  return {
    id: String(raw.id),
    title: String(raw.title || "").trim(),
    cat: c.cat,
    url: raw.slug ? `https://polymarket.com/event/${raw.slug}` : "https://polymarket.com",
    end: isValidYmd(String(raw.endDate || "").slice(0, 10)) ? String(raw.endDate).slice(0, 10) : null,
    resolvedAt,
    vol,
    isSingleBinary,
    outcome,
    outcomeYes,
  };
}

// 根據歷史快照推算結算前機率與市場猜對與否；資料不足時誠實回傳 null
export function evaluateResolved(closedEv, histEntry) {
  const pts = Array.isArray(histEntry?.pts) ? histEntry.pts : [];
  const resDate = closedEv.resolvedAt || closedEv.end || null;

  // 優先找「結算日前最後一筆、且尚未變成 0/1」的點位，避免誤把已結算價格當成結算前機率
  const beforePts = resDate ? pts.filter(([d]) => d < resDate) : pts.slice(0, -1);
  const nonExtreme = beforePts.filter(([, p]) => p > 0.01 && p < 0.99);
  const chosen = nonExtreme.length ? nonExtreme[nonExtreme.length - 1]
    : (beforePts.length ? beforePts[beforePts.length - 1] : null);

  const preDate = chosen ? chosen[0] : null;
  const preProb = chosen ? normProb(chosen[1]) : null;
  const preOpt = histEntry?.opt ? String(histEntry.opt).trim() : null;

  let hit = null;
  if (closedEv.outcome != null && preProb != null) {
    if (closedEv.isSingleBinary && closedEv.outcomeYes != null) {
      if (preProb > 0.5) hit = closedEv.outcomeYes === true;
      else if (preProb < 0.5) hit = closedEv.outcomeYes === false;
      else hit = null; // 剛好 50% 五五波
    } else if (preOpt) {
      const norm = s => String(s || "").trim().toLowerCase();
      if (preProb > 0.5) {
        hit = norm(preOpt) === norm(closedEv.outcome);
      } else if (norm(preOpt) === norm(closedEv.outcome)) {
        // 多選項中領先選項即使 <=50% 仍猜中最高機率選項
        hit = true;
      } else {
        hit = false;
      }
    }
  }

  return {
    id: closedEv.id,
    title: closedEv.title,
    cat: closedEv.cat,
    url: closedEv.url,
    end: closedEv.end,
    resolvedAt: closedEv.resolvedAt,
    outcome: closedEv.outcome,
    outcomeYes: closedEv.outcomeYes,
    preProb,
    preDate,
    preOpt,
    hit,
  };
}

// 檔案大小控制：超過 maxBytes 時依序修剪最舊的非活躍事件、再修剪已結算筆數、最後壓縮最舊點位
export function trimHistoryToSize(data, { maxBytes = MAX_BYTES, activeIds = new Set() } = {}) {
  const out = {
    version: SCHEMA_VERSION,
    updated: data.updated ?? null,
    keepDays: data.keepDays ?? MAX_DAYS,
    events: { ...(data.events || {}) },
    resolved: Array.isArray(data.resolved) ? data.resolved.slice() : [],
  };
  const byteLen = () => Buffer.byteLength(JSON.stringify(out), "utf8");
  if (byteLen() <= maxBytes) return out;

  // 1. 先移除最舊的非活躍事件
  const inactive = Object.entries(out.events)
    .filter(([id]) => !activeIds.has(id))
    .map(([id, ev]) => [id, ev?.pts?.at(-1)?.[0] || ""])
    .sort((a, b) => a[1].localeCompare(b[1]));
  for (const [id] of inactive) {
    if (byteLen() <= maxBytes) break;
    delete out.events[id];
  }
  if (byteLen() <= maxBytes) return out;

  // 2. 修剪已結算回顧（保留最新）
  while (out.resolved.length > 10 && byteLen() > maxBytes) {
    out.resolved.pop();
  }
  if (byteLen() <= maxBytes) return out;

  // 3. 若仍超過，逐步縮減各事件點位上限（從較舊的點位裁起）
  for (const cap of [120, 90, 60, 30, 14]) {
    if (byteLen() <= maxBytes) break;
    for (const id of Object.keys(out.events)) {
      const ev = out.events[id];
      if (Array.isArray(ev?.pts) && ev.pts.length > cap) {
        out.events[id] = { ...ev, pts: ev.pts.slice(-cap) };
      }
    }
  }
  return out;
}

// 合併今日進行中事件與已結算事件到既有歷史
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
  const prevEvents = prevData?.events && typeof prevData.events === "object" ? prevData.events : {};
  const nextEvents = {};

  // 1. 保留既有事件中仍在保留期內的點位
  for (const [id, entry] of Object.entries(prevEvents)) {
    const pts = sanitizePts(entry?.pts, { cutoffDate, maxDays: keepDays });
    if (!pts.length) continue;
    nextEvents[id] = {
      title: String(entry.title || "").trim(),
      cat: String(entry.cat || "").trim(),
      url: String(entry.url || "https://polymarket.com").trim(),
      end: entry.end || null,
      opt: String(entry.opt || "是").trim(),
      pts,
    };
  }

  // 2. 寫入今日進行中事件快照
  const activeIds = new Set();
  for (const ev of Array.isArray(activeEvents) ? activeEvents : []) {
    const id = String(ev?.id ?? "").trim();
    if (!id) continue;
    const primary = pickPrimaryMarket(ev);
    if (!primary) continue;
    activeIds.add(id);
    const prevPts = nextEvents[id]?.pts || [];
    const pts = sanitizePts([...prevPts, [today, primary.prob]], { cutoffDate, maxDays: keepDays });
    nextEvents[id] = {
      title: String(ev.title || nextEvents[id]?.title || "").trim(),
      cat: String(ev.cat || nextEvents[id]?.cat || "").trim(),
      url: String(ev.url || nextEvents[id]?.url || "https://polymarket.com").trim(),
      end: ev.end || nextEvents[id]?.end || null,
      opt: primary.opt,
      pts,
    };
  }

  // 3. 事件數量上限修剪（活躍事件優先，其餘依最後快照日期降冪保留）
  const entries = Object.entries(nextEvents);
  if (entries.length > maxEvents) {
    entries.sort((a, b) => {
      const aa = activeIds.has(a[0]) ? 1 : 0;
      const ba = activeIds.has(b[0]) ? 1 : 0;
      if (aa !== ba) return ba - aa;
      const da = a[1].pts.at(-1)?.[0] || "";
      const db = b[1].pts.at(-1)?.[0] || "";
      return db.localeCompare(da);
    });
    const trimmed = {};
    for (const [id, ev] of entries.slice(0, maxEvents)) trimmed[id] = ev;
    for (const id of Object.keys(nextEvents)) delete nextEvents[id];
    Object.assign(nextEvents, trimmed);
  }

  // 4. 合併已結算事件回顧
  const resMap = new Map();
  for (const r of Array.isArray(prevData?.resolved) ? prevData.resolved : []) {
    if (!r || !r.id) continue;
    const d = r.resolvedAt || r.end || "";
    if (d && cutoffDate && d < cutoffDate) continue;
    resMap.set(String(r.id), r);
  }
  for (const rawClosed of Array.isArray(closedEvents) ? closedEvents : []) {
    const c = rawClosed?.outcome !== undefined ? rawClosed : normClosedEvent(rawClosed);
    if (!c || !c.id) continue;
    if (c.resolvedAt && cutoffDate && c.resolvedAt < cutoffDate) continue;
    const histEntry = nextEvents[c.id] || prevEvents[c.id] || null;
    const prevRec = resMap.get(c.id);
    const evaluated = evaluateResolved(c, histEntry);
    // 若既有紀錄已有結算前快照而新計算沒有，保留既有結算前快照與判斷
    if (prevRec && prevRec.preProb != null && evaluated.preProb == null) {
      resMap.set(c.id, {
        ...evaluated,
        preProb: prevRec.preProb,
        preDate: prevRec.preDate,
        preOpt: prevRec.preOpt,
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

// push 前語意合併遠端與本機 poly-history.json：保留雙方日期點位與已結算紀錄，並套用上限與檔案大小修剪
export function mergeHistoryData(
  remoteData,
  localData,
  { now, keepDays = MAX_DAYS, maxEvents = MAX_EVENTS, maxResolved = MAX_RESOLVED, maxBytes = MAX_BYTES } = {}
) {
  const rUp = Date.parse(remoteData?.updated || "") || 0;
  const lUp = Date.parse(localData?.updated || "") || 0;
  const updated = rUp > lUp ? remoteData.updated : (localData?.updated ?? remoteData?.updated ?? null);
  const refIso = now || updated || new Date().toISOString();
  const today = taipeiDate(refIso);
  const cutoffDate = shiftYmd(today, -(keepDays - 1));

  const rEvents = remoteData?.events && typeof remoteData.events === "object" ? remoteData.events : {};
  const lEvents = localData?.events && typeof localData.events === "object" ? localData.events : {};
  const allIds = new Set([...Object.keys(rEvents), ...Object.keys(lEvents)]);
  const mergedEvents = {};

  for (const id of allIds) {
    const re = rEvents[id];
    const le = lEvents[id];
    // 較新檔案的 metadata 與同日點位優先
    const first = lUp >= rUp ? re : le;
    const second = lUp >= rUp ? le : re;
    const pts = sanitizePts([...(first?.pts || []), ...(second?.pts || [])], { cutoffDate, maxDays: keepDays });
    if (!pts.length) continue;
    const meta = second || first;
    mergedEvents[id] = {
      title: String(meta.title || first?.title || "").trim(),
      cat: String(meta.cat || first?.cat || "").trim(),
      url: String(meta.url || first?.url || "https://polymarket.com").trim(),
      end: meta.end || first?.end || null,
      opt: String(meta.opt || first?.opt || "是").trim(),
      pts,
    };
  }

  const evEntries = Object.entries(mergedEvents);
  if (evEntries.length > maxEvents) {
    evEntries.sort((a, b) => (b[1].pts.at(-1)?.[0] || "").localeCompare(a[1].pts.at(-1)?.[0] || ""));
    const keep = {};
    for (const [id, ev] of evEntries.slice(0, maxEvents)) keep[id] = ev;
    for (const id of Object.keys(mergedEvents)) delete mergedEvents[id];
    Object.assign(mergedEvents, keep);
  }

  const resMap = new Map();
  const addRes = list => {
    for (const r of Array.isArray(list) ? list : []) {
      if (!r || !r.id) continue;
      const d = r.resolvedAt || r.end || "";
      if (d && cutoffDate && d < cutoffDate) continue;
      const prev = resMap.get(String(r.id));
      if (!prev || (prev.preProb == null && r.preProb != null)) {
        resMap.set(String(r.id), r);
      } else if (r.outcome != null && prev.outcome == null) {
        resMap.set(String(r.id), r);
      }
    }
  };
  if (lUp >= rUp) { addRes(remoteData?.resolved); addRes(localData?.resolved); }
  else { addRes(localData?.resolved); addRes(remoteData?.resolved); }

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
  for (const g of got) {
    if (g.status !== "fulfilled" || !Array.isArray(g.value)) continue;
    for (const e of g.value) {
      if (seen.has(String(e.id))) continue;
      seen.add(String(e.id));
      const x = normClosedEvent(e);
      if (x) closed.push(x);
    }
  }
  return closed;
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
    const listed = git("ls-tree", "--name-only", `origin/${branch}`, "--", relPath).trim();
    if (!listed) return null;
    const raw = git("show", `origin/${branch}:${relPath}`);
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
    git("fetch", "-q", "origin", branch);
    const remoteData = readRemote();
    const merged = remoteData ? mergeHistoryData(remoteData, localData) : localData;
    git("reset", "--hard", "-q", `origin/${branch}`);
    writeFileSync(targetPath, JSON.stringify(merged) + "\n", "utf8");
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
  try {
    closedEvents = await fetchClosedImpl();
  } catch (err) {
    log(`::warning::抓取已結算事件失敗（不影響進行中快照）：${err?.message || err}`);
  }

  const next = updateHistory(prev, activeEvents, closedEvents, { now });
  const serialized = JSON.stringify(next) + "\n";
  await writeFileImpl(outPath, serialized, "utf8");
  const bytes = Buffer.byteLength(serialized, "utf8");
  log(`完成：進行中 ${activeEvents.length} 件、歷史累計 ${Object.keys(next.events).length} 件、已結算回顧 ${next.resolved.length} 件（${(bytes / 1024).toFixed(1)} KB）`);
  return { updated: true, data: next, bytes };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const entry = process.argv.includes("--push") ? pushMergedHistory : main;
  entry().catch(e => {
    console.error("::error::預測市場機率歷史快照失敗：" + (e?.stack || e?.message || e));
    process.exitCode = 1;
  });
}
