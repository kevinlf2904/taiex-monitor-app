// A1 全無框護欄（docs/design-system.md）第一批：core.css、minimal.css、index.html 的部分；看盤頁（watch.html）的護欄在第二批補上。
// 1. 7 套風格 × 深淺色（14 組）語意 token 與深色漲跌色的 WCAG 對比（文字 ≥ 4.5:1、選中指示器非文字 ≥ 3:1）
// 2. 主選單 .tabs 選中只有一條線：390 頂緣、1280 底緣，沒有 box-shadow 第二條線（#2）
// 3. 主站捷徑（釘選列、搜尋快捷、返回鈕、今日市場跳轉）與唯讀標籤：無四邊框、圓角 ≤ 6px；可點捷徑有箭頭、唯讀標籤沒有（#6 #7 #8）
// 4. 橫滑表格容器有左右陰影提示（#29）；core.css 的數字字型簡寫不清掉 tabular-nums（#22）
// 設 A1_REPORT=1 會印出 14 組對比表（自驗用）。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const STYLES = ["lab", "layout", "minimal", "pro", "blue", "paper", "chalk"];
const COMBOS = STYLES.flatMap(s => ["light", "dark"].map(t => [s, t]));

// 在頁面裡算對比：顏色字串 → [r,g,b,a]（支援 rgb()/rgba()/color(srgb …)），半透明疊到底色上再算 WCAG 相對亮度
const PAGE_FN = () => {
  const parse = c => {
    let m = c.match(/^rgba?\(([^)]+)\)/); if (m) { const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]; }
    m = c.match(/^color\(srgb ([^)]+)\)/); if (m) { const v = m[1].split(/[ /]+/).filter(Boolean).map(Number); return [v[0] * 255, v[1] * 255, v[2] * 255, v.length > 3 ? v[3] : 1]; }
    if (c === "transparent") return [0, 0, 0, 0];
    throw new Error("看不懂的顏色 " + c);
  };
  const over = (f, b) => [0, 1, 2].map(i => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
  const lum = c => { const [r, g, b] = c.slice(0, 3).map(x => { x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const probe = document.getElementById("probe") || document.body.appendChild(Object.assign(document.createElement("i"), { id: "probe" }));
  const col = (v, prop = "color") => { probe.style.cssText = ""; probe.style[prop] = `var(${v})`; return parse(getComputedStyle(probe)[prop]); };
  window.__a1 = { parse, over, ratio, col };
};

test("A1 對比：14 組風格 × 主題，語意色、深色漲跌色與 L4 選中指示器都達標", async () => {
  const ctx = await B.newContext({ viewport: { width: 600, height: 400 } }); await mock(ctx); const p = await ctx.newPage();
  await p.goto(`${S.url}/learner/version.json`);
  await p.setContent(`<!doctype html><html><head><base href="${S.url}/learner/"><link rel="stylesheet" href="core.css"><link rel="stylesheet" href="minimal.css"></head><body><span class="pa-badge">練習</span></body></html>`, { waitUntil: "load" });
  await p.evaluate(PAGE_FN);
  const rows = [], bad = [];
  for (const [style, theme] of COMBOS) {
    const r = await p.evaluate(([style, theme]) => {
      const h = document.documentElement; h.setAttribute("data-style", style); h.setAttribute("data-theme", theme);
      const { over, ratio, col } = window.__a1, out = {};
      const dark = theme === "dark" || style === "chalk";
      const bases = { bg: col("--bg", "backgroundColor"), sf: col("--surface", "backgroundColor") };
      // 語意色：-ink 字放在 -soft 淡底上（淡底疊在頁面底或面板底）
      for (const k of ["warn", "danger", "ok", "info"]) for (const [bn, b] of Object.entries(bases))
        out[`${k}-ink/${k}-soft@${bn}`] = [ratio(col(`--${k}-ink`), over(col(`--${k}-soft`, "backgroundColor"), b)), 4.5];
      // L4 選中（方案 21-B）：字在淡底上 ≥ 4.5、左側指示器對淡底 ≥ 3（非文字對比）
      for (const [bn, b] of Object.entries(bases)) {
        const act = over(col("--tier4-active-bg", "backgroundColor"), b);
        out[`ink/tier4-bg@${bn}`] = [ratio(col("--ink"), act), 4.5];
        out[`tier4-indicator/tier4-bg@${bn}`] = [ratio(col("--tier4-indicator", "backgroundColor"), act), 3];
      }
      // 深色模式（含黑板）：漲跌字在 4 層底色、白字在漲跌實心 pill（#17）
      if (dark) {
        const layers = { bg: bases.bg, sf: bases.sf, sf2: col("--surface-2", "backgroundColor"), sf3: col("--surface-3", "backgroundColor") };
        for (const k of ["up", "down", "s1"]) for (const [ln, l] of Object.entries(layers)) out[`${k}@${ln}`] = [ratio(col(`--${k}`), l), 4.5];
        for (const k of ["up-pill", "down-pill"]) out[`#fff/${k}`] = [ratio([255, 255, 255, 1], col(`--${k}`, "backgroundColor")), 4.5];
      }
      // 練習標籤（.pa-badge，core.css）
      const pb = document.querySelector(".pa-badge"), ps = getComputedStyle(pb), pr = window.__a1.parse;
      out["pa-badge"] = [ratio(pr(ps.color), over(pr(ps.backgroundColor), bases.bg)), 4.5];
      out["pa-badge.radius"] = [parseFloat(ps.borderTopLeftRadius), -6];
      return out;
    }, [style, theme]);
    for (const [k, [v, min]] of Object.entries(r)) {
      rows.push(`${style}/${theme}\t${k}\t${v.toFixed(2)}`);
      if (min < 0 ? v > -min : v < min) bad.push(`${style}/${theme} ${k} = ${v.toFixed(2)}（門檻 ${min < 0 ? "≤ " + -min : "≥ " + min}）`);
    }
  }
  if (process.env.A1_REPORT) console.log(rows.join("\n"));
  await ctx.close();
  assert.deepEqual(bad, [], "對比或圓角不達標：\n" + bad.join("\n"));
});

// 主選單選中線：不同風格都只有 ::after 一條（390 頂緣、1280 底緣），沒有 box-shadow
for (const width of [390, 1280]) {
  test(`A1 主選單 .tabs（${width}）：7 套風格 × 深淺色選中只有一條線，沒有第二條陰影線`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "index.html", { width, touch: width < 500 });
    const bad = await p.evaluate(([styles, width]) => {
      const out = [], h = document.documentElement, b = document.querySelector('.tabs button[aria-selected="true"]');
      if (!b) return ["找不到選中的主選單鈕"];
      for (const st of styles) for (const th of ["light", "dark"]) {
        h.setAttribute("data-style", st); h.setAttribute("data-theme", th);
        const s = getComputedStyle(b), a = getComputedStyle(b, "::after"), top = parseFloat(a.borderTopWidth), bot = parseFloat(a.borderBottomWidth);
        const tag = `${st}/${th}`;
        if (s.boxShadow !== "none") out.push(`${tag} box-shadow=${s.boxShadow}`);
        if (width < 500 ? !(top === 2 && bot === 0) : !(bot === 2 && top === 0)) out.push(`${tag} ::after 上 ${top}／下 ${bot}`);
        if (parseFloat(getComputedStyle(b.parentElement).borderTopWidth) > 0 && width < 500 && getComputedStyle(b.parentElement).borderTopColor !== "rgba(0, 0, 0, 0)") out.push(`${tag} 底部選單上緣還有框線`);
      }
      return out;
    }, [STYLES, width]);
    assert.deepEqual(bad, []);
    assert.deepEqual(errs, []);
    await ctx.close();
  });
}

// 主站捷徑、按鈕與唯讀標籤：無四邊框、圓角 ≤ 6px（7 套風格）；可點捷徑有箭頭（::after），唯讀標籤沒有、游標不是手指
test("A1 主站捷徑與標籤（390／1280）：無框 4px 小方角，可點捷徑有箭頭、唯讀標籤沒有", async () => {
  for (const width of [390, 1280]) {
    const { ctx, p, errs } = await open(B, S.url, "index.html", { width, touch: width < 500 });
    const bad = await p.evaluate(([styles, width]) => {
      const out = [], h = document.documentElement;
      const bar = document.getElementById("pinBar"); bar.hidden = false;
      bar.innerHTML = '<span class="pin-ico" aria-hidden="true">★</span><button type="button" data-pin="market/today" aria-current="page">今日市場</button><button type="button" data-pin="watch/list">自選清單</button>';
      const box = document.createElement("div"); box.id = "a1probe";
      box.innerHTML = '<button class="gs-dlg-pill">預測市場</button><button class="ptchip">台積電 <small>2330</small></button><button class="td-jump">資金流向</button>'
        + '<span class="pa-badge">練習</span><div class="td-tmr-w"><span>明日</span></div><span class="mon-v">續強</span><span class="mkt-tag stale"><i></i>過期</span><div class="dh-stale">資料過期</div><button id="navBackFab">‹ 返回</button>';
      document.querySelector("main, #app, body").prepend(box);
      const sides = s => ["Top", "Right", "Bottom", "Left"].filter(k => parseFloat(s[`border${k}Width`]) >= 0.5 && s[`border${k}Style`] !== "none" && !/rgba\(\d+, \d+, \d+, 0\)/.test(s[`border${k}Color`])).length;
      const els = [...bar.querySelectorAll("button"), ...box.querySelectorAll(".gs-dlg-pill, .ptchip, .td-jump, .pa-badge, .td-tmr-w span, .mon-v, .mkt-tag, #navBackFab")];
      for (const st of styles) for (const th of ["light", "dark"]) {
        h.setAttribute("data-style", st); h.setAttribute("data-theme", th);
        for (const e of els) {
          const s = getComputedStyle(e), n = `${st}/${th} ${e.id ? "#" + e.id : "." + (e.className || e.parentElement.className).split(" ")[0]}`;
          if (sides(s) === 4) out.push(`${n} 有四邊框`);
          if (parseFloat(s.borderTopLeftRadius) > 6) out.push(`${n} 圓角 ${s.borderTopLeftRadius}`);
        }
        const ds = getComputedStyle(box.querySelector(".dh-stale"));
        if (sides(ds) !== 1 || parseFloat(ds.borderLeftWidth) !== 3) out.push(`${st}/${th} .dh-stale 應只有左側 3px 色條`);
      }
      h.setAttribute("data-style", "lab"); h.setAttribute("data-theme", "dark");
      // 釘選鈕名稱本身常含「›」（市場 › 排行），不可再疊 ::after 箭頭（驗收 P3-1）；可點提示由列首 ★ 圖示負責
      if (!bar.querySelector(".pin-ico")) out.push("釘選列缺少 ★ 圖示");
      for (const e of bar.querySelectorAll("button")) if (/[›↓▾‹]/.test(getComputedStyle(e, "::after").content)) out.push(`釘選鈕疊了 ::after 箭頭（會出現雙 ›）：${e.textContent}`);
      for (const e of box.querySelectorAll(".gs-dlg-pill, .ptchip, .td-jump")) if (!/[›↓▾‹]/.test(getComputedStyle(e, "::after").content)) out.push(`可點捷徑沒有箭頭：${e.textContent}`);
      for (const e of box.querySelectorAll(".pa-badge, .td-tmr-w span, .mkt-tag")) { const s = getComputedStyle(e); if (s.cursor === "pointer" || /[›↓▾]/.test(getComputedStyle(e, "::after").content)) out.push(`唯讀標籤像可點：${e.textContent}`); }
      const cur = bar.querySelector('[aria-current="page"]'), cs = getComputedStyle(cur);
      if (!/inset/.test(cs.boxShadow) || cs.fontWeight < 600) out.push(`釘選列目前頁沒有左側指示條：${cs.boxShadow} ${cs.fontWeight}`);
      if (width < 500 && matchMedia("(pointer: coarse)").matches && cur.getBoundingClientRect().height < 44) out.push(`釘選鈕手機高度 ${cur.getBoundingClientRect().height} < 44`);
      return out;
    }, [STYLES, width]);
    // 可點捷徑的箭頭只是裝飾：無障礙名稱不含箭頭（CSS content 替代文字為空）
    assert.equal(await p.getByRole("button", { name: "預測市場", exact: true }).count(), 1, "箭頭不應被讀進按鈕名稱");
    assert.deepEqual(bad, [], `${width}：\n` + bad.join("\n"));
    assert.deepEqual(errs, []);
    await ctx.close();
  }
});

// 學堂實戰練習子模式 #practiceNav 是 L3（驗收 P2-1）：13px、透明底無框、選中只有短置中 1.5px 線（不是全寬 2px），線對底色非文字對比 ≥ 3
for (const width of [390, 1280]) {
  test(`A1 #practiceNav（${width}）：L3 規格，7 套風格 × 深淺色`, async () => {
    const { ctx, p, errs } = await open(B, S.url, "index.html", { width, touch: width < 500 });
    await p.evaluate(() => goTab("school/practice"));
    await p.waitForSelector("#practiceNav:not([hidden]) [aria-selected=true]");
    await p.evaluate(PAGE_FN);
    const bad = await p.evaluate(([styles, width]) => {
      const out = [], h = document.documentElement, { parse, over, ratio } = window.__a1;
      const sel = document.querySelector("#practiceNav [aria-selected=true]"), un = document.querySelector("#practiceNav [aria-selected=false]");
      for (const st of styles) for (const th of ["light", "dark"]) {
        h.setAttribute("data-style", st); h.setAttribute("data-theme", th);
        const tag = `${st}/${th}`, s = getComputedStyle(sel), u = getComputedStyle(un), a = getComputedStyle(sel, "::after");
        if (s.fontSize !== "13px" || u.fontSize !== "13px") out.push(`${tag} 字級 ${s.fontSize}`);
        if (+s.fontWeight < 600 || +u.fontWeight >= 600) out.push(`${tag} 字重 選中 ${s.fontWeight}／未選 ${u.fontWeight}`);
        for (const [n, x] of [["選中", s], ["未選", u]]) { if (parse(x.backgroundColor)[3] > 0) out.push(`${tag} ${n}有底色 ${x.backgroundColor}`); if (parseFloat(x.borderTopLeftRadius) > 0 || ["Top", "Right", "Bottom", "Left"].some(k => parseFloat(x[`border${k}Width`]) > 0)) out.push(`${tag} ${n}有框或圓角`); }
        const w = parseFloat(a.width), hh = parseFloat(a.height);
        if (!(w >= 14 && w <= 28 && hh >= 1 && hh <= 2.5) || parseFloat(a.borderBottomWidth) > 0) out.push(`${tag} 選中線應為短置中 1.5px（實測 ${a.width}×${a.height}，底框 ${a.borderBottomWidth}）`);
        const bg = parse(getComputedStyle(document.body).backgroundColor), lr = ratio(over(parse(a.backgroundColor), bg), bg);
        if (lr < 3) out.push(`${tag} 選中線對比 ${lr.toFixed(2)} < 3`);
        if (getComputedStyle(un, "::after").content !== "none") out.push(`${tag} 未選也有線`);
        if (width < 500 && sel.getBoundingClientRect().height < 44) out.push(`${tag} 手機高度 ${sel.getBoundingClientRect().height} < 44`);
      }
      return out;
    }, [STYLES, width]);
    assert.deepEqual(bad, [], bad.join("\n"));
    assert.deepEqual(errs, []);
    await ctx.close();
  });
}

test("A1 橫滑表格（390）：容器有左右陰影提示、捲動後左側出現，core.css 數字簡寫保留 tabular-nums", async () => {
  const { ctx, p, errs } = await open(B, S.url, "index.html", { width: 390, touch: true });
  const r = await p.evaluate(() => {
    // .ctbl 在 core.css 本身就是 overflow-x: auto（.cotbl-wrap 等其他容器的捲動設定在各頁），用它驗證真的能橫滑
    const box = document.createElement("div"); box.className = "ctbl"; box.style.width = "300px";
    box.innerHTML = "<table><tr>" + Array.from({ length: 12 }, (_, i) => `<td style="padding:0 20px;white-space:nowrap">欄位${i}</td>`).join("") + "</tr></table>";
    document.body.prepend(box);
    const s = getComputedStyle(box), nums = {};
    for (const c of ["tsyl", "tstip", "costtag"]) { const e = document.createElement("span"); e.className = c; document.body.append(e); nums[c] = getComputedStyle(e).fontVariantNumeric; }
    const w = document.createElement("div"); w.className = "td-ix-y"; w.innerHTML = "<span>1</span>"; document.body.append(w); nums["td-ix-y span"] = getComputedStyle(w.firstChild).fontVariantNumeric;
    box.scrollLeft = 80; const moved = box.scrollLeft > 0;
    const others = {}; for (const c of ["cotbl-wrap", "rptwrap", "mgscroll", "lghist", "hg-wrap", "tablewrap", "qx-tbl", "oatbl"]) { const e = document.createElement("div"); e.className = c; document.body.append(e); others[c] = getComputedStyle(e).backgroundAttachment; }
    return { img: s.backgroundImage, att: s.backgroundAttachment, bg: s.backgroundColor, scrollable: box.scrollWidth > box.clientWidth && moved, nums, others };
  });
  assert.ok(r.scrollable, "測試表要能橫滑");
  assert.equal((r.img.match(/gradient/g) || []).length, 4, r.img);
  assert.equal(r.att, "local, local, scroll, scroll");
  for (const [k, v] of Object.entries(r.others)) assert.equal(v, "local, local, scroll, scroll", `.${k} 也要有橫滑陰影`);
  assert.equal(r.bg, "rgba(0, 0, 0, 0)", "只畫陰影，不加實心底");
  for (const [k, v] of Object.entries(r.nums)) assert.match(v, /tabular-nums/, `${k} 的 font 簡寫清掉了 tabular-nums`);
  assert.deepEqual(errs, []);
  await ctx.close();
});
