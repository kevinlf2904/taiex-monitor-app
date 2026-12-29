// 每日歷史存檔（scripts/history.mjs）：全部用假資料，不連網路、不呼叫 gh。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { parsePx, parseVal, parseInstTpex, section, merge, mergeFut, missing, doDay, daily, backfill, range, ghStore, futMonths, NEED } from "../scripts/history.mjs";

const codes = Array.from({ length: 250 }, (_, i) => String(1101 + i)), D = "2026-12-28", rocT = d => `${+d.slice(0, 4) - 1911}/${d.slice(5, 7)}/${d.slice(8)}`;
// 假來源：依網址回對應格式；opt.day 是「來源自己寫的日期」，opt.off(url) 為真時回空的
const fake = (opt = {}) => { const calls = []; const f = async u => { calls.push(u);
  const m = u.match(/date=(\d{4})\/?(\d\d)\/?(\d\d)/) || (() => { const r = u.match(/d=(\d+)\/(\d\d)\/(\d\d)/); return [0, +r[1] + 1911, r[2], r[3]]; })(), req = `${m[1]}-${m[2]}-${m[3]}`, d = opt.day?.(u, req) ?? req;
  if (opt.fail?.(u, req)) throw new Error("HTTP 503"); if (opt.off?.(u, req)) return { stat: "很抱歉，沒有符合條件的資料!" };
  const tw = u.includes("twse.com.tw"), wrap = (fields, row) => { const t = { fields, data: codes.map(row) }; return tw ? { stat: "OK", date: d.replace(/-/g, ""), tables: [{ title: "指數", fields: ["指數", "收盤指數"], data: [] }, t] } : { tables: [{ date: rocT(d), ...t }] }; };
  if (/MI_INDEX|\/otc\?|dailyQuotes/.test(u)) return wrap(["證券代號", "證券名稱", "成交股數", "成交金額", "開盤價", "最高價", "最低價", "收盤價"], c => [c, "股" + c, "1,234,000", "99,000", "10.00", "11.00", "9.50", "10.50"]);
  if (/T86|dailyTrade|3itrade/.test(u)) return wrap(["證券代號", "證券名稱", "外陸資買賣超股數(不含外資自營商)", "投信買賣超股數", "自營商買賣超股數"], c => [c, "x", "5,000", "-2,000", "0"]);
  if (/MI_MARGN|margin/.test(u)) return wrap(["代號", "名稱", "前日餘額", "今日餘額", "前日餘額", "今日餘額"], c => [c, "x", "100", "120", "10", "7"]);
  if (/MI_QFIIS/.test(u)) return wrap(["證券代號", "證券名稱", "全體外資及陸資持股比率"], c => [c, "x", "12.34"]);
  return wrap(["證券代號", "證券名稱", "殖利率(%)", "本益比", "股價淨值比"], c => [c, "x", "3.5", "15.2", "1.8"]); }; f.calls = calls; return f; };
const mem = () => { const m = new Map(); return { m, puts: [], get: async (y, n) => m.get(`${y}/${n}`) || null, async put(y, n, o) { this.puts.push(n); m.set(`${y}/${n}`, JSON.parse(JSON.stringify(o))); } }; };
const q = { gap: 0, log() {} };

