// PR-B2-2（#19）護欄：.td-heat 熱圖在 7 風格 × 亮暗（14 組）下，所有格子的「實際底色 vs 文字色」WCAG 對比 ≥ 4.5:1
// （含最大漲跌幅的 87% 濃度格——原本 7 套深色 1.72–2.91 全不及格之處）。直接以 brief.js 的 tdLiveViz() 注入
// 固定漲跌幅（涵蓋濃度階梯 0.12–0.87 與中段死區），不依賴報價資料流，零 console 錯誤。
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

const STYLES = ["lab", "layout", "minimal", "pro", "blue", "paper", "chalk"];
// 漲跌幅（%）：±6.4 → 濃度 0.87（#19 原最大濃度）；±2.9 → 0.555（對比死區）；±1.3 → 0.315；0.4 → 0.195
const Q = [["2330", 6.4], ["2454", -6.4], ["0050", 2.9], ["00878", -2.9], ["2303", 1.3], ["2308", -1.3], ["3711", 0.4]];

const measure = (p, st, th) => p.evaluate(([st, th, Q]) => {
  const lum = c => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const parseC = s => { let m = s.match(/^rgba?\(([^)]+)\)$/); if (m) return m[1].split(",").slice(0, 3).map(parseFloat);
    m = s.match(/^color\(\s*srgb\s+([^)]+)\)$/i); if (m) return m[1].trim().split(/\s+/).slice(0, 3).map(x => parseFloat(x) * 255); return null; };
  const contrast = (a, b) => { const A = parseC(a), B = parseC(b); if (!A || !B) return 0; const [x, y] = [lum(A), lum(B)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  applyStyle(st, false); document.documentElement.dataset.theme = th;
  W.quotes.clear(); for (const [c, v] of Q) W.quotes.set(c, { code: c, name: "股" + c, chgPct: v, price: 100, prev: 100 / (1 + v / 100) });
  const d = document.createElement("div"); d.innerHTML = tdLiveViz([], new Set(Q.map(([c]) => c)), true);
  const spans = [...d.querySelectorAll(".td-heat span")]; document.body.append(d);
  const out = spans.map(s => { const cs = getComputedStyle(s); return { cls: s.className, bg: cs.backgroundColor, fg: cs.color, c: contrast(cs.backgroundColor, cs.color) }; });
  d.remove(); return out;
}, [st, th, Q]);

test(".td-heat 熱圖：14 組風格×亮暗所有格子對比 ≥4.5:1（#19，PR-B2-2）", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await p.waitForFunction(() => typeof tdLiveViz === "function" && typeof applyStyle === "function", null, { timeout: 20000 });
  for (const st of STYLES) for (const th of ["light", "dark"]) {
    const cells = await measure(p, st, th);
    assert.equal(cells.length, Q.length, `${st}/${th}：熱圖格數要齊（${JSON.stringify(cells)}）`);
    const worst = cells.reduce((a, b) => (b.c < a.c ? b : a));
    assert.ok(worst.c >= 4.5, `${st}/${th}：最差格對比 ${worst.c.toFixed(2)}:1（${worst.cls}，bg ${worst.bg}／fg ${worst.fg}），要 ≥4.5:1`);
  }
  await ctx.close(); assert.deepEqual(errs, []);
});

test(".td-heat 熱圖：切主題／風格後不重繪仍逐格 ≥4.5:1，強弱格可分辨（PR #563 驗收 P1＋P2）", async () => {
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await p.waitForFunction(() => typeof tdLiveViz === "function" && typeof applyStyle === "function", null, { timeout: 20000 });
  const inject = () => p.evaluate(Q => { W.quotes.clear(); for (const [c, v] of Q) W.quotes.set(c, { code: c, name: "股" + c, chgPct: v, price: 100, prev: 100 / (1 + v / 100) }); const d = document.createElement("div"); d.id = "td-heat-probe"; d.innerHTML = tdLiveViz([], new Set(Q.map(([c]) => c)), true); document.body.append(d); return d.querySelectorAll(".td-heat span").length; }, Q);
  const worstOf = () => p.evaluate(() => {
    const lum = c => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    const parseC = s => { let m = s.match(/^rgba?\(([^)]+)\)$/); if (m) return m[1].split(",").slice(0, 3).map(parseFloat); m = s.match(/^color\(\s*srgb\s+([^)]+)\)$/i); return m ? m[1].trim().split(/\s+/).slice(0, 3).map(x => parseFloat(x) * 255) : null; };
    const cells = [...document.querySelectorAll("#td-heat-probe .td-heat span")].map(s => { const cs = getComputedStyle(s); const A = parseC(cs.backgroundColor), B = parseC(cs.color); const [x, y] = A && B ? [lum(A), lum(B)].sort((p, q) => q - p) : [0, 1]; return { v: s.dataset.v, bg: cs.backgroundColor, fg: cs.color, c: A && B ? (x + 0.05) / (y + 0.05) : 0, rgb: A }; });
    const dist = (a, b) => a && b ? Math.round(Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0))) : 0;
    return { cells, strongMid: dist(cells.find(c => c.v === "6.4")?.rgb, cells.find(c => c.v === "2.9")?.rgb) };
  });
  // P1-a：minimal dark → light（不重繪，靠 MutationObserver 重算 inline 樣式）
  await p.evaluate(() => { applyStyle("minimal", false); document.documentElement.dataset.theme = "dark"; document.querySelectorAll("#td-heat-probe").forEach(d => d.remove()); });
  assert.equal(await inject(), Q.length);
  await p.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await p.waitForTimeout(200);
  let r = await worstOf();
  assert.equal(r.cells.length, Q.length, "切換後格數不變");
  assert.ok(r.cells.every(c => c.c >= 4.5), `minimal dark→light：最差對比 ${Math.min(...r.cells.map(c => c.c)).toFixed(2)}:1，要 ≥4.5:1`);
  // P2：強（6.4%）與中（2.9%）格底色要可分辨（驗收當時 ΔRGB 僅 4.2）
  assert.ok(r.strongMid >= 24, `minimal/light 強弱格 ΔRGB ${r.strongMid}，要 ≥24`);
  // P1-b：light → dark
  await p.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await p.waitForTimeout(200);
  r = await worstOf();
  assert.ok(r.cells.every(c => c.c >= 4.5), `minimal light→dark：最差對比 ${Math.min(...r.cells.map(c => c.c)).toFixed(2)}:1，要 ≥4.5:1`);
  // P1-c：lab dark → paper light（換風格）
  await p.evaluate(() => { document.querySelectorAll("#td-heat-probe").forEach(d => d.remove()); applyStyle("lab", false); document.documentElement.dataset.theme = "dark"; });
  assert.equal(await inject(), Q.length);
  await p.evaluate(() => { applyStyle("paper", false); document.documentElement.dataset.theme = "light"; });
  await p.waitForTimeout(200);
  r = await worstOf();
  assert.ok(r.cells.every(c => c.c >= 4.5), `lab dark→paper light：最差對比 ${Math.min(...r.cells.map(c => c.c)).toFixed(2)}:1，要 ≥4.5:1`);
  assert.ok(r.strongMid >= 24, `paper/light 強弱格 ΔRGB ${r.strongMid}，要 ≥24`);
  await ctx.close(); assert.deepEqual(errs, []);
});
