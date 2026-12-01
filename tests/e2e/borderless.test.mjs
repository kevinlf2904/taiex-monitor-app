// 無框設計（minimal.css「無框設計（全部風格）」）：區塊、卡片、按鈕、膠囊不畫四邊框線、不疊實心色塊卡片。
// 掃主要畫面，列出還有「四邊框」或「實心底卡片」的元件；浮動面板、輸入框、表格、圖表不算。庫存區（#308 項目二）另外用有交易紀錄的假資料逐頁掃。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, holdGo } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

// 在頁面裡找有框的元件：回傳「選擇器描述 ×個數」
// hold＝true：庫存區也掃（#308 項目二）；匯入視窗（#impSheet）本身是浮動面板要有底，只掃裡面的卡片
const scan = (hold = false) => {
  const SKIP = "svg, canvas, iframe, table, input, select, textarea, dialog, [role=dialog]:not(#impSheet), .sheet-bg, .scalepop, .sugg, .sheet:not(#impSheet), .shot-pop, .chat-panel, .stylepick, .sc-modal, .toast, #toTop, .chat-fab, .gcard, .igal-wrap, .gzoom, .tip, [class*=tip], .kbd, kbd, code, pre, .hero-viz, .seal, .logo, .badge, .avatar, img, video"
    + (hold ? "" : ", .pf, [id^=pf], [class^=pf], [class*=' pf'], #holdBox, .hold, [id^=hold], [class^=yh], .lg, [id^=lg], [class^=lg]");
  const alpha = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return 0; const v = m[1].split(/[ ,/]+/).filter(Boolean); return v.length > 3 ? +v[3] : 1; };
  const bodyBg = getComputedStyle(document.body).backgroundColor;
  const desc1 = e => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + [...e.classList].slice(0, 2).map(c => "." + c).join("");
  const desc = e => (e.id || e.classList.length ? "" : desc1(e.parentElement) + " > ") + desc1(e);
  const hits = new Map();
  for (const e of document.querySelectorAll("body *")) {
    if (e.closest(SKIP) || e.id === "impSheet") continue;
    const r = e.getBoundingClientRect(); if (r.width < 40 || r.height < 24) continue;
    const s = getComputedStyle(e); if (s.visibility === "hidden" || s.display === "contents" || +s.opacity === 0) continue;
    const sides = ["Top", "Right", "Bottom", "Left"].filter(k => parseFloat(s[`border${k}Width`]) >= 0.5 && s[`border${k}Style`] !== "none" && alpha(s[`border${k}Color`]) > 0.05);
    const ring = /(?:^|, )(?:rgba?\([^)]*\) )?0px 0px 0px [1-9]/.test(s.boxShadow) || /inset 0px 0px 0px [1-9]/.test(s.boxShadow);
    let why = sides.length === 4 || ring ? "框" : "";
    // 按鈕、膠囊、可點的列照「按鍵維持無框」規則用淡底色區分，不算實心底卡片
    if (!why && !e.matches("button, [role=button], summary, .hero-bar, .td-ms-item") && r.width >= 120 && r.height >= 48 && alpha(s.backgroundColor) > 0.3 && s.backgroundColor !== bodyBg && !s.backgroundImage.includes("gradient")) why = "底";
    if (!why) continue;
    const k = `${why} ${desc(e)}`; hits.set(k, (hits.get(k) || 0) + 1);
  }
  return [...hits].map(([k, n]) => `${k} ×${n}`);
};

const views = async (p, file) => {
  const out = [];
  const add = async name => { await p.waitForTimeout(500); for (const x of await p.evaluate(scan)) out.push(`${file}:${name} ${x}`); };
  if (file === "index.html") {
    for (const t of ["learn", "intel", "quiz", "lab"]) { await p.evaluate(t => goTab(t), t).catch(() => {}); await add(t); }
  } else {
    for (const lt of ["today", "mkt", "tw", "us", "rank", "screen", "ind", "money", "earn", "etf", "after", "tools", "cong", "pod", "watch"]) { await p.evaluate(lt => { if (lt === "today") W.marketCenter = { workspace: "overview", auto: false }; setLt(lt); }, lt).catch(() => {}); await add(lt); } // 今日市場固定掃總覽（第一次打開會依時段自動選分頁，#210 第 2 項；其他分頁的框線另案）
    await p.evaluate(() => select("2330")).catch(() => {});
    for (const t of ["ovw", "tech", "chips", "fin", "trend", "news"]) { await p.evaluate(t => setDtab(t), t).catch(() => {}); await add("2330/" + t); }
  }
  return out;
};

for (const file of ["index.html", "watch.html"]) {
  test(`無框：${file} 主要畫面沒有四邊框線或實心底卡片（390／1280）`, async () => {
    const bad = new Set();
    for (const width of [390, 1280]) {
      const { ctx, p } = await open(B, S.url, file, { width, touch: width < 500, lazy: file === "watch.html" });
      for (const x of await views(p, file)) bad.add(x);
      await ctx.close();
    }
    assert.deepEqual([...bad], [], "還有框的元件：\n" + [...bad].join("\n"));
  });
}

