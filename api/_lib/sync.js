// 雲端同步與 Telegram 提醒：給 learner/watch.html「工具 → 備份同步」使用。
// 需要在 Vercel 設定：
//   Upstash Redis（Vercel 的 Storage → Upstash for Redis，連到這個專案會自動加 KV_REST_API_URL、KV_REST_API_TOKEN；也接受 UPSTASH_REDIS_REST_URL／TOKEN）
//   TELEGRAM_BOT_TOKEN（選用：用 @BotFather 建立機器人取得；收盤後的提醒推播用）
// 沒設定時 cfg 會回 kv:false，網頁只提供「匯出／匯入備份檔」。
// 同步碼由瀏覽器產生（亂數 24 字），伺服器只存它的 SHA-256；知道同步碼才讀寫得到資料，所以同步碼要像密碼一樣保管。
// POST /api/sync { op: "push", id, data, base?, force? }   上傳（覆蓋）；data 是瀏覽器裡 kline: 開頭的設定與紀錄，最多 900KB；base＝這台上次同步時雲端的時間，雲端比它新就回 409 conflict（force: true 才覆蓋）
// POST /api/sync { op: "pull", id }         下載
// POST /api/sync { op: "tgbind", id }       找機器人收到的「/start 綁定碼」，記下 chat id 並回一則確認訊息
// POST /api/sync { op: "tgtest", id }       送一則測試訊息
// POST /api/sync { op: "tgoff", id }        解除 Telegram 綁定
// POST /api/sync { op: "wpsub", id, sub }   綁定瀏覽器推播（sub 是 PushSubscription.toJSON()，只接受各家推播服務的網址；api/_lib/webpush.js）
// POST /api/sync { op: "wptest", id }       送一則測試推播
// POST /api/sync { op: "wpoff", id }        解除瀏覽器推播
// GET  /api/sync?op=cfg                     { kv, tg, bot, wp, wpKey }（wpKey 是 VAPID 公鑰，本來就要公開給瀏覽器訂閱用）
// GET  /api/sync?op=mon&date=YYYY-MM-DD     伺服器盤中巡檢的事件與執行紀錄 { kv, events, runs }（scripts/monitor.mjs 寫入；沒設定 KV 時 kv:false）
// POST /api/sync { op: "waitlist", email, plan }  KLineLab Pro 候補名單（pro.html）：存在 KV 的 waitlist 雜湊（email → 時間、方案），同一個 IP 每小時最多 5 次
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { userMsg } from "./_err.js";
import { wpOn, wpPublicKey, cleanSub, sendPush } from "./webpush.js";

