// 整站版面掃描（#393 建議第 5 步，UI-01／UI-02 這類問題以前要靠人工驗證才發現）：
// 390（手機觸控）／768（平板觸控）／1280（桌面）三種寬度，看盤頁主要分頁、個股明細、首頁、存股頁逐一檢查：
//   1. 沒有水平溢出（_harness 的 hOverflow，#249）
//   2. 沒有 pageerror
//   3. 可點的元素（按鈕、連結、分頁）捲到畫面中間（直向、橫向都是）後，中心點仍被別的元素蓋住 → 失敗
//      （捲動中途暫時擋到不算：橫向分頁列右端固定的「▾ 全部」.segall）
//   4. 按鈕、分頁的文字被裁切（scrollWidth > clientWidth，含 ellipsis）→ 失敗；一般文字的刻意省略不檢查
// 全部用 _harness 的離線假資料。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, hOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

// 在頁面裡執行：回傳被蓋住的可點元素、文字被裁切的按鈕
function scan() {
  const lab = e => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}${e.classList.length ? "." + [...e.classList].join(".") : ""}「${(e.textContent || e.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 16)}」`;
  const shown = e => { if (e.closest("[hidden]")) return null; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 4 && r.height > 4 && s.visibility !== "hidden" && +s.opacity > 0.05 ? r : null; };
  const inView = r => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  const coverOf = e => { const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null; const t = document.elementFromPoint(x, y); return t && !e.contains(t) && !t.contains(e) && !t.closest("label")?.contains(e) ? t : null; };
  const occluded = [], cut = [];
  for (const e of document.querySelectorAll("button, a[href], [role=tab], input:not([type=hidden]), select")) {
    const r = shown(e); if (!r) continue;
    if (inView(r) && coverOf(e)) { const sx = scrollX, sy = scrollY; e.scrollIntoView({ block: "center", inline: "center" }); const t = coverOf(e); window.scrollTo(sx, sy); if (t) occluded.push(`${lab(e)} 被 ${lab(t)} 蓋住`); }
    if (/^(BUTTON|A)$/.test(e.tagName) || e.getAttribute("role") === "tab") { const s = getComputedStyle(e), txt = (e.textContent || "").trim(); if (txt.length > 2 && e.scrollWidth > e.clientWidth + 1 && /hidden|clip/.test(s.overflowX)) cut.push(`${lab(e)} 文字被裁切（需要 ${e.scrollWidth}px，只有 ${e.clientWidth}px）`); }
  }
  return { occluded: [...new Set(occluded)], cut: [...new Set(cut)] };
}

const VIEWS = { "watch.html": ["watch", "mkt", "today", "rank", "hold", "tools", "pod", "detail"], "index.html": [null], "savings.html": [null] };
for (const width of [390, 768, 1280]) for (const [file, tabs] of Object.entries(VIEWS)) test(`版面掃描 ${width}px ${file}：無溢出、無 pageerror、可點元素不被蓋住、按鈕文字不被裁切`, async () => {
  const { ctx, p, errs } = await open(B, S.url, file, { width, touch: width < 1000, time: new Date("2026-12-01T10:00:00+08:00") });
  const bad = [];
  for (const t of tabs) {
    const where = `${width}px ${file}${t ? `（${t}）` : ""}`;
    if (t === "detail") { await p.evaluate(() => { setLt("watch"); pick("2330"); }); await p.waitForTimeout(800); }
    else if (t) { await p.evaluate(t => setLt(t), t); await p.waitForTimeout(500); }
    const ov = await hOverflow(p); if (ov > 1) bad.push(`${where} 水平溢出 ${ov}px`);
    const r = await p.evaluate(scan);
    bad.push(...r.occluded.map(x => `${where} ${x}`), ...r.cut.map(x => `${where} ${x}`));
  }
  bad.push(...errs.map(e => `pageerror ${e}`));
  await ctx.close();
  assert.deepEqual(bad, []);
});

test("掃描本身有效：故意放一個被蓋住的按鈕、一個文字被裁切的按鈕，都抓得到", async () => {
  const ctx = await B.newContext({ viewport: { width: 390, height: 600 } }); await mock(ctx); const p = await ctx.newPage();
  await p.setContent(`<body style="margin:0"><button id="a" style="position:absolute;top:100px;left:10px;width:120px">被蓋住</button>
    <div style="position:fixed;top:90px;left:0;width:200px;height:60px;background:red"></div>
    <button id="b" style="width:40px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">很長很長的按鈕文字</button>
    <button id="c">正常按鈕</button></body>`);
  const r = await p.evaluate(scan);
  assert.equal(r.occluded.length, 1); assert.match(r.occluded[0], /button#a/);
  assert.equal(r.cut.length, 1); assert.match(r.cut[0], /button#b/);
  await ctx.close();
});
