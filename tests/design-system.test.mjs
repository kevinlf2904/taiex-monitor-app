// A1 全無框設計規範（docs/design-system.md）的靜態護欄：文件存在且由 AGENTS.md 索引、共用 CSS 不回到膠囊／雙線、數字字型簡寫不清掉 tabular-nums
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const rd = f => readFile(new URL(`../${f}`, import.meta.url), "utf8").then(s => s.replace(/\r\n/g, "\n"));
// 去掉 /* … */ 註解再比對，註解裡提到 999px 不算
const css = async f => (await rd(f)).replace(/\/\*[\s\S]*?\*\//g, "");

test("設計規範：docs/design-system.md 存在、由 AGENTS.md 索引，並寫明判斷規則與 token", async () => {
  const [doc, ag] = await Promise.all([rd("docs/design-system.md"), rd("AGENTS.md")]);
  assert.match(ag, /docs\/design-system\.md/, "AGENTS.md 要索引設計規範");
  for (const k of ["--radius-btn", "--radius-badge", "--radius-banner", "--warn-ink", "--danger", "--ok", "--info", "--tier4-active-bg", "--tier4-indicator", "999px", "4.5:1", "3:1", "tabular-nums", "2–5", "兩層", "44px", "::after"])
    assert.ok(doc.includes(k), `docs/design-system.md 缺少「${k}」`);
});

test("設計規範：core.css 沒有 999px 膠囊、語意 token 齊全，數字字型的 font 簡寫都補回 tabular-nums", async () => {
  const c = await css("learner/core.css");
  assert.doesNotMatch(c, /\b99+px\b/, "core.css 不可再用 99px／999px 膠囊圓角");
  for (const k of ["--radius-btn", "--radius-badge", "--radius-banner", "--warn-ink", "--warn-soft", "--danger", "--danger-ink", "--danger-soft", "--ok", "--ok-ink", "--ok-soft", "--info", "--info-ink", "--info-soft", "--tier4-active-bg", "--tier4-indicator"])
    assert.match(c, new RegExp(`${k}:`), `core.css 缺少 ${k}`);
  // 每條規則（{ … }）裡只要有 font: 簡寫配數字／等寬字型變數，就要在同一條規則補 font-variant-numeric: tabular-nums
  const bad = [];
  for (const [, sel, body] of c.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    for (const d of body.split(";")) if (/^\s*font\s*:[^;]*var\(--(?:font-num|font-mono|f-num)\)/.test(d) && !/font-variant-numeric\s*:\s*tabular-nums/.test(body)) bad.push(sel.trim());
  assert.deepEqual(bad, [], "font 簡寫會把 tabular-nums 重置成 normal");
  assert.match(c, /\.mkt-tag\.stale\s*\{[^}]*--warn-ink/, "過期標籤要用警告色，不用 --down 綠色");
});

test("設計規範：minimal.css 主選單不疊第二條線、lab 等寬字型順序、主站按鈕不用 999px", async () => {
  const m = await css("learner/minimal.css");
  for (const [, sel, body] of m.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    if (/\.tabs button\[aria-selected="true"\]/.test(sel)) assert.doesNotMatch(body, /box-shadow:\s*inset/, `主選單選中只能有 index.html 的 ::after 一條線（#2）：${sel.trim()}`);
  assert.match(m, /--font-lab-m:\s*"JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, "Noto Sans TC", monospace;/, "等寬字要排在 Noto Sans TC 前面（#27）");
  assert.match(m, /#lessonToc a, #lessonToc button, \.icon-btn, \.theme-btn, \.chip \{ border-radius: var\(--radius-btn, 4px\); \}/);
  const idx = (await rd("learner/index.html")).replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(idx, /border-radius:\s*99+px/, "index.html 不可再用 99px／999px 膠囊圓角");
});

test("設計規範：備援站收合標籤用 CSS ::after 畫箭頭、文字維持「備援站」、補 aria-expanded", async () => {
  const b = await rd("learner/backup.js");
  assert.match(b, /#klBackup\.kb-min button::after\{content:" ▾"/);
  assert.match(b, /tag: "備援站"/);
  assert.match(b, /mini\.setAttribute\("aria-expanded", "false"\)/);
  assert.doesNotMatch(b, /border:1px solid currentColor/, "備援站按鈕不畫四邊框");
});