const KV_URL = () => (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "").trim().replace(/\/$/, "");
const KV_TOKEN = () => (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
const TG = () => (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const MAX = 900 * 1024, KEEP = 400 * 86400; // 同步資料 400 天沒更新就自動刪掉（每次上傳都會重新計時）
export const hashId = id => createHash("sha256").update(String(id)).digest("hex");
export const bindTok = h => h.slice(0, 24);
// 優先採用邊緣反向代理（如 Vercel Edge）提供的 x-real-ip，防止攻擊者藉由偽造 x-forwarded-for 標頭繞過限流
export const ipOf = req => {
  const h = req?.headers || {};
  const realIp = String(h["x-real-ip"] || "").trim();
  if (realIp && realIp !== "?") return realIp;
  const fwd = String(h["x-forwarded-for"] || "").trim();
  if (fwd) {
    const parts = fwd.split(",").map(s => s.trim()).filter(Boolean);
    return parts[0] || "?";
  }
  return req?.socket?.remoteAddress || "?";
};
export const okId = id => /^[A-Za-z0-9_-]{20,64}$/.test(String(id || ""));

export const kvOn = () => !!(KV_URL() && KV_TOKEN());
export async function kv(...cmd) {
  const r = await fetch(KV_URL(), { method: "POST", headers: { Authorization: `Bearer ${KV_TOKEN()}`, "Content-Type": "application/json" }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(10000) });
  const j = await r.json().catch(() => null); if (!r.ok || j?.error) throw new Error(j?.error || `KV HTTP ${r.status}`); return j.result;
}
// 計數器加一並確保有過期時間：INCR 成功但 EXPIRE 失敗時鍵會永遠留著（沒帶時間的鍵，例如候補名單 wl:ip，會變成永久封鎖），之後每 20 次檢查一次補上
export async function incrTtl(k, ttl) { const n = await kv("INCR", k); if (n === 1 || (n % 20 === 0 && (await kv("TTL", k)) === -1)) await kv("EXPIRE", k, ttl); return n; }
export function redactTelegramSecrets(str, token) {
  if (!str) return "";
  let s = String(str);
  if (token) s = s.replaceAll(token, "[REDACTED_TOKEN]");
  // 徹底過濾任何可能出現在 URL 或錯誤訊息中的 Telegram bot token (格式如 /bot123456:ABC-DEF...)
  s = s.replace(/\/bot[0-9]+:[A-Za-z0-9_-]+/g, "/bot[REDACTED_TOKEN]");
  return s;
}

export function sanitizeTelegramError(err, token) {
  if (!err) return new Error("Unknown Telegram Error");
  const rawMsg = err.message || String(err);
  const safeMsg = redactTelegramSecrets(rawMsg, token);
  const safeErr = new Error(safeMsg);

  if (err.name) safeErr.name = redactTelegramSecrets(err.name, token);
  if (err.code) safeErr.code = redactTelegramSecrets(err.code, token);
  if (err.status) safeErr.status = err.status;
  if (err.stack) safeErr.stack = redactTelegramSecrets(err.stack, token);

  // 深度清洗 cause 鏈，確保原始未脫敏之物件絕不外流
  if (err.cause) {
    const rawCause = err.cause;
    const causeMsg = redactTelegramSecrets(rawCause?.message || String(rawCause), token);
    const cleanCause = new Error(causeMsg);
    if (rawCause?.name) cleanCause.name = redactTelegramSecrets(rawCause.name, token);
    if (rawCause?.code) cleanCause.code = redactTelegramSecrets(rawCause.code, token);
    if (rawCause?.status) cleanCause.status = rawCause.status;
    if (rawCause?.stack) cleanCause.stack = redactTelegramSecrets(rawCause.stack, token);
    cleanCause.toJSON = () => ({
      name: cleanCause.name,
      message: cleanCause.message,
      code: cleanCause.code
    });
    safeErr.cause = cleanCause;
  }

  // 避免 JSON 序列化洩漏
  safeErr.toJSON = () => ({
    name: safeErr.name,
    message: safeErr.message,
    code: safeErr.code,
    status: safeErr.status,
    cause: safeErr.cause ? (typeof safeErr.cause.toJSON === "function" ? safeErr.cause.toJSON() : safeErr.cause.message) : undefined
  });

  return safeErr;
}

export async function tg(method, body) {
  const token = TG();
  if (!token) throw new Error("尚未設定 TELEGRAM_BOT_TOKEN");
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(10000)
    });
    const j = await r.json().catch(() => null);
    if (!j?.ok) {
      const desc = j?.description ? redactTelegramSecrets(j.description, token) : `Telegram HTTP ${r.status}`;
      const apiErr = new Error(desc);
      apiErr.status = r.status;
      throw apiErr;
    }
    return j.result;
  } catch (err) {
    throw sanitizeTelegramError(err, token);
  }
}
let botName = null;
// 提醒用的摘要：指標提醒、價格提醒、股票名稱、追蹤對象；有綁 Telegram 才放進 alerts 清單，收盤後的排程只讀這份
export function alertDoc(data, chat, wp = false) {
  const g = k => { try { return JSON.parse(data?.[ `kline:${k}` ] ?? "null"); } catch { return null; } };
  const rules = (g("watch:irules") || []).filter(r => r?.on && r.code && r.cond).map(r => ({ code: r.code, cond: r.cond, p: r.p ?? null }));
  const price = Object.entries(g("watch:alerts") || {}).map(([code, a]) => ({ code, up: a?.up ?? null, dn: a?.dn ?? null })).filter(a => a.up || a.dn);
  // 追蹤：國會議員、13F 機構（情報局「大戶國會 → 我的追蹤」），加上庫存台股（內部人轉讓申報）
  const F = g("watch:follow") || {}, ids = k => Object.keys(F[k] || {}).filter(x => typeof x === "string" && x.length < 80).slice(0, 50);
  const follow = { cong: ids("cong"), f13: ids("f13"), ins: [...new Set([...Object.keys(g("watch:hold") || {}), ...Object.keys(F.ins || {})])].filter(c => /^\d{4,6}[A-Z]?$/.test(c)).slice(0, 100) };
  // 事件提醒（工具 → 提醒 → 事件提醒）：營收公布、三率三升、法說會前一天、ETF 換股、每日早報、收盤重點；範圍是庫存台股（選「庫存＋自選」時加上自選）
  const E = g("watch:evalert") || {}, on = ["rev", "pm3", "conf", "etf", "brief", "close", "mon"].filter(k => E[k] === true), hold = g("watch:hold") || {};
  // 收盤重點（今日重點卡）：自選＋庫存全部（台股、美股都算）
  const mine = on.includes("close") ? [...new Set([...Object.keys(hold).filter(c => !hold[c]?.demo), ...(g("watch:groups") || []).flatMap(x => (Array.isArray(x?.list) ? x.list : []))])].filter(c => typeof c === "string" && /^(\d{4,6}[A-Z]?|[A-Z][A-Z.-]{0,6})$/.test(c)).slice(0, 200) : [];
  const evCodes = on.length ? [...new Set([...Object.keys(hold).filter(c => !hold[c]?.demo), ...(E.scope === "all" ? (g("watch:groups") || []).flatMap(x => (Array.isArray(x?.list) ? x.list : [])) : [])])].filter(c => typeof c === "string" && /^\d{4,6}[A-Z]?$/.test(c)).slice(0, 150) : [];
  // 盤中警示（scripts/monitor.mjs）：庫存台股（不含範例）＋自選台股，和網頁的盤中監控同一個範圍
  const mon = on.includes("mon") ? [...new Set([...Object.keys(hold).filter(c => !hold[c]?.demo), ...(g("watch:groups") || []).flatMap(x => (Array.isArray(x?.list) ? x.list : []))])].filter(c => typeof c === "string" && /^\d{4,6}[A-Z]?$/.test(c)).slice(0, 150) : [];
  return { chat: chat || null, ...(wp ? { wp: true } : {}), rules: rules.slice(0, 100), price: price.slice(0, 100), names: g("watch:names") || {}, follow, ev: { on, codes: evCodes, mine, mon } };
}
// 有任何要檢查的東西才放進收盤後的推播清單（早報只要勾了就算，沒有庫存也有大盤的部分）
export const docHas = d => !!(d.rules.length || d.price.length || d.follow?.cong.length || d.follow?.f13.length || d.follow?.ins.length || d.ev?.on.includes("brief") || d.ev?.on.includes("mon") || (d.ev?.on.includes("close") && d.ev.mine?.length) || (d.ev?.on.length && d.ev.codes.length));

