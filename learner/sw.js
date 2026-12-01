// 離線快取（PWA）：網站打開過一次之後，沒有網路時也能打開學堂、看盤，看到上次載入的資料。
// 頁面與程式（html、js、css）：先上網拿最新的，拿不到才用快取，所以部署新版時馬上生效，不會卡在舊版。
// 圖示、圖片、字型：先用快取。排程整理的資料（data/*.json）與變動慢的 API：先上網，失敗才用快取。
// 報價、分時、台指期等即時資料、雲端同步、AI、version.json（自動更新用）一律直接上網、不快取。
const C = "klinelab-v1", MAX_API = 400;
const LIVE = /^\/api\/(quote|intraday|futures|sync|chat|chart-read|import|podcast|status)\b/;
self.addEventListener("install", e => { e.waitUntil(caches.open(C).then(c => c.addAll(["./", "index.html", "watch.html"])).catch(() => {}).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(K => Promise.all(K.filter(k => k.startsWith("klinelab-") && k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
const put = (req, res) => { if (res.ok && res.type === "basic") { const cp = res.clone(); caches.open(C).then(c => c.put(req, cp)); } return res; };
async function trim() { const c = await caches.open(C), K = (await c.keys()).filter(r => new URL(r.url).pathname.startsWith("/api/")); for (const r of K.slice(0, Math.max(0, K.length - MAX_API))) await c.delete(r); }
const fromCache = async (req, opt) => (await caches.match(req, opt)) || null;
// 離線時回快取的 API：加上 swCachedAt（當時存起來的時間），頁面才知道這是舊資料、不會當成剛更新
async function apiFromCache(req) {
  const m = await fromCache(req); if (!m) return null;
  try { const j = await m.clone().json(); if (j && typeof j === "object" && !Array.isArray(j)) return new Response(JSON.stringify({ ...j, swCachedAt: Date.parse(m.headers.get("date")) || 0 }), { headers: { "Content-Type": "application/json" } }); } catch {}
  return m;
}
self.addEventListener("fetch", e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/_vercel/") || LIVE.test(u.pathname) || /version\.json$/.test(u.pathname) || req.cache === "no-store") return;
  if (req.mode === "navigate") { // 頁面：先上網；快取只存路徑（watch.html?embed=1… 都算同一頁），離線時用快取
    e.respondWith(fetch(req).then(r => put(u.pathname, r)).catch(async () => (await fromCache(u.pathname)) || (await fromCache(req, { ignoreSearch: true })) || (await fromCache("index.html")) || new Response("離線中，請連上網路後再試。", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } })));
    return;
  }
  if (/\.(png|jpe?g|svg|webp|ico|woff2?)$/i.test(u.pathname)) { e.respondWith(fromCache(req).then(m => m || fetch(req).then(r => put(req, r)))); return; }
  const api = u.pathname.startsWith("/api/");
  e.respondWith(fetch(req).then(r => { put(req, r); if (api && Math.random() < 0.05) trim(); return r; }).catch(async () => (await (api ? apiFromCache(req) : fromCache(req))) || (api ? new Response(JSON.stringify({ ok: false, error: "離線中，這份資料還沒有快取" }), { headers: { "Content-Type": "application/json" } }) : Response.error())));
});
// 推播與通知帶的網址：解析後一定要和本站同一個 origin，否則回首頁。
// 以前用 regex 只檢查字元，「//外站網域」這種省略協定的網址也會通過，點通知會被帶到外站（Codex 審查 #374 P2）
const siteUrl = u => { try { if (typeof u !== "string" || !u) return "./"; const x = new URL(u, self.registration.scope); return x.origin === self.location.origin ? x.href : "./"; } catch { return "./"; } };
// 瀏覽器推播（伺服器的收盤提醒、盤中警示；api/_lib/webpush.js）：內容是 { title, body, url, tag }，解不開就顯示固定文字（推播一定要顯示通知）
self.addEventListener("push", e => {
  let m = {}; try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data ? e.data.text() : "" }; }
  const url = siteUrl(m.url);
  e.waitUntil(self.registration.showNotification(String(m.title || "K線看盤").slice(0, 80), { body: String(m.body || "有新的提醒").slice(0, 1500), tag: m.tag || undefined, icon: "watch-icon-192.png", badge: "watch-icon-192.png", data: { url } }));
});
// 通知（事件提醒、到價提醒、推播）：點通知回到網站；推播帶的網址（只接受站內相對路徑）就打開那一頁
self.addEventListener("notificationclick", e => { e.notification.close(); const raw = e.notification.data?.url, url = raw && raw !== "./" ? siteUrl(raw) : null;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(L => (url && url !== "./" ? self.clients.openWindow(url) : L[0] ? L[0].focus() : self.clients.openWindow("./")))); });
