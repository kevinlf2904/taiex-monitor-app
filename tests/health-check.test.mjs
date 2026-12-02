// 正式站資料健檢（scripts/health-check.mjs）：固定假資料，不連網站
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { ONLY_EVENT } from "../scripts/sched-alert.mjs";
import { checkHealth, expectDate, lastTradeDay, main, holUsable, closedSet } from "../scripts/health-check.mjs";

const at = s => new Date(s + "+08:00"); // 台北時間
const rowsOk = [{ who: "外資", tx: -110584, mtx: 6151 }, { who: "投信", tx: 106311, mtx: -25 }, { who: "自營商", tx: -3889, mtx: -1471 }];
const good = (d, prev) => ({
  mktstats: { ok: true, orders: { date: d }, margin: { date: prev }, futures: { date: prev, rows: rowsOk } },
  quote: { ok: true, quotes: [{ code: "2330", price: 2315, dataDate: d }] },
  futures: { ok: true, quote: { price: 23000, chg: 120 } },
  market: { ok: true, date: d, failed: [] },
});

test("expectDate／lastTradeDay：週末、國定假日、公布時間前後", () => {
  const closed = new Set(["2026-10-09"]); // 週五國慶補假
  assert.equal(lastTradeDay("2026-10-11", closed), "2026-10-08", "週日往前跳過週六與假日週五");
  assert.equal(expectDate(at("2026-12-01T10:00:00"), new Set(), 16 * 60 + 30), "2026-11-30", "盤中：期貨未平倉應是前一交易日");
  assert.equal(expectDate(at("2026-12-01T16:40:00"), new Set(), 16 * 60 + 30), "2026-12-01", "公布後應是今天");
  assert.equal(expectDate(at("2026-11-30T10:00:00"), new Set(), 16 * 60 + 30), "2026-11-27", "週一盤中 → 上週五");
  assert.equal(expectDate(at("2026-10-12T10:00:00"), closed, 16 * 60 + 30), "2026-10-08", "假日後的週一 → 跳過假日");
});

test("checkHealth：資料都正常 → 沒有問題", () => {
  assert.deepEqual(checkHealth({ now: at("2026-12-01T10:07:00"), r: good("2026-12-01", "2026-11-30") }), []);
});

test("checkHealth：期貨未平倉 null（#393 FIN-01 正式站情況）、全 0 佔位、公布後還是舊日期 → 都要報", () => {
  const r = good("2026-12-01", "2026-11-30"); r.mktstats.futures = null; r.mktstats.futuresError = "期交所 OpenAPI：沒有有效資料；CSV：沒有有效資料";
  const p = checkHealth({ now: at("2026-12-01T10:07:00"), r });
  assert.equal(p.length, 1); assert.match(p[0].msg, /null（期交所 OpenAPI/);
  const z = good("2026-12-01", "2026-11-30"); z.mktstats.futures = { date: "2026-11-30", rows: rowsOk.map(x => ({ ...x, tx: 0, mtx: 0 })) };
  assert.match(checkHealth({ now: at("2026-12-01T10:07:00"), r: z })[0].msg, /全是 0/);
  const late = checkHealth({ now: at("2026-12-01T16:40:00"), r: good("2026-12-01", "2026-11-30") }).map(x => x.k);
  assert.deepEqual(late, ["mktstats.futures"], "16:30 後期貨應是今天；融資融券 22:00 前還是前一天不報");
});

test("checkHealth：盤中報價／委買委賣不是今天、台指期沒價格卻漲跌 0（#393 FIN-03）→ 報", () => {
  const r = good("2026-12-01", "2026-11-30"); r.quote.quotes[0].dataDate = "2026-11-30"; r.mktstats.orders.date = "2026-11-28"; r.futures.quote = { price: null, chg: 0 };
  const p = checkHealth({ now: at("2026-12-01T10:07:00"), r });
  assert.deepEqual(p.map(x => x.k).sort(), ["futures", "mktstats.orders", "quote"]);
  assert.match(p.find(x => x.k === "futures").msg, /漲跌卻是 0/);
  // 收盤後報價日期不檢查（已收盤）
  const c = good("2026-11-30", "2026-11-30"); assert.deepEqual(checkHealth({ now: at("2026-12-01T08:00:00"), r: c }), []);
});

test("checkHealth：沒拿到休市日表 → 跳過日期落後檢查（避免國定假日誤報），但 null／連不上照報", () => {
  const r = good("2026-11-20", "2026-11-20");
  assert.ok(checkHealth({ now: at("2026-12-01T16:40:00"), r }).length > 0);
  assert.deepEqual(checkHealth({ now: at("2026-12-01T16:40:00"), holKnown: false, r }), []);
  r.market = { fetchError: "HTTP 504" }; r.quote = { ok: false, error: "暫時拿不到即時報價" };
  assert.deepEqual(checkHealth({ now: at("2026-12-01T16:40:00"), holKnown: false, r }).map(x => x.k).sort(), ["market", "quote"]);
});