// 伺服器盤中巡檢（scripts/monitor.mjs）在 KV 的資料：mon:<日期>（雜湊，事件 id → JSON，30 天過期）、mon:<日期>:runs（執行紀錄）
export const monKey = d => `mon:${d}`;
// Upstash 的 HGETALL 回 [欄位, 值, 欄位, 值…]；記憶體替身可能回物件，兩種都接受
export const hashObj = r => (Array.isArray(r) ? Object.fromEntries(r.reduce((a, v, i) => (i % 2 ? a[a.length - 1].push(v) : a.push([v]), a), [])) : r || {});
// 公開給網頁的事件：只留行情欄位，通知紀錄只留管道、時間、成功與否、人數
export function monPublic(raw) {
  return Object.values(hashObj(raw)).map(v => { try { return JSON.parse(v); } catch { return null; } }).filter(e => e?.id).slice(0, 200)
    .map(({ id, type, code, dir, level, sev, title, msg, px, pct, first, last, state, snaps, notified }) => ({ id, type, code, dir, level, sev, title, msg, px, pct, first, last, state, snaps: (snaps || []).slice(-20), notified: (notified || []).map(n => ({ ch: n.ch, at: n.at, ok: !!n.ok, n: n.n || 0, ...(n.err ? { err: String(n.err).slice(0, 80) } : {}) })), origin: "server" }));
}
// 執行紀錄：last 最後一次巡檢、lastOk 最後成功、streak 連續失敗、badN／badTxt 這輪有問題的報價、skip／skipAt 略過的原因（closed 休市、unknown 交易日待確認、notoday 加權報價不是今天）
export function monRuns(raw) {
  const r = hashObj(raw); if (!r.last && !r.skipAt) return null; const n = k => +r[k] || 0, s = k => (r[k] ? String(r[k]).slice(0, 80) : "");
  return { last: n("last"), lastOk: n("lastOk"), ok: n("ok"), fail: n("fail"), streak: n("streak"), err: s("err"), badN: n("badN"), badTxt: s("badTxt"), skip: ["closed", "unknown", "notoday"].includes(r.skip) ? r.skip : "", skipAt: n("skipAt") };
}

