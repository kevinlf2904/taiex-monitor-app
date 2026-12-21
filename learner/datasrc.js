// 排程資料（learner/data/）改從 GitHub 讀最新版：排程每天往 main 寫幾十次資料，若每次都要 Vercel 重新部署才看得到，部署次數會用完。
// 網站上（https、非本機）的 learner/data/ 請求改問 raw.githubusercontent.com 的 main 分支（公開 repo、允許跨網域，CDN 約 5 分鐘更新）；
// GitHub 拿不到（離線、被擋、新檔還沒進 main）就退回網站上部署的那一份，所以不會比原本差。本機、測試（http://localhost）照舊讀網站上的檔案。
// 路徑「包含」/learner/data/ 就算（GitHub Pages 備援站在子路徑 /taiex-monitor-app/learner/data/… 底下）。
// GitHub Pages 備援站（*.github.io；本機測試用 localhost?backup=1）：所有 /api/* 請求在瀏覽器內直接回「非 JSON 的 404」，
// 不送出任何網路請求（既有程式碰到這種 404 會進入「沒有資料服務」並停止輪詢），最上層視窗另外載入 backup.js 顯示「備援站」提示條。
// 必須在其他程式之前載入（index.html、watch.html、savings.html 的第一個 script）。
(() => {
  const RAW = "https://raw.githubusercontent.com/kevinlf2904/taiex-monitor-app/main/learner/data/", MARK = "/learner/data/";
  const on = loc => loc.protocol === "https:" && !/^(localhost|127\.|\[::1\])/.test(loc.hostname);
  // 網址 → GitHub 上同一個資料檔的網址；不是 learner/data/ 的請求回 null
  const dataSrc = (url, loc = location) => {
    try {
      const u = new URL(url, loc.href), i = u.pathname.indexOf(MARK);
      if (!on(loc) || u.origin !== loc.origin || i < 0) return null;
      return RAW + u.pathname.slice(i + MARK.length) + u.search;
    } catch { return null; }
  };
  // 備援站：*.github.io；本機（localhost、127.0.0.1、[::1]）帶 ?backup=1 只給測試用。其他網域（含 *.vercel.app）帶參數也不算
  const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/i;
  const isBackupHost = (loc = location) => {
    try {
      if (/\.github\.io$/i.test(loc.hostname)) return true;
      return LOCAL.test(loc.hostname) && new URLSearchParams(loc.search).get("backup") === "1";
    } catch { return false; }
  };
  self.dataSrc = dataSrc;
  self.isBackupHost = isBackupHost;
  if (typeof fetch !== "function" || self.__dataSrcPatched) return;
  self.__dataSrcPatched = true;
  // 本機測試時首頁裡的看盤 iframe 網址不帶 ?backup=1：最上層視窗（同源）是備援站就跟著算
  let top = true; try { top = self.top === self; } catch {}
  let BACKUP = isBackupHost();
  if (!BACKUP && !top) try { BACKUP = isBackupHost(self.top.location); } catch {}
  // 給各 loader 判斷「W.off 是備援站造成的，靜態檔（learner/data/*.json）照樣可以讀」；正式站、本機一律 false。
  // 不能叫 klBackup：backup.js 插入的 <div id="klBackup"> 會讓 window.klBackup 指向那個元素（named access）
  self.__klIsBackup = BACKUP === true;
  const isApi = u => u.origin === location.origin && /^\/(?:[^/]+\/)?api\//.test(u.pathname); // /api/x 或 /taiex-monitor-app/api/x
  const fake404 = () => Promise.resolve(new Response("備援站沒有資料服務", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } }));
  const orig = fetch.bind(self);
  self.fetch = (input, init) => {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input?.url;
    if (BACKUP) { try { if (isApi(new URL(url, location.href))) return fake404(); } catch {} }
    const raw = dataSrc(url);
    if (!raw || (init?.method && init.method !== "GET")) return orig(input, init);
    return orig(raw, init).then(r => (r.ok ? r : orig(input, init)), () => orig(input, init));
  };
  // 備援站的最上層視窗：載入 backup.js（iframe 內不載，避免重複顯示提示條）
  const SELF = typeof document === "object" ? document.currentScript?.src : null;
  if (BACKUP && top && SELF) addEventListener("DOMContentLoaded", () => {
    const s = document.createElement("script"); s.src = new URL("backup.js", SELF).href; s.defer = true; document.head.appendChild(s);
  }, { once: true });
})();