test("歷史存檔：行情解析開高低收；沒成交不收；欄位改名整段不收", () => {
  const F = ["證券代號", "證券名稱", "成交股數", "成交金額", "開盤價", "最高價", "最低價", "收盤價"], row = ["2330", "台積電", "1,000", "2,120,000", "2,100", "2,130", "2,095", "2,120"];
  assert.deepEqual(parsePx({ fields: F, data: [row, ["9999", "無", "0", "0", "--", "--", "--", "--"]] }).get("2330"), ["台積電", 2100, 2130, 2095, 2120, 1000, 2120000]);
  assert.equal(parsePx({ fields: F, data: [["9999", "無", "0", "0", "--", "--", "--", "--"]] }).size, 0);
  assert.equal(parsePx({ fields: F.map(x => (x === "最高價" ? "高點" : x)), data: [row] }).size, 0);
  assert.deepEqual(parseVal({ fields: ["證券代號", "殖利率(%)", "本益比", "股價淨值比"], data: [["2330", "1.5", "-", "8"]] }).get("2330"), [null, 8, 1.5]);
});
test("歷史存檔：來源日期不符、沒有日期、檔數太少都不收", async () => {
  assert.match((await section("px.tpex", D, fake({ day: () => "2026-12-24" }))).why, /來源日期是 2026-12-24/);
  assert.match((await section("px.twse", D, fake({ off: () => true }))).why, /沒有日期/);
  assert.match((await section("inst.twse", D, async () => ({ date: "20261228", fields: ["證券代號", "投信買賣超股數"], data: [["2330", "1"]] }))).why, /只有 1 檔/);
  const r = await section("px.twse", D, fake({ fail: () => true }), 0); assert.equal(r.err, true); assert.equal(r.rows, undefined);
});
test("歷史存檔：櫃買法人欄名重複時依位置取，逐列驗算；對不上整段不收", () => {
  const g = ["買進股數", "賣出股數", "買賣超股數"], F = ["代號", "名稱", ...Array(7).fill(g).flat(), "三大法人買賣超股數合計"], s = (...n) => n.map(x => x.toLocaleString("en-US"));
  const row = ["6488", "環球晶", ...s(9000, 4000, 5000, 1000, 0, 1000, 10000, 4000, 6000, 0, 2000, -2000, 3000, 0, 3000, 0, 1000, -1000, 3000, 1000, 2000, 6000)];
  assert.deepEqual(parseInstTpex({ tables: [{ fields: F, data: [row] }] }).get("6488"), [5, -2, 2]);
  const bad = [...row]; bad[13] = "-3,000"; assert.equal(parseInstTpex({ tables: [{ fields: F, data: [row, bad] }] }).size, 0);
  assert.equal(parseInstTpex({ tables: [{ fields: F.slice(0, 20), data: [row] }] }).size, 0);
});
test("歷史存檔：逾時或 5xx 會再試一次", async () => {
  let n = 0; const f = fake(), r = await section("margin.tpex", D, async u => { if (!n++) throw new Error("HTTP 525"); return f(u); }, 0); assert.equal(Object.keys(r.rows).length, 250); assert.equal(n, 2);
});
test("歷史存檔：晚公布的下次補上，先拿到的時間不變；齊全後不再抓", async () => {
  const store = mem(), t1 = Date.parse("2026-12-28T09:40:00Z"), t2 = Date.parse("2026-12-28T13:30:00Z");
  const a = await doDay(D, { store, ...q, now: () => t1, fetchJson: fake({ off: u => /MARGN|margin/.test(u) }) }); assert.equal(a.state, "不齊"); assert.deepEqual(a.miss, ["margin.twse", "margin.tpex"]);
  const f2 = fake(), b = await doDay(D, { store, ...q, now: () => t2, fetchJson: f2 }); assert.equal(b.state, "完成"); assert.ok(f2.calls.every(u => /MARGN|margin/.test(u)), "只抓缺的段落");
  const x = store.m.get(`2026/day-${D}.json.gz`); assert.equal(x.sec["px.twse"].at, new Date(t1).toISOString()); assert.equal(x.sec["margin.twse"].at, new Date(t2).toISOString());
  assert.deepEqual(x.sec["inst.twse"].rows["1101"], [5, -2, 0]); assert.deepEqual(x.sec["margin.tpex"].rows["1101"], [120, 20, 7, -3]); assert.equal(x.sec["fr.twse"].rows["1101"], 12.34);
  const f3 = fake(); assert.equal((await doDay(D, { store, ...q, fetchJson: f3 })).state, "已齊全"); assert.equal(f3.calls.length, 0);
});
test("歷史存檔：休市日不寫檔、也不抓其他段落", async () => {
  const store = mem(), f = fake({ off: u => u.includes("twse"), day: () => "2026-12-24" }), r = await doDay("2026-12-25", { store, ...q, fetchJson: f });
  assert.equal(r.state, "休市"); assert.equal(store.puts.length, 0); assert.ok(f.calls.every(u => /MI_INDEX|otc|dailyQuotes/.test(u)));
});
test("歷史存檔：每日模式回頭補 7 天；當天沒公布不算錯，超過 3 天還不齊才算", async () => {
  const now = () => Date.parse("2026-12-28T10:00:00Z"), store = mem(), late = await daily({ store, now, ...q, fetchJson: fake({ off: (u, d) => d === D && /MARGN|margin/.test(u) }) });
  assert.deepEqual(late.R.map(r => r.d), ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", D]); assert.equal(late.bad.length, 0);
  const bad = await daily({ store: mem(), now, ...q, fetchJson: fake({ off: u => /QFIIS/.test(u) }) }); assert.ok(bad.bad.length >= 3); assert.deepEqual(bad.bad[0].miss, ["fr.twse"]);
});
test("歷史存檔：補歷史由新到舊、標 bf、連續 3 天連線錯誤就停、時間到回報接續日", async () => {
  const store = mem(), r = await backfill({ store, from: "2024-01-02", to: "2024-01-08", ...q, fetchJson: fake() });
  assert.deepEqual(r.R.map(x => x.d), ["2024-01-08", "2024-01-05", "2024-01-04", "2024-01-03", "2024-01-02"]); assert.equal(store.m.get("2024/day-2024-01-02.json.gz").sec["px.twse"].bf, true); assert.equal(r.next, null);
  const s = await backfill({ store: mem(), from: "2024-01-02", to: "2024-01-31", ...q, fetchJson: fake({ fail: () => true }) }); assert.equal(s.R.length, 3); assert.equal(s.blocked, true);
  let t = 0; const u = await backfill({ store: mem(), from: "2024-01-02", to: "2024-01-31", minutes: 1, now: () => (t += 1e4), ...q, fetchJson: fake() }); assert.ok(u.next && u.next < "2024-01-31"); assert.equal(u.blocked, false);
  assert.deepEqual(range("2024-01-02", "2026-12-28", D), ["2024-01-02", "2026-12-20"]); assert.throws(() => range("2024-13-01", D, D)); assert.throws(() => range("2026-12-27", D, D));
});
test("歷史存檔：合併不蓋掉舊段落；台指期同一盤留根數多的", () => {
  const a = merge(null, D, { rev: { 2330: [1] }, news: [] }).file; assert.deepEqual(Object.keys(a.sec), ["rev"]); assert.deepEqual(merge(a, D, { rev: { 2330: [2] } }).added, []); assert.deepEqual(missing(a), NEED);
  const o = { s: { "2026-12-28-day": { bars: [1, 2, 3] } } }, r = mergeFut(o, "2026-12", { "2026-12-28-day": { bars: [1] }, "2026-12-28-night": { bars: [1] }, "2026-11-30-day": { bars: [1] } });
  assert.equal(r.added, 1); assert.equal(r.file.s["2026-12-28-day"].bars.length, 3); assert.equal(Object.keys(r.file.s).length, 2);
});
test("歷史存檔：Release 讀寫；沒有 Release 才建立，網路錯誤不能當成沒有舊檔", async () => {
  const dir = mkdtempSync(join(tmpdir(), "h-t-")), have = new Set(); let made = false;
  try {
    const gh = async a => { if (a[1] === "view") { if (!made) throw Object.assign(new Error("x"), { stderr: "release not found" }); return { stdout: [...have].join("\n") }; } if (a[1] === "create") { made = true; return { stdout: "" }; }
      if (a[1] === "upload") { have.add(basename(a[3])); copyFileSync(a[3], join(dir, basename(a[3]))); return { stdout: "" }; } copyFileSync(join(dir, a[4]), join(a[6], a[4])); return { stdout: "" }; };
    const s = ghStore(gh); assert.equal(await s.get("2026", "a.json.gz"), null); await s.put("2026", "a.json.gz", { v: 1 }); assert.deepEqual(await s.get("2026", "a.json.gz"), { v: 1 }); assert.deepEqual(JSON.parse(gunzipSync(readFileSync(join(dir, "a.json.gz")))), { v: 1 });
    await assert.rejects(ghStore(async () => { throw new Error("HTTP 502"); }).get("2026", "a"), /502/);
    // 台指期：只收這個月和上個月
    for (const k of ["2026-10-30-day", "2026-11-30-day", "2026-12-28-night"]) writeFileSync(join(dir, k + ".json"), JSON.stringify({ k, bars: [[1]] }));
    const m = mem(); await futMonths(m, D, dir); assert.deepEqual(m.puts, ["fut1m-2026-11.json.gz", "fut1m-2026-12.json.gz"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("歷史存檔：workflow 只在 main 寫、補歷史沒有排程", () => {
  const y = f => readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), "utf8").replace(/\r\n/g, "\n"), a = y("market-after.yml"), b = y("history-backfill.yml");
  const step = a.slice(a.indexOf("- name: history archive")); assert.match(step, /if: github\.ref == 'refs\/heads\/main'/); assert.ok(a.indexOf("commit-data.sh") < a.indexOf("history archive"), "網站資料先寫回"); assert.match(step, /run: node scripts\/history\.mjs\n/);
  assert.doesNotMatch(b, /schedule:|cron:/); assert.match(b, /if: github\.ref == 'refs\/heads\/main'/); assert.doesNotMatch(b.slice(b.indexOf("run: |")), /\$\{\{/, "輸入不能直接插進 shell");
});