// 更新通知名單的保存期限：登記後最多 365 天，到期刪除（新增登記時順便清，見 waitlistExpired）
export const WL_KEEP_MS = 365 * 86400e3;
// 名單裡已經超過保存期限的 email（raw 是 HGETALL 的結果；at 讀不到的也算過期，不留來路不明的資料）
export function waitlistExpired(raw, now = Date.now()) {
  return Object.entries(hashObj(raw)).filter(([, v]) => { try { const at = +JSON.parse(v).at; return !(at > 0) || now - at > WL_KEEP_MS; } catch { return true; } }).map(([k]) => k);
}
// 候補名單的一筆：email 轉小寫並檢查格式，方案只收 pro／team
export function waitlistEntry(email, plan, now = Date.now()) {
  const e = String(email || "").trim().toLowerCase(); if (e.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return null;
  return { email: e, doc: JSON.stringify({ at: now, plan: ["team", "pro", "beta"].includes(plan) ? plan : "beta" }) };
}
// 取消通知要證明是當初登記的人（#393 SEC-04）：登記時發一組隨機取消憑證給那個瀏覽器，名單裡只存它的雜湊；
// 取消時要帶憑證，雜湊對得上才刪。只知道別人的 Email 不能取消對方的登記。
export const WL_NO_CANCEL = "沒有找到可以取消的登記：取消要在當初登記的瀏覽器操作；換了裝置、清過瀏覽器資料或更早以前登記的，請用頁面上的意見回饋聯絡我們刪除。";
// 原子的「比對後刪除」：欄位內容含有這組憑證的雜湊才 HDEL（Upstash REST 支援 EVAL）
// 原子的「值沒變才刪」：欄位內容和先前讀到的完全相同才 HDEL（過期清除用，ChatGPT 重審 #416：讀完到刪除之間有人重登記就不刪）
export const WL_DEL_EQ_LUA = "if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then return redis.call('HDEL', KEYS[1], ARGV[1]) end return 0";
const wlDelIfSame = (email, old) => kv("EVAL", WL_DEL_EQ_LUA, "1", "waitlist", email, old);
export async function waitlistCleanup() { const all = hashObj(await kv("HGETALL", "waitlist")); for (const e of waitlistExpired(all)) await wlDelIfSame(e, all[e]); }
export const WL_DEL_LUA = "local v = redis.call('HGET', KEYS[1], ARGV[1]) if v and string.find(v, ARGV[2], 1, true) then return redis.call('HDEL', KEYS[1], ARGV[1]) end return 0";
export const wlTokHash = tok => createHash("sha256").update("klinelab:wl-cancel:v1:" + String(tok)).digest("hex");
export function wlTokOk(doc, tok) {
  let th; try { th = JSON.parse(doc || "null")?.th; } catch { return false; }
  if (typeof th !== "string" || typeof tok !== "string" || !/^[0-9a-f]{32}$/.test(tok)) return false;
  const a = Buffer.from(th, "hex"), b = Buffer.from(wlTokHash(tok), "hex"); return a.length === b.length && timingSafeEqual(a, b);
}
// Telegram 或瀏覽器推播有一個還綁著，就照雲端資料重建收盤後／盤中的推播設定；都沒了就從清單移除
async function refreshDoc(h, key) {
  const chat = await kv("GET", `tg:${h}`), wp = !!(await kv("GET", `wp:${h}`)); let data = null;
  if (chat || wp) { try { data = JSON.parse((await kv("GET", key)) || "null")?.data; } catch {} }
  const doc = data ? alertDoc(data, chat, wp) : null;
  if (doc && docHas(doc)) { await kv("SET", `alert:${h}`, JSON.stringify(doc)); await kv("SADD", "alerts", h); } else { await kv("DEL", `alert:${h}`); await kv("SREM", "alerts", h); }
}
export default async function handler(req, res) {
  let b; try { b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {}; } catch { return res.status(400).json({ ok: false, error: "資料格式不對" }); }
  const q = req.query || {}, op = b.op || q.op;
  const hasKv = !!(KV_URL() && KV_TOKEN()), hasTg = !!TG();
  if (op === "cfg") {
    if (hasTg && !botName) { try { botName = (await tg("getMe")).username; } catch {} }
    // limiter：AI 限流是全站共用（KV）還是每個執行個體各自計算（沒有 KV，_limit.js 退回記憶體保守上限，不能當成全站統一配額）；只回狀態，不回任何設定值
    return res.status(200).json({ ok: true, kv: hasKv, tg: hasTg && hasKv, bot: botName, wp: wpOn() && hasKv, wpKey: wpOn() && hasKv ? wpPublicKey() : null, limiter: hasKv ? "shared" : "per_instance" });
  }
  if (op === "mon") { // 伺服器盤中巡檢的事件（公開的行情事件，不含任何使用者資料）
    const date = String(q.date || ""); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ ok: false, error: "日期格式不對" });
    if (!hasKv) return res.status(200).json({ ok: true, kv: false, events: [], runs: null });
    try { const [ev, runs] = await Promise.all([kv("HGETALL", monKey(date)), kv("HGETALL", `${monKey(date)}:runs`)]);
      res.setHeader?.("Cache-Control", "public, max-age=30, s-maxage=60");
      return res.status(200).json({ ok: true, kv: true, events: monPublic(ev), runs: monRuns(runs) }); }
    catch (e) { return res.status(200).json({ ok: false, error: userMsg(e, "雲端儲存暫時連不到", "sync") }); }
  }
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "請用 POST" });
  // reason：not_configured＝伺服器沒設定（要管理者到 Vercel 設定）；unavailable＝有設定但暫時連不到（稍後重試會恢復）
  if (!hasKv) return res.status(200).json({ ok: false, reason: "not_configured", error: "伺服器還沒設定雲端儲存（Upstash Redis），目前只能用匯出／匯入備份檔。" });
  if (op === "waitlist") {
    const w = waitlistEntry(b.email, b.plan); if (!w) return res.status(400).json({ ok: false, error: "Email 格式不對" });
    try { const rk = `wl:ip:${hashId(ipOf(req)).slice(0, 16)}`, n = await incrTtl(rk, 3600);
      if (n > 5) return res.status(429).json({ ok: false, error: "太多次了，請一小時後再試" });
      const cur = await kv("HGET", "waitlist", w.email);
      // remove：取消通知，要帶登記時拿到的取消憑證，雜湊對得上才刪。
      // 名單裡沒有這個 Email、憑證不對、舊版登記沒有憑證，一律回同樣的 403（ChatGPT 審查 #416 P2：狀態碼不能拿來試探名單裡有誰）
      if (b.remove) {
        // 比對與刪除要一起做（ChatGPT 重審 #416 P2）：只在欄位裡的雜湊仍是這組憑證時才刪，中間有人過期重登記就不會刪到新的登記
        if (cur && wlTokOk(cur, b.tok) && +(await kv("EVAL", WL_DEL_LUA, "1", "waitlist", w.email, `"th":"${wlTokHash(b.tok)}"`)) === 1) return res.status(200).json({ ok: true, removed: true });
        return res.status(403).json({ ok: false, error: WL_NO_CANCEL });
      }
      // 登記：一律回一組取消憑證，外面分不出這個 Email 原本有沒有登記（ChatGPT 審查 #416 P2）。
      // 名單裡已經有、還在保存期限內（包含舊版沒有憑證的登記）：不覆蓋、不補發，回的是沒有存起來的憑證，不能拿來取消
      //（ChatGPT 審查 #416 P1：舊資料補發憑證等於讓知道 Email 的人接管別人的登記）
      const decoy = () => res.status(200).json({ ok: true, tok: randomBytes(16).toString("hex") });
      // 這個瀏覽器帶著同一個 Email 原本的憑證、而且還有效：回同一組（瀏覽器才知道原本那組仍可用，不會被換成不能用的）
      if (cur && !waitlistExpired({ [w.email]: cur }).length) return wlTokOk(cur, b.tok) ? res.status(200).json({ ok: true, tok: b.tok }) : decoy();
      if (cur) await wlDelIfSame(w.email, cur); // 過了保存期限：刪掉剛讀到的那筆舊資料再登記（已被別人換成新的就不刪，下面 HSETNX 會失敗、照已登記處理）
      const tok = randomBytes(16).toString("hex");
      // HSETNX：名單裡沒有才寫，兩個請求同時登記時不會互相蓋掉憑證（ChatGPT 審查 #416 P2）；沒寫進去就跟已登記一樣處理
      if (!(await kv("HSETNX", "waitlist", w.email, JSON.stringify({ ...JSON.parse(w.doc), th: wlTokHash(tok) })))) return decoy();
      // 大約每 20 次登記清一次過期資料（名單很小，HGETALL 一次就好）
      // 逐筆「值沒變才刪」：讀完清單到刪除之間剛好有人重登記，新的登記不會被清掉
      if (Math.random() < 0.05) { try { await waitlistCleanup(); } catch {} }
      return res.status(200).json({ ok: true, tok }); }
    catch (e) { return res.status(200).json({ ok: false, error: userMsg(e, "雲端儲存暫時連不到，請稍後再試", "sync") }); }
  }
  if (!okId(b.id)) return res.status(400).json({ ok: false, error: "同步碼格式不對" });
  const h = hashId(b.id), key = `sync:${h}`;
  const ipHash = hashId(ipOf(req)).slice(0, 16);
  const hr = Math.floor(Date.now() / 3600e3);
  try {
    if (op === "push") {
      // 每個 IP 每小時最多上傳 30 次：避免被人用程式一直塞新的同步碼，把雲端空間塞滿
      const rk = `sp:ip:${ipHash}:${hr}`, n = await incrTtl(rk, 3600);
      if (n > 30) return res.status(429).json({ ok: false, error: "上傳太頻繁了，請一小時後再試" });
      const data = b.data && typeof b.data === "object" && !Array.isArray(b.data) ? b.data : null; if (!data) return res.status(400).json({ ok: false, error: "沒有資料或資料格式不對" });
      // 版本檢查：網頁帶 base（這台上次同步時雲端的時間）；雲端已經被別台裝置更新過（at > base）就不覆蓋，回 409 讓使用者選。force＝使用者確認要用這台蓋掉。舊版網頁沒帶 base 照舊直接覆蓋
      // 「檢查再寫入」不是原子操作：兩台同時上傳、都看到雲端還是 base，會兩個都通過檢查、後寫的悄悄蓋掉先寫的（#262 SEC-05）。
      // 要做版本檢查的上傳先拿一把短暫的鎖（SET NX，10 秒後自動失效）；拿不到就回 409 busy（另一台正在上傳），稍後重試時就會看到對方寫入後的新版本而回 conflict。
      const base = b.base == null ? null : Number(b.base), versioned = base != null && Number.isFinite(base) && b.force !== true;
      const dev = String(b.dev || "").slice(0, 40), mkBody = at => JSON.stringify({ at, dev, data });
      const size = mkBody(Date.now()).length; if (size > MAX) return res.status(413).json({ ok: false, error: `資料太大（${Math.round(size / 1024)}KB，上限 900KB）` });
      const lockKey = `sync:lock:${h}`, lockTok = `${Date.now()}:${Math.random().toString(36).slice(2)}`; let locked = false, at;
      if (versioned) { locked = (await kv("SET", lockKey, lockTok, "NX", "EX", 10)) === "OK"; if (!locked) return res.status(409).json({ ok: false, busy: true, error: "另一台裝置正在上傳，請幾秒後再試" }); }
      try {
        if (versioned) { const cur = await kv("GET", key); let c = null; try { c = cur ? JSON.parse(cur) : null; } catch {} if (c && +c.at > base) return res.status(409).json({ ok: false, conflict: true, at: +c.at, dev: String(c.dev || ""), error: "雲端有另一台裝置比較新的資料" }); }
        at = Date.now(); await kv("SET", key, mkBody(at), "EX", KEEP);
      } finally { if (locked) { try { if ((await kv("GET", lockKey)) === lockTok) await kv("DEL", lockKey); } catch { /* 鎖 10 秒後自己失效 */ } } }
      const chat = await kv("GET", `tg:${h}`), wp = !!(await kv("GET", `wp:${h}`));
      if (chat || wp) { const doc = alertDoc(data, chat, wp); if (docHas(doc)) { await kv("SET", `alert:${h}`, JSON.stringify(doc)); await kv("SADD", "alerts", h); } else { await kv("DEL", `alert:${h}`); await kv("SREM", "alerts", h); } }
      return res.status(200).json({ ok: true, at, tg: !!chat, wp });
    }
    if (op === "pull") {
      // 1. IP 總下載頻率限制（每 IP 每小時最多 60 次）
      const rk = `pl:ip:${ipHash}:${hr}`, n = await incrTtl(rk, 3600);
      if (n > 60) return res.status(429).json({ ok: false, error: "讀取太頻繁了，請一小時後再試" });

      // 2. 暴力破解防護：每個 IP 失敗嘗試次數限制（每小時最多 15 次失敗）
      const fk = `pl:fail:${ipHash}:${hr}`;
      const failCount = +(await kv("GET", fk) || 0);
      if (failCount >= 15) return res.status(429).json({ ok: false, error: "錯誤嘗試次數過多，請一小時後再試" });

      const v = await kv("GET", key);
      if (!v) {
        const fn = await incrTtl(fk, 3600);
        return res.status(200).json({ ok: false, error: "雲端沒有這個同步碼的資料" });
      }
      let j;
      try { j = JSON.parse(v); } catch { return res.status(200).json({ ok: false, error: "同步資料格式毀損" }); }
      // 3. 過期檢查（KEEP 為 400 天）
      if (j?.at && (Date.now() - j.at > KEEP * 1000)) {
        return res.status(200).json({ ok: false, error: "同步資料已過期" });
      }
      return res.status(200).json({ ok: true, ...j, tg: !!(await kv("GET", `tg:${h}`)), wp: !!(await kv("GET", `wp:${h}`)) });
    }
    if (op === "tgbind") {
      // 頻率限制：每個 IP 每小時最多嘗試 10 次
      const rk = `tgb:ip:${ipHash}:${hr}`, n = await incrTtl(rk, 3600);
      if (n > 10) return res.status(429).json({ ok: false, error: "綁定嘗試太頻繁了，請稍後再試" });

      if (!hasTg) return res.status(200).json({ ok: false, reason: "tg_not_configured", error: "伺服器還沒設定 Telegram 推播" });
      const tok = bindTok(h), ups = await tg("getUpdates", { limit: 100, allowed_updates: ["message"] });
      const m = [...ups].reverse().find(u => String(u.message?.text || "").trim() === `/start ${tok}`);
      if (!m) return res.status(200).json({ ok: false, error: "還沒收到綁定訊息：請先點連結開啟機器人並按「開始（Start）」，再回來按完成綁定。" });
      const chat = m.message.chat.id; await kv("SET", `tg:${h}`, String(chat));
      await tg("sendMessage", { chat_id: chat, text: "✅ K線看盤已綁定。收盤後符合你設定的指標或價格提醒時，會在這裡通知你。" });
      const v = await kv("GET", key); if (v) { const doc = alertDoc(JSON.parse(v).data, String(chat), !!(await kv("GET", `wp:${h}`))); if (docHas(doc)) { await kv("SET", `alert:${h}`, JSON.stringify(doc)); await kv("SADD", "alerts", h); } }
      return res.status(200).json({ ok: true });
    }
    if (op === "tgtest") {
      // 頻率限制：每個同步碼每 10 分鐘最多發送 3 次測試訊息，避免濫發
      const tenMin = Math.floor(Date.now() / 600e3);
      const rk = `tgt:h:${h.slice(0, 16)}:${tenMin}`, n = await incrTtl(rk, 600);
      if (n > 3) return res.status(429).json({ ok: false, error: "測試訊息發送太頻繁，請稍後再試" });
      if (!hasTg) return res.status(200).json({ ok: false, reason: "tg_not_configured", error: "伺服器還沒設定 Telegram 推播" }); // 沒設定就明說，不要回「暫時連不到」

      const chat = await kv("GET", `tg:${h}`); if (!chat) return res.status(200).json({ ok: false, error: "還沒綁定 Telegram" });
      await tg("sendMessage", { chat_id: chat, text: "🔔 測試通知：K線看盤的提醒會像這樣送到這裡。" });
      return res.status(200).json({ ok: true });
    }
    if (op === "tgoff") {
      // 頻率限制：每個 IP 每小時最多 15 次解除綁定
      const rk = `tgo:ip:${ipHash}:${hr}`, n = await incrTtl(rk, 3600);
      if (n > 15) return res.status(429).json({ ok: false, error: "操作太頻繁，請稍後再試" });

      await kv("DEL", `tg:${h}`); await refreshDoc(h, key);
      return res.status(200).json({ ok: true });
    }
    if (op === "wpsub") {
      const rk = `wps:ip:${ipHash}:${hr}`, n = await incrTtl(rk, 3600);
      if (n > 15) return res.status(429).json({ ok: false, error: "操作太頻繁，請稍後再試" });
      if (!wpOn()) return res.status(200).json({ ok: false, reason: "wp_not_configured", error: "伺服器還沒設定瀏覽器推播" });
      const sub = cleanSub(b.sub); if (!sub) return res.status(400).json({ ok: false, error: "這個瀏覽器的推播訂閱格式不對" });
      if (!(await kv("GET", key))) return res.status(200).json({ ok: false, error: "雲端還沒有這個同步碼的資料，先上傳一次" });
      await kv("SET", `wp:${h}`, JSON.stringify(sub), "EX", KEEP); await refreshDoc(h, key);
      const r = await sendPush(sub, { title: "K線看盤", body: "✅ 瀏覽器推播已開啟。收盤提醒、盤中警示會像這樣送到這台裝置。" }).catch(() => null);
      // 剛綁定就回報失效：刪掉這個訂閱、更新提醒索引，請使用者重新開啟（Codex 審查 #374 P2）
      if (r?.gone) { await kv("DEL", `wp:${h}`); await refreshDoc(h, key); return res.status(200).json({ ok: false, gone: true, error: "這個推播訂閱已經失效，請重新開啟推播" }); }
      return res.status(200).json({ ok: true, sent: !!r?.ok });
    }
    if (op === "wptest") {
      const tenMin = Math.floor(Date.now() / 600e3), rk = `wpt:h:${h.slice(0, 16)}:${tenMin}`, n = await incrTtl(rk, 600);
      if (n > 3) return res.status(429).json({ ok: false, error: "測試推播太頻繁，請稍後再試" });
      if (!wpOn()) return res.status(200).json({ ok: false, reason: "wp_not_configured", error: "伺服器還沒設定瀏覽器推播" });
      let sub = null; try { sub = JSON.parse((await kv("GET", `wp:${h}`)) || "null"); } catch {}
      if (!sub) return res.status(200).json({ ok: false, error: "這個同步碼還沒開啟瀏覽器推播" });
      const r = await sendPush(sub, { title: "K線看盤", body: "🔔 測試推播：提醒會像這樣送到這台裝置。" });
      if (r.gone) { await kv("DEL", `wp:${h}`); await refreshDoc(h, key); return res.status(200).json({ ok: false, gone: true, error: "這個推播訂閱已經失效，請重新開啟推播" }); }
      return res.status(200).json(r.ok ? { ok: true } : { ok: false, error: `推播服務回應 ${r.status}` });
    }
    if (op === "wpoff") {
      const rk = `wpo:ip:${ipHash}:${hr}`, n = await incrTtl(rk, 3600);
      if (n > 15) return res.status(429).json({ ok: false, error: "操作太頻繁，請稍後再試" });
      await kv("DEL", `wp:${h}`); await refreshDoc(h, key);
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ ok: false, error: "不認得的 op" });
  } catch (e) {
    return res.status(200).json({ ok: false, reason: "unavailable", error: userMsg(e, "雲端儲存或 Telegram 暫時連不到，請稍後再試", "sync") });
  }
}
