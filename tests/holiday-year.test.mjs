// #405：證交所休市日表 12 月就換成明年的清單（2026-12 實測只回 2027 年的日期），
// 以前伺服器 holOk／holLoad 和前端 twHolSet 都要求「有今年的日期」，整個 12 月判斷休市只看週末。
// 12 月時「只有明年的表」也算拿到，但要補今年 12/25 行憲紀念日與補假（ChatGPT 審查 #413 P1：2026-12-25 證交所休市）；1 月起照舊要求今年的表。固定假資料，不連外部。
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { holOk, holLoad, holState, decHol } from "../api/_lib/calendar.js";
import { session } from "../api/_lib/quote.js";

const at = (d, hm) => new Date(`${d}T${hm}:00+08:00`);
const H27 = [{ date: "2027-01-01", name: "開國紀念日", note: "" }, { date: "2027-01-04", name: "國曆新年開始交易日", note: "" }, { date: "2027-02-05", name: "春節", note: "" }];
const H26 = [{ date: "2026-01-01", name: "開國紀念日", note: "" }, { date: "2026-10-09", name: "國慶補假", note: "" }];

test("holOk：今年的表可用；12 月時只有明年的表也可用；其他月份只有別年的表不可用；不給月份維持舊行為", () => {
  assert.equal(holOk(H26, "2026"), true);
  assert.equal(holOk(H27, "2026", 12), true, "2026-12 實測：證交所回 2027 的表");
  assert.equal(holOk(H27, "2026", 11), false);
  assert.equal(holOk(H27, "2026"), false, "不給月份：只看今年");
  assert.equal(holOk([], "2026", 12), false); assert.equal(holOk([{ date: "bad" }], "2026", 12), false);
  assert.equal(holOk([{ date: "2028-01-01" }], "2026", 12), false, "後年的表不算");
});

test("伺服器：12 月載入明年的表後，12 月平日是交易日（session 正常判斷盤中），不是「不知道」", () => {
  assert.equal(holLoad(H27, +at("2026-12-02", "10:00")), true);
  assert.equal(holState("2026-12-02"), "trade"); assert.equal(holState("2026-12-25"), "closed", "12/25 行憲紀念日休市（2026-12-25 是週五）");
  assert.equal(session(at("2026-12-25", "10:00")), "closed", "行憲紀念日盤中也是休市");
  assert.equal(holState("2026-12-24"), "trade"); assert.equal(holState("2026-12-31"), "trade");
  assert.equal(session(at("2026-12-02", "10:00")), "open"); assert.equal(session(at("2026-12-05", "10:00")), "closed", "週六");
  assert.equal(holState("2027-01-01"), "unknown", "跨到明年的日期要等明年重新載入");
  // 1 月：只有去年的表不算拿到
  assert.equal(holLoad(H26, +at("2027-01-04", "10:00")), false);
  assert.equal(holLoad(H27, +at("2027-01-04", "10:00")), true); assert.equal(holState("2027-01-01"), "closed"); assert.equal(holState("2027-01-04"), "trade", "開始交易日有開盤");
});

test("decHol：12/25 行憲紀念日，逢週六 12/24 補假、逢週日 12/26 補假", () => {
  assert.deepEqual(decHol("2026"), ["2026-12-25"], "2026-12-25 週五");
  assert.deepEqual(decHol("2027"), ["2027-12-25", "2027-12-24"], "2027-12-25 週六 → 12/24 週五補假");
  assert.deepEqual(decHol("2033"), ["2033-12-25", "2033-12-26"], "2033-12-25 週日 → 12/26 週一補假");
  // 表裡有今年的資料時不額外補（照證交所的表）
  assert.equal(holLoad([{ date: "2026-01-01", name: "開國紀念日" }], +at("2026-12-02", "10:00")), true); assert.equal(holState("2026-12-25"), "trade", "今年的表沒列就照表");
});

test("前端 core.js twHolSet：和伺服器同一條規則（12 月接受明年的表，11 月不接受）", () => {
  const stub = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : stub), apply: () => stub, construct: () => stub });
  const c = { console, Math, Date, JSON, Map, Set, Array, Object, Number, String, isFinite, parseFloat, parseInt, setTimeout, clearTimeout, Promise, document: stub, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), navigator: { userAgent: "" }, location: { protocol: "file:" } };
  c.window = c; vm.createContext(c); vm.runInContext(readFileSync(new URL("../learner/core.js", import.meta.url), "utf8") + ";this.F={mktSession,twDayState,twHolSet,TWHOL};", c);
  const { mktSession, twDayState, twHolSet, TWHOL } = c.F, reset = () => Object.assign(TWHOL, { set: null, year: "", at: 0, mark: null });
  reset(); assert.equal(twHolSet(H27, at("2026-11-30", "10:00")), false, "11 月：只有明年的表不算");
  reset(); assert.equal(twHolSet(H27, at("2026-12-02", "10:00")), true);
  assert.equal(twDayState(at("2026-12-02", "10:00")), "trade"); assert.equal(mktSession(at("2026-12-02", "10:00")), "open");
  assert.equal(twDayState(at("2026-12-25", "10:00")), "closed", "前端也把 12/25 當休市"); assert.equal(mktSession(at("2026-12-25", "10:00")), "closed");
  // 前後端對同一個時間的判斷一致
  for (const hm of ["08:29", "08:30", "09:00", "13:35", "13:36"]) assert.equal(mktSession(at("2026-12-02", hm)), session(at("2026-12-02", hm)), hm);
});

test("quote.js、_live.js：判斷盤別前要 await holReady（冷啟動不能只呼叫 holWarm 不等，#406 同一個問題）", () => {
  for (const f of ["quote.js", "_live.js"]) { const s = readFileSync(new URL(`../api/_lib/${f}`, import.meta.url), "utf8"); assert.match(s, /await holReady\(\)/, f); assert.ok(!/\bholWarm\(\)/.test(s), `${f} 不再只呼叫 holWarm()`); }
});
