// GitHub Pages 備援站的提示條（learner/backup.js）：vm 沙箱＋最小假 DOM，不連網路、不加相依套件
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const SRC = await readFile(new URL("../learner/backup.js", import.meta.url), "utf8");
// 附錄 B 全文（docs/backup-pages.md）：文案改了要一起改這裡，避免被悄悄改掉
const BAR = "：KLineLab 正式站暫時無法使用。這裡只提供學習內容和每天收盤後整理的資料，不提供即時報價、K 線查詢、AI 助理、雲端同步與推播。";
const ITEMS = built => [
  "這裡的資料是排程在收盤後整理的，可能延遲一天以上，不是即時行情。實際數字請以臺灣證券交易所、證券櫃檯買賣中心等官方公告為準。",
  built ? `各區塊標示的「資料日期」就是那份資料的截止日期。本備援站版本建置於 ${built}（台北時間）。` : "各區塊標示的「資料日期」就是那份資料的截止日期。本備援站版本：本機測試版。",
  "你在正式站的自選股、帳本存在原網站的瀏覽器裡，這裡看不到。在這裡新增的資料也不會自動回到正式站；需要時請用「匯出 JSON 備份」自行搬移。",
  "需要即時報價、K 線查詢、AI 助理、雲端同步或推播時，請等正式站恢復。",
  "本站內容僅供學習參考，不構成投資建議，也不是任何證券的買賣推薦。",
];

// 最小假 DOM：只做 backup.js 用到的部分
class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.hidden = false; this.textContent = ""; const cls = new Set(); this.classList = { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: c => cls.has(c) }; }
  append(...k) { this.children.push(...k); }
  prepend(k) { this.children.unshift(k); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  get text() { return (this.textContent || "") + this.children.map(c => (typeof c === "string" ? c : c.text)).join(""); }
  all(pred, out = []) { for (const c of this.children) if (typeof c !== "string") { if (pred(c)) out.push(c); c.all(pred, out); } return out; }
}
function load({ src = SRC, store = new Map(), brokenStorage = false, readyState = "complete" } = {}) {
  const body = new El("body"), head = new El("head"), ev = {};
  const document = { readyState, body, head, createElement: t => new El(t), querySelectorAll: () => [], getElementById: id => [body, ...body.all(() => true)].find(e => e.id === id) || null };
  const sessionStorage = brokenStorage ? { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("QuotaExceeded"); }, removeItem() { throw new Error("x"); } }
    : { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const ctx = { document, sessionStorage, addEventListener: (t, f) => { ev[t] = f; }, setTimeout() { throw new Error("不得用計時器"); }, setInterval() { throw new Error("不得用計時器"); }, fetch() { throw new Error("不得送出請求"); } };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(src, ctx);
  const box = () => body.children.find(e => e.id === "klBackup");
  const btn = name => box().all(e => e.tagName === "BUTTON" && e.textContent === name)[0];
  return { ctx, body, head, ev, store, box, btn, run: () => vm.runInContext(src, ctx) };
}
const withBuilt = s => SRC.replace("__KL_BACKUP_BUILT__", s);

test("backup.js：執行兩次只插入一個提示條，role=status，沒有計時器與網路請求", () => {
  const t = load();
  t.run();
  assert.equal(t.body.children.filter(e => e.id === "klBackup").length, 1);
  assert.equal(t.box().getAttribute("role"), "status");
  assert.equal(t.head.children.length, 1, "只插一個 style");
  const late = load({ readyState: "loading" });
  assert.equal(late.box(), undefined); late.ev.DOMContentLoaded(); assert.ok(late.box(), "DOM 還沒好就等 DOMContentLoaded");
});

test("backup.js：提示條與「了解更多」面板文字和附錄 B 一致；建置時間沒取代時顯示本機測試版", () => {
  const t = load(), { TEXT, built } = t.ctx.KLBackup;
  assert.equal(built, null);
  assert.equal(TEXT.bar, BAR); assert.equal(TEXT.title, "關於備援站");
  assert.deepEqual([...TEXT.items], ITEMS(null));
  const full = t.box().children[0];
  assert.equal(full.text, "備援站" + BAR + "了解更多收合");
  const b = load({ src: withBuilt("2026-12-20 09:30") });
  assert.equal(b.ctx.KLBackup.built, "2026-12-20 09:30");
  assert.deepEqual([...b.ctx.KLBackup.TEXT.items], ITEMS("2026-12-20 09:30"));
  assert.ok(b.box().all(e => e.tagName === "LI").some(li => li.textContent.includes("建置於 2026-12-20 09:30（台北時間）")));
  assert.equal(load({ src: withBuilt("<img onerror=x>") }).ctx.KLBackup.built, null, "格式不對不顯示");
  assert.equal((SRC.match(/__KL_BACKUP_BUILT__/g) || []).length, 1, "佔位字串只能出現一次（pages.yml 用 sed 取代，取代後檢查不能留下）");
});

test("backup.js：用字規則（不用即時／最新／立即形容資料、沒有恢復日期、沒有買賣建議）", () => {
  const all = [BAR, ...ITEMS("2026-12-20 09:30")].join("\n");
  for (const m of all.matchAll(/即時(.{0,2})/g)) assert.match(m[1], /^(報價|行情)/, `「即時」只能用在說明不提供的功能：${m[0]}`);
  assert.doesNotMatch(all, /最新|立即|恢復日期|預計|\d{1,2}\/\d{1,2}|建議買|建議賣|買進|賣出|報酬|獲利/);
  assert.match(all, /不是即時行情/); assert.match(all, /不構成投資建議/);
});

test("backup.js：「了解更多」展開面板，收合變小標籤且記在 sessionStorage，再點展開", () => {
  const t = load(), panel = t.box().children[1];
  assert.equal(panel.hidden, true);
  t.btn("了解更多").onclick(); assert.equal(panel.hidden, false); assert.equal(t.btn("了解更多").getAttribute("aria-expanded"), "true");
  t.btn("收合").onclick();
  assert.equal(t.box().classList.contains("kb-min"), true); assert.equal(panel.hidden, true); assert.equal(t.box().children[0].hidden, true);
  assert.equal(t.store.get("klbackup:v1:collapsed"), "1");
  const again = load({ store: t.store });
  assert.equal(again.box().classList.contains("kb-min"), true, "同一個分頁重新整理後仍是收合");
  again.btn("備援站").onclick();
  assert.equal(again.box().classList.contains("kb-min"), false); assert.equal(again.store.has("klbackup:v1:collapsed"), false, "不能永久關閉：展開就清掉");
});

test("backup.js：sessionStorage 丟例外時照樣顯示、收合也不會壞", () => {
  const t = load({ brokenStorage: true });
  assert.ok(t.box()); assert.equal(t.box().classList.contains("kb-min"), false);
  assert.doesNotThrow(() => t.btn("收合").onclick());
  assert.equal(t.box().classList.contains("kb-min"), true);
});

test("backup.js：不讀寫備援站旗標 __klIsBackup（只由 datasrc.js 設定），也不自己判斷網域或送請求", () => {
  const t = load();
  assert.equal(t.ctx.__klIsBackup, undefined);
  assert.doesNotMatch(SRC, /__klIsBackup|\bfetch\s*\(|XMLHttpRequest|github\.io/);
});
