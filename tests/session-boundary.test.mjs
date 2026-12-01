// 交易時段邊界（#393 建議第 3 步）：把時間固定在各個邊界點，確認期貨日盤／夜盤、近月換月、大盤統計的資料狀態判斷。
// 股市 session() 的 08:30／09:00／13:35 邊界與休市日已在 unit.test.mjs「休市日判斷」涵蓋，這裡不重複。
// 固定假資料，不連外部；休市日表用 holLoad 直接放進去（每個測試檔是獨立行程，不影響其他測試）。
import test from "node:test";
import assert from "node:assert/strict";
import { sessionOf, nearMonth } from "../api/_lib/futures.js";
import { session } from "../api/_lib/quote.js";
import { mktDataStatus } from "../api/_lib/mktstats.js";
import { holLoad, holReady, holState } from "../api/_lib/calendar.js";
import { readFileSync } from "node:fs";

const at = (d, hm) => +new Date(`${d}T${hm}:00+08:00`);
// 2026-12：週一 11/30、週二 12/1 … 週五 12/4、週六 12/5、週日 12/6、週一 12/7

// 這一項要排在 holLoad 之前（模組狀態：休市日表一開始是空的，模擬 serverless 冷啟動）
test("冷啟動：休市日表還沒載入時，holReady 會等它回來，國定假日不會被當成開盤；上游很慢時最多等 ms 就放行（ChatGPT 審查 #406 P1）", async () => {
  const orig = globalThis.fetch, now = at("2026-12-03", "10:00");
  try {
    assert.equal(holState("2026-12-03"), "unknown", "情境：表還沒載入");
    assert.equal(sessionOf(now), "day", "情境有效：不等表就會誤判成日盤");
    let calls = 0; globalThis.fetch = async () => { calls++; await new Promise(r => setTimeout(r, 300)); return { ok: true, json: async () => [{ Date: "20261203", Name: "測試休市", Description: "" }] }; };
    await holReady(2000, now);
    assert.equal(calls, 1); assert.equal(holState("2026-12-03"), "closed");
    assert.equal(sessionOf(now), "closed"); assert.equal(session(new Date(now)), "closed");
  } finally { globalThis.fetch = orig; }
  // handler 都要在判斷盤別前 await holReady（不能只呼叫 holWarm 不等）
  for (const [f, call] of [["futures.js", "sessionOf()"], ["mktstats.js", 'session() === "open"']]) {
    const src = readFileSync(new URL(`../api/_lib/${f}`, import.meta.url), "utf8"), h = src.slice(src.indexOf("export default async function handler"));
    assert.ok(h.indexOf("await holReady(") >= 0 && h.indexOf("await holReady(") < h.indexOf(call), `${f}：先 await holReady 再 ${call}`);
  }
});

test("holReady：上游一直沒回應時，最多等 ms 就放行（不讓 API 卡住）", async () => {
  const { holReady: hr } = await import("../api/_lib/calendar.js?slow"); // 另一個模組實例：狀態是空的
  const orig = globalThis.fetch; globalThis.fetch = () => new Promise(() => {});
  try { const t0 = Date.now(); await hr(200, at("2026-12-03", "10:00")); const dt = Date.now() - t0; assert.ok(dt >= 180 && dt < 1500, `等了 ${dt}ms`); }
  finally { globalThis.fetch = orig; }
});

test("期貨 sessionOf：日盤 08:45–13:45、夜盤 15:00–隔天 05:00 的每個邊界（休市日表未載入時只看星期與時間）", () => {
  const W = { "08:44": "closed", "08:45": "day", "13:44": "day", "13:45": "closed", "14:59": "closed", "15:00": "night", "23:59": "night", "00:00": "night", "04:59": "night", "05:00": "closed" };
  for (const [hm, want] of Object.entries(W)) assert.equal(sessionOf(at("2026-12-02", hm)), want, `週三 ${hm}`);
  // 週一凌晨沒有夜盤（週日沒開盤）；週六凌晨是週五開始的夜盤，05:00 結束；週六白天、週日整天休市
  assert.equal(sessionOf(at("2026-11-30", "02:00")), "closed", "週一凌晨");
  assert.equal(sessionOf(at("2026-12-05", "04:59")), "night", "週六 04:59 還是週五的夜盤");
  assert.equal(sessionOf(at("2026-12-05", "05:00")), "closed");
  assert.equal(sessionOf(at("2026-12-05", "15:00")), "closed", "週六下午沒有夜盤");
  assert.equal(sessionOf(at("2026-12-06", "10:00")), "closed");
  assert.equal(sessionOf(at("2026-12-04", "15:00")), "night", "週五夜盤");
});

test("期貨 nearMonth：結算日（第三個週三）13:30 換到下個月；12 月結算後換到隔年 1 月", () => {
  // 2026-12 第三個週三是 12/16
  assert.deepEqual([nearMonth(at("2026-12-16", "13:29")).ym, nearMonth(at("2026-12-16", "13:30")).ym], ["2026-12", "2027-01"]);
  assert.equal(nearMonth(at("2026-12-16", "13:30")).code, "TXFA7");
  assert.equal(nearMonth(at("2026-12-15", "23:00")).ym, "2026-12", "結算前一天");
  assert.equal(nearMonth(at("2026-12-17", "08:45")).settle, "2027-01-20");
  assert.equal(nearMonth(at("2026-11-18", "13:30"), "EXF").code, "EXFL6", "電子期也一樣換月");
});

test("大盤統計資料狀態：委買委賣盤中是今天＝live、前一天＝delayed；盤後公布的資料不是今天＝pending", () => {
  const today = "2026-12-01";
  assert.equal(mktDataStatus("2026-12-01", { today, open: true, isOrd: true }), "live");
  assert.equal(mktDataStatus("2026-11-30", { today, open: true, isOrd: true }), "delayed");
  assert.equal(mktDataStatus("2026-12-01", { today, open: false, isOrd: true }), "confirmed");
  assert.equal(mktDataStatus("2026-11-30", { today, open: false, isOrd: true }), "pending");
  assert.equal(mktDataStatus("2026-11-30", { today, open: true }), "pending", "盤中的期貨未平倉是前一天＝正常的 pending");
  assert.equal(mktDataStatus("2026-12-01", { today, open: false }), "confirmed");
});

test("載入休市日表後：平日國定假日股市、期貨日盤與夜盤都休市；假日前一天的夜盤照常，假日當天凌晨仍是前一天的夜盤（#393 FIN-06）", () => {
  // 假設 12/3（週四）是休市日（測試用假資料）
  assert.equal(holLoad([{ date: "2026-12-03", name: "測試休市", note: "" }], at("2026-12-01", "10:00")), true);
  assert.equal(session(new Date(at("2026-12-03", "10:00"))), "closed");
  assert.equal(sessionOf(at("2026-12-03", "10:00")), "closed", "假日沒有日盤");
  assert.equal(sessionOf(at("2026-12-03", "15:00")), "closed", "假日沒有夜盤");
  assert.equal(sessionOf(at("2026-12-04", "02:00")), "closed", "假日後一天凌晨（屬於假日的夜盤）休市");
  assert.equal(sessionOf(at("2026-12-04", "08:45")), "day", "假日後一天日盤照常");
  assert.equal(sessionOf(at("2026-12-02", "15:00")), "night", "假日前一天的夜盤照常");
  assert.equal(sessionOf(at("2026-12-03", "02:00")), "night", "假日當天凌晨是前一天（交易日）開始的夜盤");
  assert.equal(session(new Date(at("2026-12-02", "10:00"))), "open");
});