test("checkHealth：大盤附帶資料暫缺（failed）要報", () => {
  const r = good("2026-12-01", "2026-11-30"); r.market.failed = ["inst"];
  assert.match(checkHealth({ now: at("2026-12-01T10:07:00"), r })[0].msg, /暫缺：inst/);
});

test("main：用假 fetcher 串起來，休市日表交給判斷", async () => {
  const d = good("2026-12-01", "2026-11-30"), seen = [], logs = [];
  const fetcher = async p => { seen.push(p); return p.startsWith("/api/calendar") ? { ok: true, holOk: true, hol: [{ date: "2026-12-25", name: "x" }] } : d[p.slice(5).split("?")[0]]; };
  assert.deepEqual(await main({ now: at("2026-12-01T10:07:00"), fetcher, log: s => logs.push(s) }), []);
  assert.equal(seen.length, 5); assert.match(logs.join("\n"), /全部正常/);
});

test("probe-live.yml：排程只跑健檢 job（不用密鑰、只讀、固定 SHA），手動才跑原本的 probe；sched-alert 有列 probe-live 且只算排程（ChatGPT 審查 #404 P1-3）", () => {
  const y = readFileSync(new URL("../.github/workflows/probe-live.yml", import.meta.url), "utf8");
  assert.match(y, /^name: probe-live$/m); assert.match(y, /schedule:/); assert.match(y, /workflow_dispatch:/); assert.match(y, /\npermissions:\n  contents: read\n/);
  const health = y.slice(y.indexOf("\n  health:"), y.indexOf("\n  probe:")), probe = y.slice(y.indexOf("\n  probe:"));
  assert.match(health, /if: github\.event_name == 'schedule'/); assert.match(probe, /if: github\.event_name == 'workflow_dispatch'/);
  assert.match(health, /node scripts\/health-check\.mjs/); assert.ok(!/secrets\./.test(health), "健檢 job 不需要任何密鑰");
  for (const m of y.matchAll(/uses:\s*(\S+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/);
  assert.ok(!existsSync(new URL("../.github/workflows/health-check.yml", import.meta.url)), "不另開 workflow（AGENTS.md：真實資料檢查只用 probe-live.yml）");
  const s = readFileSync(new URL("../.github/workflows/sched-alert.yml", import.meta.url), "utf8");
  assert.ok(s.match(/workflows: \[(.*)\]/)[1].split(/,\s*/).includes("probe-live"));
  assert.equal(ONLY_EVENT["probe-live"], "schedule");
});

test("holUsable：今年的表可用；12 月時證交所換成明年的表也可用；其他月份只有別年的表不可用", () => {
  const h26 = [{ date: "2026-10-09" }], h27 = [{ date: "2027-01-01" }];
  assert.equal(holUsable(h26, at("2026-06-01T10:00:00")), true);
  assert.equal(holUsable(h27, at("2026-12-02T01:00:00")), true, "2026-12 實測：證交所回 2027 的表");
  assert.equal(holUsable(h27, at("2026-11-30T10:00:00")), false);
  assert.equal(holUsable([], at("2026-12-02T01:00:00")), false);
});

test("main：休市日表連不上、回 ok:false、或沒有今年的資料 → 報 calendar 問題，健檢不能顯示全部正常（ChatGPT 審查 #404 P1-2）", async () => {
  const d = good("2026-11-30", "2026-11-27");
  for (const cal of [{ fetchError: "HTTP 504" }, { ok: false, error: "x" }, { ok: true, holOk: false, hol: [{ date: "2025-01-01" }] }]) {
    const fetcher = async p => (p.startsWith("/api/calendar") ? cal : d[p.slice(5).split("?")[0]]);
    const P = await main({ now: at("2026-11-30T10:07:00"), fetcher, log: () => {} });
    assert.deepEqual(P.map(x => x.k), ["calendar"], JSON.stringify(cal));
  }
});

test("closedSet：12 月只拿到明年的表時補今年 12/25 行憲紀念日（ChatGPT 審查 #413 P1），有今年的表就照表", () => {
  const h27 = [{ date: "2027-01-01", name: "開國紀念日" }, { date: "2027-01-04", name: "國曆新年開始交易日" }];
  const c = closedSet(h27, at("2026-12-02T10:00:00")); assert.ok(c.has("2026-12-25")); assert.ok(c.has("2027-01-01")); assert.ok(!c.has("2027-01-04"), "開始交易日有開盤");
  assert.equal(expectDate(at("2026-12-25T10:00:00"), c, 14 * 60 + 45), "2026-12-24", "12/25 休市，資料日期應是 12/24");
  assert.ok(!closedSet([{ date: "2026-01-01", name: "開國紀念日" }], at("2026-12-02T10:00:00")).has("2026-12-25"), "今年的表沒列就照表");
});
