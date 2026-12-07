// #457 已定案產品決策 B（D-02）：個股 AI 診斷留在學堂，沿用 #461 返回原處機制（NAV_RET / #navBackFab）
// 驗證返回同一檔股票、同一個原始分頁與子分頁且不重設上下文；跨股票連續切換（A → B）不誤回前一檔；跨來源區、加權 T00、瀏覽器上一頁與舊 hash 相容
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, watchFrame, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

async function waitWatchMode(f, action) {
  const prevSeq = await f.evaluate(() => IA_SEQ);
  await action();
  await f.waitForFunction(s => IA_SEQ > s, prevSeq, { timeout: 10000 });
}

async function openStock(f, code, dtab) {
  await f.evaluate(([c, dt]) => { select(c); setDtab(dt, false); }, [code, dtab]);
  await f.waitForFunction(([c, dt]) => W.sel === c && W.dtab === dt && $("#main").classList.contains("show-detail"), [code, dtab], { timeout: 10000 });
  await f.waitForSelector("#learnLink", { state: "visible", timeout: 10000 });
}

test("D-02：從個股點 AI 診斷進學堂，返回同一檔股票、原分頁與子分頁且不重設上下文（390／1280）", async () => {
  for (const [width, touch] of [[390, true], [1280, false]]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width, touch });
    const f = await watchFrame(p);
    await f.waitForSelector("#wl li", { timeout: 10000 });
    const h0 = await p.evaluate(() => $(".top").getBoundingClientRect().height);

    // 打開 2330 並切到「籌碼」分頁的非預設子分頁（若有其他子頁則選第 2 個）
    await f.evaluate(() => select("2330"));
    await f.waitForFunction(() => W.sel === "2330" && $("#main").classList.contains("show-detail"), null, { timeout: 10000 });
    await f.click('#dTabs [data-t="chips"]');
    await f.waitForFunction(() => W.dtab === "chips", null, { timeout: 10000 });
    const pickedSub = await f.evaluate(() => {
      const btns = [...document.querySelectorAll("#sxNav [data-dsub]")];
      const target = btns[1]?.dataset.dsub || btns[0]?.dataset.dsub || null;
      if (target) setDsub(target);
      W.__ctxMarker = "keep-2330";
      return target;
    });

    // 點擊個股頁「AI 診斷」進學堂
    await f.click("#learnLink");
    await p.waitForFunction(() => CUR_ZONE === "school" && CUR_SUB === "shot" && $("#realCode").value === "2330", null, { timeout: 10000 });
    await p.waitForFunction(() => !$("#navBackFab")?.hidden && /回2330/.test($("#navBackFab").textContent), null, { timeout: 5000 });

    if (touch) {
      const h1 = await p.evaluate(() => $(".top").getBoundingClientRect().height);
      assert.equal(h1, h0, `${width}px 頂列高度 ${h0} → ${h1}，不可跳動`);
      const hit = await p.evaluate(() => { const r = $("#navBackFab").getBoundingClientRect(); return { w: r.width, h: r.height }; });
      assert.ok(hit.w >= 44 && hit.h >= 44, `${width}px 返回鈕點擊區 ${hit.w}×${hit.h} 要 ≥ 44`);
    }
    assert.ok(await noHOverflow(p), `${width}px 學堂 AI 診斷不可橫向溢位`);

    // 點頂部返回鈕：等待 iframe 處理完 watch-mode，確認回到原分區、同一檔 2330、原 chips 分頁與子分頁且不重設上下文
    await waitWatchMode(f, () => p.click("#navBackFab"));
    await p.waitForFunction(() => CUR_ZONE === "watch" && CUR_SUB === "list" && !$("#view-watch").hidden, null, { timeout: 10000 });
    await f.waitForFunction(([sub]) => {
      return $("#main").classList.contains("show-detail")
        && W.sel === "2330"
        && W.dtab === "chips"
        && (!sub || dSub("chips") === sub)
        && W.__ctxMarker === "keep-2330";
    }, [pickedSub], { timeout: 10000 });
    assert.equal(await p.evaluate(() => $("#navBackFab")?.hidden !== false), true, "回到看盤後外層返回鈕應隱藏");
    assert.ok(await noHOverflow(p), `${width}px 返回原個股後不可橫向溢位`);

    await ctx.close(); assert.deepEqual(errs, []);
  }
});