// 庫存區（#308 項目二）：有交易紀錄與舊庫存的固定假資料，逐頁掃；另外打開匯入視窗掃裡面的卡片
const OLD = { 2330: { sh: 1000, cost: 500, d: "2025-01-02" } };
const TX = [{ id: "d", v: 1, date: "2026-01-02", type: "deposit", market: "tw", currency: "TWD", amount: 200000 },
  { id: "a", v: 1, date: "2026-01-05", type: "buy", symbol: "2330", market: "tw", currency: "TWD", shares: 1000, price: 90, fee: 0, tax: 0 },
  { id: "b", v: 1, date: "2026-02-05", type: "dividend", symbol: "2330", market: "tw", currency: "TWD", amount: 3000 }];
const HOLD_PAGES = ["home", "pnl", "ana", "perf", "alloc", "risk", "macro", "margin", "div", "thesis", "tx"];
test("無框：庫存區各頁與匯入視窗沒有四邊框線或實心底卡片（390／1280）", async () => {
  const bad = new Set();
  for (const width of [390, 1280]) {
    const { ctx, p } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
    await p.evaluate(([old, tx]) => { localStorage.setItem("kline:watch:hold", JSON.stringify(old)); localStorage.setItem("kline:pf:v1", JSON.stringify({ v: 1, method: "avg", transactions: tx, at: "2026-11-01T00:00:00Z" })); localStorage.setItem("kline:watch:hv", '"pnl"'); }, [OLD, TX]);
    await p.reload(); await p.evaluate(() => typeof LAZY === "object" && Promise.all(Object.keys(LAZY).map(lazy)));
    await p.evaluate(() => { W.holdMkt = "tw"; setLt("hold"); }); await p.waitForSelector("#hvSeg");
    for (const page of HOLD_PAGES) {
      await holdGo(p, page); await p.waitForTimeout(700);
      for (const x of await p.evaluate(scan, true)) bad.add(`hold:${page} ${x}`);
    }
    await p.click('#lx [data-lg="imp"]'); await p.waitForSelector("#impSheet:not([hidden]) [data-lgimp-upload]"); await p.waitForTimeout(300);
    for (const x of await p.evaluate(scan, true)) bad.add(`hold:匯入 ${x}`);
    assert.ok(await p.evaluate(() => { const s = getComputedStyle(document.querySelector("#impSheet")); return s.backgroundColor !== "rgba(0, 0, 0, 0)"; }), "匯入視窗本身仍有底色（浮動面板）");
    // 小徽章與標籤（高度不到 24px，上面的掃描不會掃到）：亮、暗主題都不能有框線（Antigravity 驗證 #379：亮色 .pfbadge 仍有棕框、.dvk／.thk 有框）
    for (const theme of ["light", "dark"]) {
      const tags = await p.evaluate(theme => { const R = document.documentElement, old = R.getAttribute("data-theme"); R.setAttribute("data-theme", theme);
        const box = document.createElement("div"); box.innerHTML = '<span class="pfbadge">估算</span><span class="dvk dvk-est">預估</span><span class="thk thk-exdiv">除權息</span><div class="lgimp-banner">提示</div>'; document.querySelector("#lx").append(box);
        const r = [...box.children].map(e => { const s = getComputedStyle(e); return [e.className, ["Top", "Right", "Bottom", "Left"].filter(k => parseFloat(s[`border${k}Width`]) >= 0.5 && s[`border${k}Style`] !== "none" && !/rgba\([^)]*, 0\)$/.test(s[`border${k}Color`])).length]; });
        box.remove(); old == null ? R.removeAttribute("data-theme") : R.setAttribute("data-theme", old); return r; }, theme);
      for (const [k, n] of tags) assert.equal(n, 0, `${theme}：${k} 不能有框線`);
    }
    // 健檢清單（資料來源狀態）：拿掉底色，但左邊的紅／綠／黃狀態色條要保留（Codex 審查 #379 P3）
    const bars = await p.evaluate(() => { const u = document.createElement("ul"); u.className = "stlist"; u.innerHTML = '<li class="bad">a</li><li class="ok">b</li><li class="warn">c</li>'; document.body.append(u);
      const r = [...u.children].map(li => { const s = getComputedStyle(li); return [li.className, / 3px 0px 0px 0px inset$/.test(s.boxShadow), s.backgroundColor]; }); u.remove(); return r; });
    for (const [k, bar, bg] of bars) { assert.ok(bar, `.stlist li.${k} 保留左邊狀態色條`); assert.equal(bg, "rgba(0, 0, 0, 0)", `.stlist li.${k} 沒有底色`); }
    await ctx.close();
  }
  assert.deepEqual([...bad], [], "庫存區還有框的元件：\n" + [...bad].join("\n"));
});
