// 大盤 → 預測市場 P1a：事件卡、選項、分析裡的事件可以點（原地展開詳情）、歸類依據、搜尋與排序、重畫後保留展開與捲動位置
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const CATS = [["聯準會與利率", "Fed"], ["台海與地緣政治", "Taiwan"], ["美股與企業", "Nvidia"], ["原物料與加密貨幣", "Gold"], ["關稅與貿易", "Tariff"]];
// 50 件固定假資料：分類輪流、24 小時成交遞減、結算日不照順序；第 9 件用標籤命中、第 1 件是聯準會多選項
// tags（完整標籤）：第 1 件標題命中分類、另有兩個無關標籤；第 9 件標籤命中、另有一個無關標籤與一個別的分類（台海）的標籤；其他件沒有 tags（舊快取）
// 第 4 件選項名稱和題目一樣、第 5 件只差大小寫與前後空白；drop：重抓後拿掉某個分類的全部事件
const ev = (i, rev = false) => { const [cat, kw] = i === 1 ? CATS[0] : CATS[i % CATS.length];
  return { id: "e" + i, title: i === 1 ? "Fed decision in January?" : `${kw} question number ${i}?`, url: `https://polymarket.com/event/q${i}`, cat,
    by: i === 9 ? { src: "tag", kw: "Tariff", tag: "Tariffs" } : { src: "title", kw }, ...(i === 1 ? { tags: ["Fed Rates", "Zebra Policy", "Quokka Watch"] } : i === 9 ? { tags: ["Tariffs", "Yak Trade", "Taiwan Watch"] } : {}), vol: 1e6 * ((i * 7) % 50 + 1), vol24: rev ? 1e6 + i * 1000 : 1e6 - i * 1000, end: `2027-0${(i % 9) + 1}-15`,
    markets: i === 1 ? [{ q: "Will the Fed decrease rates by 25 bps?", label: "25 bps decrease", yes: 0.6, d1: 0.05, vol: 2e6 }, { q: "Will the Fed not change rates?", label: "No change", yes: 0.38, d1: -0.04, vol: 1e6 }]
      : [{ q: `${kw} question number ${i}?`, label: i === 4 ? `${kw} question number ${i}?` : i === 5 ? `  ${kw.toUpperCase()} QUESTION NUMBER ${i}?  ` : "", yes: i % 2 ? 0.5 : 0.95, d1: i === 3 ? 0.08 : 0, vol: 5e5 }] }; };
const data = (rev = false, drop = "") => ({ ok: true, at: "2026-12-11T00:00:00Z", source: "Polymarket", events: Array.from({ length: 50 }, (_, i) => ev(i + 1, rev)).filter(e => e.cat !== drop) });

