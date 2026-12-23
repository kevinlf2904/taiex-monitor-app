// GitHub Pages 備援站的提示條（只在備援站的最上層視窗由 datasrc.js 載入；正式站與本機不會載入）。
// 頁面最上方顯示「備援站」說明：可以收合成一顆小標籤，但不能永久關閉（收合只記在這個分頁的 sessionStorage）。
// 另外隱藏通往 pro.html 的連結（備援站不放這一頁，點了會 404）：用 CSS 選擇器，之後才動態加進來的連結也算。
// 只在載入時執行一次：沒有計時器、沒有任何網路請求；文字一律用 textContent 組，不用 innerHTML。
// 不用 position: sticky：三頁原本的頂列（index .top、watch .w-top）已經黏在 top: 0，提示條跟著頁面捲走，才不會蓋住它們。
// 顏色固定用深字淺琥珀底（不用頁面的 CSS 變數）：三頁的變數不一樣（savings.html 的 --ink 是淺色），用變數會在某些頁面對比不足。
(() => {
  if (typeof window !== "object" || window.__klBackup) return;
  window.__klBackup = true;
  // 建置時間：.github/workflows/pages.yml 打包時把下面的佔位字串換成台北時間（YYYY-MM-DD HH:MM）；沒換（本機）就顯示「本機測試版」
  const BUILT = "__KL_BACKUP_BUILT__";
  const built = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(BUILT) ? BUILT : null;
  const KEY = "klbackup:v1:collapsed";
  const ss = {
    get() { try { return sessionStorage.getItem(KEY) === "1"; } catch { return false; } },
    set(v) { try { v ? sessionStorage.setItem(KEY, "1") : sessionStorage.removeItem(KEY); } catch {} },
  };
  const TEXT = {
    tag: "備援站",
    bar: "：KLineLab 正式站暫時無法使用。這裡只提供學習內容和每天收盤後整理的資料，不提供即時報價、K 線查詢、AI 助理、雲端同步與推播。",
    more: "了解更多",
    fold: "收合",
    title: "關於備援站",
    items: [
      "這裡的資料是排程在收盤後整理的，可能延遲一天以上，不是即時行情。實際數字請以臺灣證券交易所、證券櫃檯買賣中心等官方公告為準。",
      built ? `各區塊標示的「資料日期」就是那份資料的截止日期。本備援站版本建置於 ${built}（台北時間）。` : "各區塊標示的「資料日期」就是那份資料的截止日期。本備援站版本：本機測試版。",
      "你在正式站的自選股、帳本存在原網站的瀏覽器裡，這裡看不到。在這裡新增的資料也不會自動回到正式站；需要時請用「匯出 JSON 備份」自行搬移。",
      "需要即時報價、K 線查詢、AI 助理、雲端同步或推播時，請等正式站恢復。",
      "本站內容僅供學習參考，不構成投資建議，也不是任何證券的買賣推薦。",
    ],
  };
  window.KLBackup = { TEXT, built };
  const el = (tag, props = {}, kids = []) => { const e = document.createElement(tag); Object.assign(e, props); for (const k of kids) e.append(k); return e; };
  const css = `#klBackup{box-sizing:border-box;width:100%;padding:6px 12px;font-size:13px;line-height:1.5;color:#1f1a0a;background:#fde68a;border-bottom:1px solid rgba(180,83,9,.35);position:relative;z-index:40}
#klBackup .kb-row{max-width:1480px;margin:0 auto;text-align:center}
#klBackup button{min-height:32px;margin:0 0 0 6px;padding:0 10px;font:inherit;color:inherit;background:rgba(31,26,10,.09);border:0;border-radius:4px;cursor:pointer;vertical-align:middle}
#klBackup button:focus-visible{outline:2px solid #1f1a0a;outline-offset:2px}
#klBackup button{position:relative}
#klBackup .kb-panel{max-width:760px;margin:6px auto 2px;text-align:left}
#klBackup .kb-panel h2{margin:4px 0;font-size:14px}
#klBackup .kb-panel ul{margin:0;padding-left:20px}
#klBackup.kb-min{padding:2px 12px;background:transparent;border:0}
#klBackup.kb-min .kb-row{text-align:left}
#klBackup.kb-min button{margin:0;font-weight:600;color:#1f1a0a;background:#fde68a;border:0;border-left:3px solid #b45309;border-radius:4px;box-shadow:0 1px 3px rgba(0,0,0,.12)}
#klBackup.kb-min button::after{content:" ▾";content:" ▾"/"";opacity:.78;font-size:.9em}
@media (max-width:600px){#klBackup{font-size:12px;padding:4px 8px}#klBackup button{margin-left:4px;padding:0 8px}}
@media (max-width:600px),(pointer:coarse){#klBackup button::before{content:"";position:absolute;inset:-6px 0}}
a[href^="pro.html"],a[href*="/pro.html"]{display:none!important}`;
  // 連結前面的「・」是文字節點，CSS 藏不到：一起拿掉，頁尾才不會留下懸空的分隔符號
  const tidy = () => { for (const a of document.querySelectorAll('a[href^="pro.html"],a[href*="/pro.html"]')) { const t = a.previousSibling; if (t?.nodeType === 3) t.data = t.data.replace(/・\s*$/, ""); } };
  const mount = () => {
    if (!document.body || document.getElementById("klBackup")) return;
    document.head.append(el("style", { textContent: css }));
    tidy();
    const box = el("div", { id: "klBackup" }); box.setAttribute("role", "status");
    const more = el("button", { type: "button", textContent: TEXT.more }), fold = el("button", { type: "button", textContent: TEXT.fold });
    more.setAttribute("aria-expanded", "false");
    const panel = el("div", { className: "kb-panel", hidden: true, id: "klBackupPanel" }, [el("h2", { textContent: TEXT.title }), el("ul", {}, TEXT.items.map(t => el("li", { textContent: t })))]);
    more.setAttribute("aria-controls", panel.id);
    const full = el("div", { className: "kb-row" }, [el("strong", { textContent: TEXT.tag }), TEXT.bar, more, fold]);
    // 展開箭頭用 CSS ::after 畫，textContent 維持「備援站」（tests/backup.test.mjs 精確比對）；收合時才看得到，所以固定 aria-expanded=false
    const mini = el("button", { type: "button", textContent: TEXT.tag, title: "展開備援站說明" });
    mini.setAttribute("aria-expanded", "false");
    const miniRow = el("div", { className: "kb-row" }, [mini]);
    const render = min => {
      box.classList.toggle("kb-min", min); full.hidden = min; miniRow.hidden = !min; if (min) panel.hidden = true;
      more.setAttribute("aria-expanded", String(!panel.hidden));
    };
    more.onclick = () => { panel.hidden = !panel.hidden; more.setAttribute("aria-expanded", String(!panel.hidden)); };
    fold.onclick = () => { ss.set(true); render(true); };
    mini.onclick = () => { ss.set(false); render(false); };
    box.append(full, panel, miniRow);
    render(ss.get());
    document.body.prepend(box);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", mount, { once: true }); else mount();
})();