test("D-02：連續切換不同股票與分頁（2330 → 2317 → 2454）不會誤回前一檔；點主導覽會清掉舊返回目標", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html#watch/list", { width: 390, touch: true });
  const f = await watchFrame(p);
  await f.waitForSelector("#wl li", { timeout: 10000 });

  // 第 1 檔：2330 籌碼分頁 → AI 診斷 → 返回 2330
  await openStock(f, "2330", "chips");
  await f.click("#learnLink");
  await p.waitForFunction(() => CUR_SUB === "shot" && /回2330/.test($("#navBackFab").textContent), null, { timeout: 10000 });
  await waitWatchMode(f, () => p.click("#navBackFab"));
  await f.waitForFunction(() => W.sel === "2330" && W.dtab === "chips" && $("#main").classList.contains("show-detail"), null, { timeout: 10000 });

  // 第 2 檔：切到 2317 財務分頁（指定子分頁）→ AI 診斷 → 返回 2317（不可誤回 2330）
  await openStock(f, "2317", "fin");
  const finSub = await f.evaluate(() => {
    const btns = [...document.querySelectorAll("#sxNav [data-dsub]")];
    const target = btns[1]?.dataset.dsub || btns[0]?.dataset.dsub || null;
    if (target) setDsub(target);
    return target;
  });
  await f.click("#learnLink");
  await p.waitForFunction(() => CUR_SUB === "shot" && $("#realCode").value === "2317" && /回2317/.test($("#navBackFab").textContent), null, { timeout: 10000 });
  await waitWatchMode(f, () => p.click("#navBackFab"));
  await f.waitForFunction(([sub]) => {
    return $("#main").classList.contains("show-detail") && W.sel === "2317" && W.dtab === "fin" && (!sub || dSub("fin") === sub);
  }, [finSub], { timeout: 10000 });

  // 第 3 檔：進 AI 診斷後不點返回，直接點主導覽回看盤換 2454 技術分頁 → 再進 AI 診斷 → 返回 2454
  await f.click("#learnLink");
  await p.waitForFunction(() => CUR_SUB === "shot" && /回2317/.test($("#navBackFab").textContent), null, { timeout: 10000 });
  await waitWatchMode(f, () => p.click("#tab-btn-watch"));
  await p.waitForFunction(() => CUR_ZONE === "watch" && !NAV_RET, null, { timeout: 10000 });
  await f.waitForFunction(() => !$("#main").classList.contains("show-detail"), null, { timeout: 10000 });
  await openStock(f, "2454", "tech");
  await f.click("#learnLink");
  await p.waitForFunction(() => CUR_SUB === "shot" && $("#realCode").value === "2454" && /回2454/.test($("#navBackFab").textContent), null, { timeout: 10000 });
  await waitWatchMode(f, () => p.click("#navBackFab"));
  await f.waitForFunction(() => $("#main").classList.contains("show-detail") && W.sel === "2454" && W.dtab === "tech", null, { timeout: 10000 });

  await ctx.close(); assert.deepEqual(errs, []);
});

test("D-02：從非看盤區（研究 → 選股）進 AI 診斷返回原區與原個股；加權 T00 支援瀏覽器上一頁；舊 hash 與 ?code 相容", async () => {
  // 研究 → 選股打開 2330 總覽分頁 → AI 診斷 → 返回研究 → 選股且 2330 仍開啟
  const { ctx, p, errs } = await open(B, S.url, "index.html#research/screen", { width: 1280 });
  const f = await watchFrame(p);
  await f.waitForFunction(() => W.lt === "screen", null, { timeout: 10000 });
  await openStock(f, "2330", "ovw");
  await f.click("#learnLink");
  await p.waitForFunction(() => CUR_ZONE === "school" && CUR_SUB === "shot" && /回2330/.test($("#navBackFab").textContent), null, { timeout: 10000 });
  await waitWatchMode(f, () => p.click("#navBackFab"));
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "screen", null, { timeout: 10000 });
  await f.waitForFunction(() => $("#main").classList.contains("show-detail") && W.sel === "2330" && W.dtab === "ovw", null, { timeout: 10000 });

  // 加權指數 T00 技術分頁 → AI 診斷 → 顯示「‹ 回加權」→ 瀏覽器上一頁返回 T00 技術分頁
  await openStock(f, "T00", "tech");
  await f.click("#learnLink");
  await p.waitForFunction(() => CUR_SUB === "shot" && $("#realCode").value === "加權" && /回加權/.test($("#navBackFab").textContent), null, { timeout: 10000 });
  await waitWatchMode(f, () => p.goBack());
  await p.waitForFunction(() => CUR_ZONE === "research" && CUR_SUB === "screen", null, { timeout: 10000 });
  await f.waitForFunction(() => $("#main").classList.contains("show-detail") && W.sel === "T00" && W.dtab === "tech", null, { timeout: 10000 });
  await ctx.close(); assert.deepEqual(errs, []);

  // 舊 hash（#shot 與 ?code=2330#shot）仍正常可用且無殘留返回鈕
  for (const path of ["index.html#shot", "index.html?code=2330#shot"]) {
    const o = await open(B, S.url, path, { width: 390, touch: true });
    await o.p.waitForFunction(() => CUR_ZONE === "school" && CUR_SUB === "shot", null, { timeout: 10000 });
    if (path.includes("code=2330")) {
      await o.p.waitForFunction(() => $("#realCode").value === "2330", null, { timeout: 10000 });
    }
    assert.equal(await o.p.evaluate(() => !NAV_RET), true, `${path} 不應殘留 NAV_RET`);
    assert.ok(await noHOverflow(o.p), `${path} 390px 不可橫向溢位`);
    await o.ctx.close(); assert.deepEqual(o.errs, []);
  }
});