for (const width of [1280, 390]) test(`預測市場 P1a ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  let rev = false, drop = ""; await ctx.route("**/api/poly", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(data(rev, drop)) }));
  await p.evaluate(() => setLt("mkt")); await p.waitForTimeout(500);
  await p.click('#lx [data-mk="mkReg"][data-v="poly"]'); await p.waitForFunction(() => document.querySelector("#lx .pmrows"));
  await p.evaluate(() => document.addEventListener("click", e => { if (e.target.closest("a")) e.preventDefault(); })); // 外連只檢查不真的開

  // 歸類依據：每張卡都看得到；標籤命中的寫出標籤
  const why = await p.$$eval("#lx .mk.pm .pmwhy1", L => L.map(x => x.textContent));
  assert.equal(why.length, await p.$$eval("#lx .mk.pm", L => L.length)); assert.equal(why.length, 40, "預設先列 40 件");
  assert.match(why.find(t => /Tariffs/.test(t)), /歸類依據：標籤「Tariffs」含「Tariff」 → 歸到「關稅與貿易」/);
  assert.match(why[0], /標題含「Fed」 → 歸到「聯準會與利率」/);
  // aria-controls 一律指得到元素：收合時是空的 hidden 容器（不佔版面），展開後是詳情
  // 取元素與量測放同一個 evaluate：$$eval 是「先取 handle、再量」兩次往返，中間若 #lx 重畫，量到的是已移出 DOM 的舊節點（rect 全 0，收合檢查會空洞通過）
  const ctl = () => p.evaluate(() => [...document.querySelectorAll("#lx [aria-controls]")].map(b => { const t = document.getElementById(b.getAttribute("aria-controls")); return [b.getAttribute("aria-controls"), !!t, b.getAttribute("aria-expanded"), t ? (t.hidden ? 0 : 1) + ":" + t.getBoundingClientRect().height : "", b.isConnected && !!t?.isConnected]; }));
  { const C = await ctl(); assert.ok(C.length > 0); assert.ok(C.some(c => c[2] === "false"), "至少有一個收合中的按鈕（收合檢查不空跑）");
    for (const [id, ok, ex, st, conn] of C) { assert.ok(ok, `aria-controls ${id} 指到元素`); assert.ok(conn, `${id} 量的是畫面上的節點`); assert.ok(ex === "true" || ex === "false", `${id} 有 aria-expanded`); if (ex === "false") assert.equal(st, "0:0", `${id} 收合時隱藏且不佔版面`); } }

  // 整張卡可點：點卡片空白處（成交量那行）展開，標題連結保留外連且不會切換展開
  const card = k => `#lx .mk.pm[data-pmk="c:${k}"]`;
  assert.equal(await p.getAttribute(`${card("e2")} h3 a`, "href"), "https://polymarket.com/event/q2");
  assert.equal(await p.getAttribute(`${card("e2")} h3 a`, "target"), "_blank");
  await p.click(`${card("e2")} h3 a`); assert.equal(await p.$(`${card("e2")} .pmdet`), null, "點標題連結不展開");
  await p.click(`${card("e2")} h3 .note`); await p.waitForSelector(`${card("e2")} .pmdet`);
  assert.match(await p.textContent(`${card("e2")} .pmdet`), /歸類依據[\s\S]*結算日[\s\S]*2027-03-15[\s\S]*是 95%・否 5%[\s\S]*到 Polymarket 看原始頁面/);
  assert.equal(await p.getAttribute(`${card("e2")} .pmtog`, "aria-expanded"), "true");
  await p.click(`${card("e2")} .pmdet .d-kv`); assert.ok(await p.$(`${card("e2")} .pmdet`), "詳情裡面點不收合");
  await p.click(`${card("e2")} [data-pmclose]`); await p.waitForFunction(() => !document.querySelector('#lx [data-pmk="c:e2"] .pmdet'));

  // 選項可點：展開並標出點的那個選項；再點同一個收合
  await p.click(`${card("e1")} [data-pmopt="1"]`); await p.waitForSelector(`${card("e1")} .pmdet`);
  assert.equal(await p.getAttribute(`${card("e1")} [data-pmopt="1"]`, "aria-pressed"), "true");
  assert.match(await p.textContent(`${card("e1")} .pmdet li.pmsel`), /No change[\s\S]*Will the Fed not change rates\?[\s\S]*是 38%・否 62%/);
  await p.click(`${card("e1")} [data-pmopt="0"]`); await p.waitForFunction(() => document.querySelector('#lx [data-pmk="c:e1"] .pmdet li.pmsel')?.textContent.includes("25 bps"));
  await p.click(`${card("e1")} [data-pmopt="0"]`); await p.waitForFunction(() => !document.querySelector('#lx [data-pmk="c:e1"] .pmdet'));

  // 分析（只在「全部」）裡的事件可點，原地展開；鍵盤 Enter 也可以，焦點留在原處
  const split = '#lx details[data-fold="mx-split"] li[data-pmk="a:split:e1"]';
  await p.evaluate(() => { const d = document.querySelector('#lx details[data-fold="mx-split"]'); d.open = true; });
  assert.equal(await p.$$eval("#lx [data-pmk][role=button], #lx .pmdet [role=button]", L => L.length), 0, "不讓整個 li 當按鈕（裡面有連結與收合鈕）");
  await p.click(`${split} > p`); await p.waitForSelector(`${split} .pmdet`);
  assert.equal(await p.getAttribute(`${split} [data-pmbtn]`, "aria-expanded"), "true");
  assert.equal(await p.$(`${card("e1")} .pmdet`), null, "分析與清單各自展開");
  await p.focus(`${split} [data-pmbtn]`); await p.keyboard.press("Enter"); await p.waitForFunction(s => !document.querySelector(s + " .pmdet"), split);
  assert.equal(await p.evaluate(() => document.activeElement?.closest("[data-pmk]")?.dataset.pmk + "|" + ("pmbtn" in document.activeElement.dataset)), "a:split:e1|true");
  await p.keyboard.press(" "); await p.waitForSelector(`${split} .pmdet`);
  await p.click(`${split} [data-pmclose]`); await p.waitForFunction(s => !document.querySelector(s + " .pmdet"), split);
  const fed = '#lx li[data-pmk="a:fed:e1"]';
  await p.evaluate(() => { document.querySelector('#lx details[data-fold="mx-fed"]').open = true; });
  await p.click(fed); await p.waitForSelector(`${fed} .pmdet`);
  const mv = '#lx .pmli li[data-pmk="a:mv:e3"]'; await p.click(mv); await p.waitForSelector(`${mv} .pmdet`);
  // 機率變化最大：詳情的左右欄同一列（外層清單的直排不能套到詳情裡）
  // 同一個 evaluate 內查元素再量（避免量到重畫後的舊節點：rect 全 0 時「同一列」「高度 <120」會空洞通過）
  const mvRow = await p.evaluate(s => { const li = document.querySelector(s); if (!li) return null; const [a, b] = li.children, ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); return { dir: getComputedStyle(li).flexDirection, h: li.getBoundingClientRect().height, same: Math.abs(ra.top - rb.top) < 2, conn: li.isConnected, sized: ra.height > 0 && rb.height > 0 }; }, `${mv} .pmdrows li`);
  assert.ok(mvRow, "詳情裡有選項列"); assert.ok(mvRow.conn && mvRow.sized && mvRow.h > 0, "量的是畫面上的節點（左右欄都有高度）");
  assert.equal(mvRow.dir, "row"); assert.ok(mvRow.same, "左右欄同一列"); assert.ok(mvRow.h < 120, `沒有多餘空白 ${mvRow.h}`);
  // 選項名稱和題目一樣時不重複顯示
  await p.click(`${card("e4")} .pmtog`); await p.waitForSelector(`${card("e4")} .pmdet`);
  assert.equal(await p.$$eval(`${card("e4")} .pmdrows li > span:first-child small.note`, L => L.length), 0);
  await p.click(`${card("e4")} .pmtog`); await p.waitForFunction(() => !document.querySelector('#lx [data-pmk="c:e4"] .pmdet'));
  // 只差大小寫、前後空白也算一樣
  await p.click(`${card("e5")} .pmtog`); await p.waitForSelector(`${card("e5")} .pmdet`);
  assert.equal(await p.$$eval(`${card("e5")} .pmdrows li > span:first-child small.note`, L => L.length), 0);
  await p.click(`${card("e5")} .pmtog`); await p.waitForFunction(() => !document.querySelector('#lx [data-pmk="c:e5"] .pmdet'));
  // 展開中的分析項目：aria-controls 指到的就是詳情
  { const C = await ctl(); for (const [id, ok, ex, st, conn] of C) { assert.ok(ok, id); assert.ok(conn, `${id} 量的是畫面上的節點`); if (ex === "true") assert.match(st, /^1:/, `${id} 展開時可見`); } assert.ok(C.some(c => c[2] === "true")); }
  // 分析的機率和詳情同一種寫法（小於 1% 留一位小數）
  assert.match(await p.evaluate(() => mxPolyHtml({ events: [{ id: "x", title: "War X?", cat: "台海與地緣政治", vol: 1, vol24: 1, markets: [{ q: "x", label: "", yes: 0.004, d1: 0 }] }] })), /0\.4%/);

  // 搜尋：只重畫清單，輸入框不換掉；找不到時有說明；分類也能搜
  await p.fill("#pmQ", "number 4"); await p.waitForFunction(() => /符合「number 4」11 件/.test(document.querySelector("#lx .pmcount")?.textContent));
  assert.equal(await p.evaluate(() => document.activeElement?.id), "pmQ");
  assert.equal(await p.$$eval("#lx .mk.pm", L => L.length), 11);
  await p.fill("#pmQ", "zzz"); await p.waitForFunction(() => /沒有符合的事件/.test($("#pmList").textContent));
  await p.fill("#pmQ", "台海"); await p.waitForFunction(() => /符合「台海」9 件/.test(document.querySelector("#lx .pmcount")?.textContent));
  // 完整標籤也能搜：標題命中分類的事件，其他標籤（Zebra、Quokka）；標籤命中的事件，命中的與另一個標籤
  for (const [q, id] of [["zebra", "e1"], ["Quokka watch", "e1"], ["tariffs", "e9"], ["yak", "e9"]]) {
    await p.fill("#pmQ", q); await p.waitForFunction(q => new RegExp(`符合「${q}」1 件`).test(document.querySelector("#lx .pmcount")?.textContent), q);
    assert.equal(await p.$eval("#lx .mk.pm", x => x.dataset.pmk), "c:" + id, q);
  }
  assert.equal(await p.evaluate(() => W.pm.events[0].cat), "聯準會與利率", "標籤不影響分類");
  // 標籤命中的事件（e9）：另有「Taiwan Watch」標籤，卡上的分類與歸類依據仍是關稅（依標籤 Tariffs），不跑到台海
  await p.fill("#pmQ", "taiwan watch"); await p.waitForFunction(() => /符合「taiwan watch」1 件/.test(document.querySelector("#lx .pmcount")?.textContent));
  assert.match(await p.textContent(`${card("e9")} h3 .note`), /^關稅與貿易・/);
  assert.match(await p.textContent(`${card("e9")} .pmwhy1`), /標籤「Tariffs」含「Tariff」 → 歸到「關稅與貿易」/);
  // 搜尋不分大小寫，也不靠呼叫處先轉小寫
  assert.deepEqual(await p.evaluate(() => [pmHit(W.pm.events[0], "ZEBRA"), pmHit(W.pm.events[0], "  Fed RATES "), pmHit(W.pm.events[0], "NOPE")]), [true, true, false]);
  // 5 分鐘重抓完成整塊重畫時，正在打字的搜尋框保留焦點與游標
  await p.fill("#pmQ", "number"); await p.evaluate(() => $("#pmQ").setSelectionRange(3, 3));
  await p.evaluate(() => loadPoly(true)); await p.waitForFunction(() => !W.pmLoading);
  assert.deepEqual(await p.evaluate(() => [document.activeElement?.id, document.activeElement?.selectionStart, document.activeElement?.value]), ["pmQ", 3, "number"]);
  await p.fill("#pmQ", ""); await p.waitForFunction(() => /共 50 件/.test(document.querySelector("#lx .pmcount")?.textContent));

  // 排序：結算日近 → 1 月結算的在前；總成交；機率變化大
  await p.click('#lx [data-mk="pmSort"][data-v="end"]'); await p.waitForFunction(() => W.pmSort === "end");
  assert.deepEqual((await p.$$eval("#lx .mk.pm", L => L.slice(0, 3).map(x => x.dataset.pmk))), ["c:e9", "c:e18", "c:e27"]);
  await p.click('#lx [data-mk="pmSort"][data-v="move"]'); await p.waitForFunction(() => W.pmSort === "move");
  assert.equal(await p.$eval("#lx .mk.pm", x => x.dataset.pmk), "c:e3");
  await p.click('#lx [data-mk="pmSort"][data-v="vol"]'); await p.waitForFunction(() => W.pmSort === "vol");
  const vols = await p.evaluate(() => [...document.querySelectorAll("#lx .mk.pm")].map(x => W.pm.events.find(e => "c:" + e.id === x.dataset.pmk).vol));
  assert.deepEqual(vols, vols.slice().sort((a, b) => b - a));
  await p.click('#lx [data-mk="pmSort"][data-v="vol24"]'); await p.waitForFunction(() => W.pmSort === "vol24");
  assert.equal(await p.evaluate(() => store.get("watch:pmSort", null)), null, "排序不寫 localStorage");

  // 「再顯示」：列出全部 50 件
  await p.click("#lx [data-pmall]"); await p.waitForFunction(() => document.querySelectorAll("#lx .mk.pm").length === 50);

  // 重畫保留：展開第 30 件、捲到它，每 5 秒的重畫與 5 分鐘重抓（資料順序變了）後，仍展開且停在同一個位置
  await p.click(`${card("e30")} .pmtog`); await p.waitForSelector(`${card("e30")} .pmdet`);
  await p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); window.scrollBy(0, r.top - 200); }, card("e30"));
  await p.waitForTimeout(300);
  const pos = () => p.evaluate(s => [Math.round(document.querySelector(s).getBoundingClientRect().top), Math.round(scrollY)], card("e30"));
  const [t0, y0] = await pos(); assert.ok(y0 > 500, `有捲下去 ${y0}`);
  await p.evaluate(() => { W.ticking = true; try { renderList(); } finally { W.ticking = false; } });
  assert.deepEqual(await pos(), [t0, y0], "5 秒重畫不動");
  rev = true; // 重抓到的資料 24 小時成交量順序整個反過來：第 30 件在清單裡的位置會變
  await p.evaluate(() => loadPoly(true)); await p.waitForFunction(() => !W.pmLoading); await p.waitForTimeout(200);
  assert.ok(await p.$(`${card("e30")} .pmdet`), "5 分鐘重抓後仍展開");
  assert.ok(await p.$(`${fed} .pmdet`), "分析裡展開的也保留");
  assert.equal(await p.$eval("#lx .mk.pm", x => x.dataset.pmk), "c:e50", "新資料已套用");
  const [t1] = await pos(); assert.ok(Math.abs(t1 - t0) <= 2, `重抓後事件停在原位 ${t0} → ${t1}`);

  // 換分類後「再顯示」重置：回到全部時又是先列 40 件
  await p.click('#lx [data-mk="pmCat"][data-v="關稅與貿易"]'); await p.waitForFunction(() => W.pmCat === "關稅與貿易");
  assert.ok(await p.$(card("e9")), "標籤命中的事件在自己的分類裡");
  await p.click('#lx [data-mk="pmCat"][data-v="台海與地緣政治"]'); await p.waitForFunction(() => W.pmCat === "台海與地緣政治");
  assert.equal(await p.$(card("e9")), null, "其他分類的標籤不會讓它跑到台海");
  await p.click('#lx [data-mk="pmCat"][data-v=""]'); await p.waitForFunction(() => W.pmCat === "");
  assert.equal(await p.$$eval("#lx .mk.pm", L => L.length), 40);

  // 重抓後原本選的分類不見了：清掉分類、「再顯示」重置，回到全部先列 40 件
  await p.click('#lx [data-mk="pmCat"][data-v="美股與企業"]'); await p.waitForFunction(() => W.pmCat === "美股與企業");
  await p.evaluate(() => { W.pmAll = true; }); drop = "美股與企業";
  await p.evaluate(() => loadPoly(true)); await p.waitForFunction(() => !W.pmLoading); await p.waitForTimeout(200);
  assert.deepEqual(await p.evaluate(() => [W.pmCat, W.pmAll]), ["", false]);
  assert.equal(await p.$$eval("#lx .mk.pm", L => L.length), 40);

  assert.ok(await noHOverflow(p));
  await ctx.close(); assert.deepEqual(errs, []);
});

