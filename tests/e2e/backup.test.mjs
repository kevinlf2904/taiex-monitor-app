// GitHub Pages 備援站（learner/datasrc.js、learner/backup.js）：本機用 ?backup=1 模擬備援站，390×844 與 1280×800
// 1. index、watch、savings 都能打開，提示條可見、390 寬最多 3 行、1280 寬 1 行，不蓋住底部固定的提示條與按鈕
// 2. 沒有任何對 /api/ 的網路請求；console.error 與 pageerror 為 0（含看盤頁切換 2 個分頁）
// 3. 「了解更多」與收合；收合在同一個分頁重新整理後保留
// 4. 離線重新整理可從 Service Worker 快取打開；載入後靜置 10 分鐘（假時鐘）除了 version.json 沒有新請求
// 5. 不帶 ?backup=1 沒有提示條
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, mock } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

async function openB(file, { width, height, sw = false, clock = false, backup = true } = {}) {
  const ctx = await B.newContext({ viewport: { width, height }, hasTouch: width < 500, isMobile: width < 500, serviceWorkers: sw ? "allow" : "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  await mock(ctx);
  const reqs = [], errs = [], p = await ctx.newPage();
  ctx.on("request", r => reqs.push(r.url()));
  p.on("pageerror", e => errs.push(`pageerror ${e.message}`));
  // 測試一律離線（_harness.mjs 擋掉所有外部 https，例如 Google Fonts）：被擋的外部資源產生的 console 錯誤不算，其他都算
  p.on("console", m => { if (m.type() === "error" && !(/^Failed to load resource: net::ERR_FAILED$/.test(m.text()) && !m.location().url.startsWith(S.url))) errs.push(`console ${m.text()} ${m.location().url}`); });
  p.on("dialog", d => d.accept());
  if (clock) await p.clock.install({ time: new Date("2026-12-19T10:00:00+08:00") }); // 週六：不是盤中
  await p.goto(`${S.url}/learner/${file}${backup ? (file.includes("?") ? "&" : "?") + "backup=1" : ""}`);
  return { ctx, p, reqs, errs };
}
const apiReqs = reqs => reqs.filter(u => /^https?:\/\/[^/]+\/(?:[^/]+\/)?api\//.test(u));
// 行數：提示條那一列文字的 client rects 依高度分組
const lines = p => p.evaluate(() => { const row = document.querySelector("#klBackup .kb-row"), r = document.createRange(); r.selectNodeContents(row);
  const tops = []; for (const x of r.getClientRects()) if (x.width > 0 && !tops.some(t => Math.abs(t - x.top) < 8)) tops.push(x.top); return tops.length; });
// 底部固定（position: fixed／sticky 且貼在畫面下半部）的可見元素，和提示條是否重疊
const overlaps = p => p.evaluate(() => { const b = document.getElementById("klBackup").getBoundingClientRect(), out = [];
  for (const e of document.querySelectorAll("body *")) { if (e.closest("#klBackup")) continue; const s = getComputedStyle(e); if (!/fixed|sticky/.test(s.position) || s.display === "none" || s.visibility === "hidden") continue;
    const r = e.getBoundingClientRect(); if (!r.width || !r.height || r.top < innerHeight / 2) continue;
    if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) out.push(e.id || e.className); }
  return out; });

for (const [width, height] of [[390, 844], [1280, 800]]) {
  for (const file of ["index.html", "watch.html", "savings.html"]) {
    test(`備援站 ${file} (${width}×${height})：能打開、提示條可見、行數、不蓋住底部元素、沒有 /api 請求、0 錯誤`, async () => {
      const { ctx, p, reqs, errs } = await openB(file, { width, height });
      const bar = p.locator("#klBackup");
      await bar.waitFor({ state: "visible" });
      await assert.doesNotReject(p.locator("#klBackup .kb-row").first().getByText("KLineLab 正式站暫時無法使用", { exact: false }).waitFor());
      assert.equal(await bar.getAttribute("role"), "status");
      await p.waitForTimeout(1200);
      if (file === "watch.html") for (const lt of ["mkt", "today"]) { await p.evaluate(lt => setLt(lt), lt); await p.waitForTimeout(800); }
      if (file === "index.html") { const f = p.frames().find(f => /watch\.html/.test(f.url())); if (f) assert.equal(await f.locator("#klBackup").count(), 0, "iframe 內不顯示提示條"); }
      const n = await lines(p);
      assert.ok(width < 500 ? n <= 3 : n === 1, `${width}px 提示條 ${n} 行`);
      assert.deepEqual(await overlaps(p), [], "提示條不和底部固定元素重疊");
      assert.ok((await p.evaluate(() => document.body.innerText.length)) > 200, "頁面不是空白");
      assert.deepEqual(apiReqs(reqs), [], "備援站不應送出 /api 請求");
      assert.deepEqual(errs, []);
      await ctx.close();
    });
  }
}

test("備援站：「了解更多」展開面板，收合後只剩小標籤，同一分頁重新整理後仍收合，再點展開", async () => {
  const { ctx, p, errs } = await openB("savings.html", { width: 390, height: 844 });
  await p.locator("#klBackup").waitFor();
  await p.getByRole("button", { name: "了解更多" }).click();
  await p.locator("#klBackupPanel").getByText("可能延遲一天以上，不是即時行情", { exact: false }).waitFor();
  await p.locator("#klBackupPanel").getByText("本機測試版", { exact: false }).waitFor();
  await p.locator("#klBackupPanel").getByText("不構成投資建議", { exact: false }).waitFor();
  await p.locator("#klBackup").getByRole("button", { name: "收合" }).click();
  await p.locator("#klBackup.kb-min").waitFor();
  assert.equal(await p.locator("#klBackupPanel").isVisible(), false);
  await p.reload();
  await p.locator("#klBackup.kb-min").waitFor();
  await p.locator("#klBackup").getByRole("button", { name: "備援站" }).click();
  await p.locator("#klBackup:not(.kb-min)").getByText("不提供即時報價", { exact: false }).waitFor();
  assert.deepEqual(errs, []);
  await ctx.close();
});

// A1 全無框（docs/design-system.md #12）：收合後的「備援站」小標籤沒有四邊框、只留左側 3px 色條，展開箭頭用 CSS ::after（文字仍是「備援站」），
// 有 aria-expanded="false"，三頁（含不吃 core.css 的 savings.html）文字對比 ≥ 4.5:1，390 與 1280 都不換行
for (const width of [390, 1280]) {
  test(`備援站收合標籤（${width}）：三頁無四邊框、左 3px 色條、▾ 箭頭、aria-expanded、對比 ≥ 4.5`, async () => {
    for (const file of ["index.html", "watch.html", "savings.html"]) {
      const { ctx, p, errs } = await openB(file, { width, height: width < 500 ? 844 : 800 });
      await p.locator("#klBackup").getByRole("button", { name: "收合" }).click();
      const mini = p.locator("#klBackup.kb-min .kb-row:not([hidden]) button");
      await mini.waitFor();
      const m = await mini.evaluate(b => {
        const s = getComputedStyle(b), a = getComputedStyle(b, "::after");
        const rgb = c => c.match(/[\d.]+/g).slice(0, 3).map(Number);
        const lum = c => { const [r, g, x] = rgb(c).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * x; };
        const [hi, lo] = [lum(s.color), lum(s.backgroundColor)].sort((x, y) => y - x);
        const on = k => parseFloat(s[`border${k}Width`]) > 0 && s[`border${k}Style`] !== "none";
        return { text: b.textContent, exp: b.getAttribute("aria-expanded"), sides: ["Top", "Right", "Bottom", "Left"].filter(on), left: s.borderLeftWidth, radius: parseFloat(s.borderTopLeftRadius), after: a.content, cr: (hi + 0.05) / (lo + 0.05), h: b.getBoundingClientRect().height };
      });
      const tag = `${file} ${width}`;
      assert.equal(m.text, "備援站", `${tag} 文字不可加箭頭（箭頭用 ::after）`);
      assert.equal(m.exp, "false", `${tag} 收合時 aria-expanded 應為 false`);
      assert.deepEqual(m.sides, ["Left"], `${tag} 只留左側色條，實測 ${m.sides}`);
      assert.equal(m.left, "3px");
      assert.ok(m.radius <= 6, `${tag} 圓角 ${m.radius}`);
      assert.match(m.after, /▾/, `${tag} ::after 應有展開箭頭`);
      assert.ok(m.cr >= 4.5, `${tag} 對比 ${m.cr.toFixed(2)}`);
      assert.ok(m.h < 48, `${tag} 小標籤一行，高 ${m.h}`);
      // 手機觸控熱區 ≥ 44px（驗收 P3-2）：外觀維持 32px，用透明 ::before 往上下各延伸，點標籤上緣外 5px 仍命中這顆按鈕
      if (width < 500) {
        const hit = await mini.evaluate(b => { const r = b.getBoundingClientRect(), s = getComputedStyle(b, "::before"), t = parseFloat(s.top), bo = parseFloat(s.bottom);
          return { h: r.height - t - bo, up: document.elementFromPoint(r.left + r.width / 2, Math.max(0.5, r.top - 5)) === b, down: document.elementFromPoint(r.left + r.width / 2, r.bottom + 5) === b }; });
        assert.ok(hit.h >= 44 && hit.up && hit.down, `${tag} 觸控熱區 ${hit.h}px（上 ${hit.up}／下 ${hit.down}）`);
      }
      assert.equal(await p.getByRole("button", { name: "備援站", exact: true }).count(), 1, `${tag} 箭頭不應讀進按鈕名稱`);
      // 用 Chromium 自己的無障礙樹（CDP）再確認一次：名稱是「備援站」、不含 ::after 的 ▾，且 expanded=false
      const cdp = await ctx.newCDPSession(p), ax = (await cdp.send("Accessibility.getFullAXTree")).nodes.filter(n => n.role?.value === "button" && /備援站/.test(n.name?.value || ""));
      assert.deepEqual(ax.map(n => [n.name.value, (n.properties || []).find(x => x.name === "expanded")?.value.value]), [["備援站", false]], `${tag} Chromium 無障礙樹名稱`);
      assert.deepEqual(errs, []);
      await ctx.close();
    }
  });
}

test("備援站：離線重新整理可從 Service Worker 快取打開，提示條仍在", async () => {
  const { ctx, p, errs } = await openB("watch.html", { width: 1280, height: 800, sw: true });
  await p.locator("#klBackup").waitFor();
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload(); await p.locator("#klBackup").waitFor(); await p.waitForTimeout(800); // 有 Service Worker 控制後再載一次，頁面與程式才進快取
  await ctx.setOffline(true);
  await p.reload();
  await p.locator("#klBackup").getByText("KLineLab 正式站暫時無法使用", { exact: false }).waitFor();
  assert.ok(await p.evaluate(() => !!navigator.serviceWorker.controller));
  assert.deepEqual(errs.filter(e => !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(e)), []);
  await ctx.close();
});

test("備援站：載入後靜置 10 分鐘（假時鐘），除了 version.json 沒有新的請求", async () => {
  for (const file of ["index.html", "watch.html", "savings.html"]) {
    const { ctx, p, reqs, errs } = await openB(file, { width: 1280, height: 800, clock: true });
    await p.locator("#klBackup").waitFor();
    await p.clock.runFor(5000); await p.waitForTimeout(1500); // 開頁的載入跑完
    const before = reqs.length;
    for (let i = 0; i < 10; i++) { await p.clock.runFor(60_000); await p.waitForTimeout(100); }
    const extra = reqs.slice(before).filter(u => !/\/version\.json(\?|$)/.test(u));
    assert.deepEqual(extra, [], `${file} 靜置時多出請求`);
    assert.deepEqual(apiReqs(reqs), []);
    assert.deepEqual(errs, []);
    await ctx.close();
  }
});

test("正式行為不變：不帶 ?backup=1 沒有提示條", async () => {
  for (const file of ["index.html", "savings.html"]) {
    const { ctx, p } = await openB(file, { width: 1280, height: 800, backup: false });
    await p.waitForTimeout(1200);
    assert.equal(await p.locator("#klBackup").count(), 0, file);
    assert.equal(await p.evaluate(() => !!window.__klBackup), false);
    await ctx.close();
  }
});

// pro.html 不放上備援站（pages.yml 排除）：備援站隱藏所有通往它的連結，之後才動態加進來的也算；正式站照常顯示
const PRO = 'a[href*="pro.html"]';
for (const width of [390, 1280]) test(`備援站 ${width}：看不到、也按不到通往 pro.html 的連結（含動態產生的），其他連結不受影響；正式站照常`, async () => {
  for (const file of ["index.html", "watch.html", "savings.html"]) {
    const seen = {};
    for (const backup of [false, true]) {
      const { ctx, p, errs } = await openB(file, { width, height: 844, backup });
      if (backup) await p.locator("#klBackup").waitFor(); else await p.waitForTimeout(600);
      await p.evaluate(() => { const d = document.createElement("div"); d.id = "dyn"; document.body.append(d);
        d.innerHTML = '<a href="pro.html">1</a><a href="./pro.html?x=1#y">2</a><a class="hero-btn" href="/learner/pro.html">3</a><a id="keep" href="watch.html">4</a><a id="keep2" href="mypro.html">5</a>'; });
      seen[backup] = await p.locator(PRO).evaluateAll(L => L.filter(a => a.id !== "keep2" && a.getClientRects().length).length);
      assert.ok(await p.locator("#keep").isVisible()); assert.ok(await p.locator("#keep2").isVisible(), "檔名只是結尾相同的不算");
      if (file === "index.html") { const ft = (await p.locator("footer .ft-brand").innerText()).trim();
        if (backup) assert.match(ft, /看盤終端$/, "連結隱藏後不留下懸空的「・」"); else assert.match(ft, /看盤終端・公開測試版 \(Beta\)$/); }
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${file} 沒有橫向溢出`);
      assert.deepEqual(errs, []);
      await ctx.close();
    }
    assert.ok(seen.false >= (file === "index.html" ? 5 : 3), `正式站 ${file} 看得到連結：${seen.false}`);
    assert.equal(seen.true, 0, `備援站 ${file} 不應看到連結`);
  }
});
