// PR-B1-2（#23 #28 #31）靜態護欄：savings.html 不再覆蓋 --f-num；after.js 股票欄限寬與省略號規則在；
// #31 五張表的 .cotbl-wrap 外層在（未來改模板不可悄悄拿掉橫滑外層）
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const rd = f => readFileSync(new URL(`../learner/${f}`, import.meta.url), "utf8");

test("savings.html：--f-num 維持 IBM Plex Mono，不被 :root 覆蓋成內文字型", () => {
  const s = rd("savings.html");
  assert.match(s, /--f-num:"IBM Plex Mono"/, "--f-num 定義存在");
  assert.ok(!/--f-num:\s*var\(--f-(display|body)\)/.test(s), "--f-num 不得被覆蓋成 --f-display/--f-body");
});

test("after.js：盤後籌碼榜股票欄限寬 112px 只在小螢幕、省略號，⋯ 按鈕不撐寬", () => {
  const s = rd("after.js");
  assert.match(s, /@media \(max-width:\s*600px\)\s*\{\s*\.afrank td:nth-child\(2\)\s*\{[^}]*max-width:\s*112px/, "股票欄限寬要包在 max-width:600px 內");
  assert.match(s, /\.afnm b\s*\{[^}]*text-overflow:\s*ellipsis/, "名稱省略號規則");
  assert.match(s, /\.afnm \.sact-more\s*\{[^}]*width:\s*auto/, "⋯ 按鈕不得被泛用規則撐寬");
  const desktop = s.replace(/@media[^{]*\{(?:[^{}]*\{[^}]*\})*[^{}]*\}/g, ""); // 拿掉一層巢狀的 media 區塊後檢查桌機規則
  assert.ok(!/\.afrank td:nth-child\(2\)\s*\{[^}]*max-width/.test(desktop), "桌機不得限寬（PR #561 驗收 P2：1280 長名稱不截斷）");
  assert.ok(!/\.afnm b\s*\{[^}]*max-width/.test(desktop), "桌機名稱不得限寬");
});

test("#31：tpex 主題指數、搬移預覽、ETF 穿透、股利歷史、再平衡目標五張表都有 .cotbl-wrap", () => {
  assert.ok(rd("tpex.js").includes('cotbl-wrap"><table class="tbl otc-t"><thead><tr><th>指數</th>'), "tpex.js 主題指數表");
  assert.ok(rd("ledger-ui.js").includes('cotbl-wrap"><table><thead><tr><th>代號</th>'), "ledger-ui.js 搬移預覽表");
  assert.ok(rd("ledger-ui.js").includes('cotbl-wrap"><table class="altable"><thead><tr><th>股票</th>'), "ledger-ui.js ETF 穿透表");
  assert.ok(rd("finrep.js").includes('cotbl-wrap"><table class="tbl frdiv-tbl">'), "finrep.js 股利歷史表");
  assert.ok(rd("pf-rebal.js").includes('cotbl-wrap"><table class="altable rbtable">'), "pf-rebal.js 再平衡目標表");
});