// 資料健康度：重抓失敗保留舊清單＋提示、第一次就失敗才顯示錯誤、更新時間（台北）、交易量低標記
for (const width of [1280, 390]) test(`預測市場資料健康度 ${width}`, async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  let mode = "fail";
  const body = () => mode === "fail" ? { ok: false, error: "暫時拿不到 Polymarket 資料（HTTP 503）" }
    : { ...data(), at: mode === "ok2" ? "2026-12-11T01:05:00Z" : "2026-12-11T00:00:00Z", events: data().events.map((e, i) => ({ ...e, low: mode === "low" ? [0, 2, 5].includes(i) : i === 1 })) };
  await ctx.route("**/api/poly", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(body()) }));
  await p.evaluate(() => setLt("mkt")); await p.waitForTimeout(500);
  // 第一次就失敗（沒有舊資料）：顯示錯誤訊息，沒有清單
  await p.click('#lx [data-mk="mkReg"][data-v="poly"]'); await p.waitForSelector("#lx .note.err");
  assert.match(await p.textContent("#lx .note.err"), /暫時拿不到 Polymarket 資料（HTTP 503）/);
  assert.equal(await p.$("#lx .mk.pm"), null); assert.equal(await p.$("#lx .pmstale"), null);
  // 成功：更新時間是伺服器 at 的台北時間；沒有失敗提示；交易量低的事件有標記（只有那一件）
  mode = "ok"; await p.evaluate(() => loadPoly(true)); await p.waitForSelector("#lx .mk.pm");
  assert.match(await p.textContent("#lx .gnote"), /更新於 08:00/); assert.equal(await p.$("#lx .pmstale"), null);
  assert.deepEqual(await p.$$eval("#lx .mk.pm .pmlow", L => L.map(x => [x.closest("[data-pmk]").dataset.pmk, x.textContent])), [["c:e2", "交易量低，機率參考性有限"]]);
  await p.click('#lx .mk.pm[data-pmk="c:e2"] .pmtog'); await p.waitForSelector('#lx [data-pmk="c:e2"] .pmdet');
  assert.equal(await p.$$eval('#lx [data-pmk="c:e2"] .pmlow', L => L.length), 1, "卡片展開後不重複標記");
  const n0 = await p.$$eval("#lx .mk.pm", L => L.length);
  // 重抓失敗：舊清單與展開狀態都還在，上方提示舊資料的時間
  mode = "fail"; await p.evaluate(() => loadPoly(true)); await p.waitForSelector("#lx .pmstale");
  assert.equal((await p.textContent("#lx .pmstale")).trim(), "⚠︎ 更新失敗，以下為 08:00 的資料");
  assert.equal(await p.$$eval("#lx .mk.pm", L => L.length), n0, "舊清單保留"); assert.ok(await p.$('#lx [data-pmk="c:e2"] .pmdet'), "展開保留");
  assert.equal(await p.$("#lx .note.err"), null, "有舊資料時不顯示錯誤訊息");
  assert.ok(await p.evaluate(() => W.pm.ok && W.pm.events.length === 50 && !!W.pm.fail));
  // 失敗提示在清單上方（搜尋框之前）
  assert.ok(await p.evaluate(() => $("#lx .pmstale").compareDocumentPosition($("#pmQ")) & Node.DOCUMENT_POSITION_FOLLOWING));
  // 再次失敗仍保留；之後成功：提示消失、時間更新
  await p.evaluate(() => loadPoly(true)); await p.waitForFunction(() => !W.pmLoading);
  assert.ok(await p.$("#lx .pmstale")); assert.equal(await p.$$eval("#lx .mk.pm", L => L.length), n0);
  mode = "ok2"; await p.evaluate(() => loadPoly(true)); await p.waitForFunction(() => !document.querySelector("#lx .pmstale"));
  assert.match(await p.textContent("#lx .gnote"), /更新於 09:05/);
  // 失敗提示不是 live region：tick 每次重畫都會重插節點，role="status" 會讓螢幕閱讀器反覆朗讀
  mode = "fail"; await p.evaluate(() => loadPoly(true)); await p.waitForSelector("#lx .pmstale");
  assert.equal(await p.$eval("#lx .pmstale", x => [x.getAttribute("role"), x.getAttribute("aria-live")].join()), ",");
  // 收合狀態就看得到交易量低：分析（聯準會 e1、分歧 e1、e3，風險 e6）與機率變化最大（e1、e3）的列；不是低成交量的列沒有標記
  mode = "low"; await p.evaluate(() => loadPoly(true)); await p.waitForFunction(() => !document.querySelector("#lx .pmstale"));
  const lowRows = await p.$$eval("#lx [data-pmk^='a:'] .pmlow", L => L.map(x => x.closest("[data-pmk]").dataset.pmk).sort());
  assert.deepEqual(lowRows, ["a:fed:e1", "a:mv:e1", "a:mv:e3", "a:risk:e6", "a:split:e1", "a:split:e3"]);
  assert.equal(await p.$$eval("#lx [data-pmk^='a:'] .pmdet", L => L.length), 0, "都是收合狀態");
  await p.click('#lx [data-pmk="a:mv:e3"] [data-pmbtn]'); await p.waitForSelector('#lx [data-pmk="a:mv:e3"] .pmdet');
  assert.equal(await p.$$eval('#lx [data-pmk="a:mv:e3"] .pmlow', L => L.length), 1, "展開後不重複標記");
  // 以下兩段都在同一個 evaluate 內查元素再量，避免量到重畫後的舊節點（rect 全 0 時「間距／不重疊」會空洞通過）
  for (const k of ["a:mv:e3", "a:split:e3"]) { const r = await p.evaluate(s => { const x = document.querySelector(s); if (!x) return null; const a = x.getBoundingClientRect(), b = x.closest("[data-pmk]").getBoundingClientRect(); return [a.left >= b.left - 0.5, a.right <= b.right + 0.5, a.width < b.width, x.isConnected && a.width > 0 && a.height > 0]; }, `#lx [data-pmk="${k}"] .pmlow`); assert.deepEqual(r, [true, true, true, true], k + " 標記在列內、不撐滿整列（量的是畫面上的節點）"); }
  // 分析列標記與前一元素同一行時要有間距（≥4px），換行時不與前一元素重疊
  for (const k of ["a:fed:e1", "a:split:e1", "a:split:e3", "a:risk:e6"]) { const [gap, same, over, live] = await p.evaluate(s => { const x = document.querySelector(s); if (!x?.previousElementSibling) return [NaN, false, false, false]; const a = x.getBoundingClientRect(), pr = x.previousElementSibling.getClientRects(), b = pr[pr.length - 1]; if (!b) return [NaN, false, false, false]; const same = a.top < b.bottom - 2 && a.bottom > b.top + 2; return [a.left - b.right, same, a.top < b.bottom - 0.5 && a.left < b.right - 0.5, x.isConnected && a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0]; }, `#lx [data-pmk="${k}"] .pmlow`); assert.ok(live, `${k} 標記與前一元素都在畫面上且有尺寸`); if (same) assert.ok(gap >= 4, `${k} 標記與前一元素間距 ${gap}px`); assert.ok(!over, k + " 標記不與前一元素重疊"); if (width === 1280 && k === "a:split:e3") assert.ok(same && gap >= 4, `1280 下 ${k} 同行且間距 ≥4px（${gap}px）`); }
  assert.ok(await noHOverflow(p));
  await ctx.close(); assert.deepEqual(errs, []);
});
