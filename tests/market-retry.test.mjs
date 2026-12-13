// 盤中行情 MIS 重試、備援與最後有效資料（_retry.js、quote.js misFetch、_live.js misAll／marketRows）
// 全部用假資料與假 fetch，不連證交所、富果、Yahoo
import test from "node:test";
import assert from "node:assert/strict";
import { withRetry, errKind, retryable, backoff, retryErr, singleFlight } from "../api/_lib/_retry.js";
import { misFetch, misReset, MIS, parseMis } from "../api/_lib/quote.js";
import { misAll, marketRows, KEEP_COMPLETE_MS, olderIntraday, memoTtl } from "../api/_lib/_live.js";
import { aggregate } from "../api/_lib/intraday.js";
import { usEasternParts } from "../api/_lib/_yahoo.js";

const noSleep = async () => {};
const httpErr = s => Object.assign(new Error(`HTTP ${s}`), { status: s });
const TODAY = "2026-10-28", YDAY = "2026-10-27";
const at = hm => new Date(`${TODAY}T${hm}:00+08:00`); // 台北時間
// 1000 檔上市＋800 檔上櫃：達到 complete 門檻（各自 95%）
const BASE = [
  ...Array.from({ length: 1000 }, (_, i) => ({ code: String(1100 + i), name: `市${i}`, market: "上市", price: 100, vol: 10, date: YDAY })),
  ...Array.from({ length: 800 }, (_, i) => ({ code: String(3100 + i), name: `櫃${i}`, market: "上櫃", price: 50, vol: 10, date: YDAY })),
];
// 假 MIS：依查詢的頻道回傳；skip(code) 為 true 的不回（模擬缺漏）
const misRow = (chn, { date = TODAY, time = "10:29:55", price = 101 } = {}) => {
  const [ex, rest] = chn.split("_"), c = rest.replace(".tw", "");
  return { c, n: `名${c}`, ex, z: String(price), y: "100", o: "100", h: "102", l: "99", v: "1234", d: date.replace(/-/g, ""), t: time };
};
const fakeMis = (o = {}) => async chs => chs.filter(x => !o.skip?.(x)).map(x => misRow(x, o));
const closeMap = date => { const m = new Map(BASE.map(r => [r.code, { name: r.name, market: r.market, p: r.price, pct: 0.5, v: 10 }])); m.date = date; m.isSourceDateMatched = true; m.dateVerified = true; return m; };
const opts = (o = {}) => ({ today: TODAY, fetcher: async () => BASE, rwdFetcher: async () => closeMap(YDAY), isHoliday: () => false, misOpts: { sleep: noSleep }, ...o });

// ---------- 錯誤分類與退避 ----------
test("錯誤分類：403 不重試，429／5xx／逾時／JSON 壞掉／空資料可以重試", () => {
  assert.equal(errKind(httpErr(403)), "fatal"); assert.equal(retryable(httpErr(403)), false);
  assert.equal(errKind(httpErr(401)), "fatal");
  assert.equal(errKind(httpErr(429)), "rate"); assert.equal(retryable(httpErr(429)), true);
  assert.equal(errKind(httpErr(500)), "server"); assert.equal(errKind(httpErr(503)), "server");
  assert.equal(errKind(Object.assign(new Error("timeout"), { name: "TimeoutError" })), "timeout");
  assert.equal(errKind(new SyntaxError("Unexpected token")), "bad_json");
  assert.equal(errKind(new Error("HTTP 502")), "server", "沒有 status 屬性時看訊息");
  assert.equal(retryable(retryErr("empty")), true); assert.equal(retryable(retryErr("circuit")), false);
});

test("退避：指數成長、有 jitter、不超過上限", () => {
  const lo = n => backoff(n, { baseMs: 250, maxMs: 2000, rand: () => 0 }), hi = n => backoff(n, { baseMs: 250, maxMs: 2000, rand: () => 1 });
  assert.deepEqual([0, 1, 2, 3, 4].map(hi), [250, 500, 1000, 2000, 2000]);
  assert.deepEqual([0, 1, 2].map(lo), [125, 250, 500], "jitter 下限是一半");
  for (let i = 0; i < 50; i++) { const v = backoff(2); assert.ok(v >= 500 && v <= 1000); }
});

test("withRetry：403 只打一次；429、500、逾時有限次重試；成功就停", async () => {
  const run = async errs => { let n = 0; const waits = []; try { const r = await withRetry(async () => { const e = errs[n++]; if (e) throw e; return "ok"; }, { attempts: 3, sleep: async ms => waits.push(ms) }); return { r, n, waits }; } catch (e) { return { e, n, waits }; } };
  const f = await run([httpErr(403), null]); assert.equal(f.n, 1, "403 不重試"); assert.equal(errKind(f.e), "fatal"); assert.equal(f.waits.length, 0);
  const r429 = await run([httpErr(429), httpErr(429), httpErr(429), null]); assert.equal(r429.n, 3, "429 最多 3 次"); assert.equal(r429.e.attempts, 3);
  const r500 = await run([httpErr(500), null]); assert.equal(r500.r, "ok"); assert.equal(r500.n, 2);
  const rto = await run([Object.assign(new Error("t"), { name: "TimeoutError" }), Object.assign(new Error("t"), { name: "TimeoutError" }), null]); assert.equal(rto.r, "ok"); assert.equal(rto.n, 3);
  assert.ok(r429.waits[1] > r429.waits[0] * 0.9, "等待時間遞增");
});

test("withRetry：整體期限到了就不再等、不再試", async () => {
  let t = 0, n = 0;
  await assert.rejects(withRetry(async () => { n++; t += 1000; throw httpErr(503); }, { attempts: 10, deadline: 2500, now: () => t, sleep: async ms => { t += ms; } }));
  assert.ok(n <= 3, `期限內最多試幾次：${n}`);
});

test("singleFlight：同時呼叫共用同一次，結束後可以再跑", async () => {
  let calls = 0, release; const gate = new Promise(r => { release = r; });
  const f = singleFlight(async () => { calls++; await gate; return calls; });
  const ps = [f(), f(), f()]; release();
  assert.deepEqual(await Promise.all(ps), [1, 1, 1]); assert.equal(calls, 1);
  assert.equal(await f(), 2);
});

// ---------- quote.js misFetch（假 fetch） ----------
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "JSESSIONID=x; Path=/" }, json: async () => (typeof body === "string" ? JSON.parse(body) : body) });

test("misFetch：正常回傳 msgArray；JSON 壞掉或沒有 msgArray 判失敗（不當空的成功）", async () => {
  misReset();
  assert.equal((await misFetch(["tse_2330.tw"], { fetchImpl: async () => res(200, { msgArray: [misRow("tse_2330.tw")] }) })).length, 1);
  misReset();
  await assert.rejects(misFetch(["tse_2330.tw"], { fetchImpl: async () => res(200, "{bad json") }), e => errKind(e) === "bad_json");
  misReset(); let urls = [];
  await assert.rejects(misFetch(["tse_2330.tw"], { fetchImpl: async u => { urls.push(u); return res(200, { rtcode: "5001" }); } }), e => errKind(e) === "bad_json");
  assert.ok(urls.some(u => u.includes("index.jsp")), "格式不對先換 session cookie 再試");
  misReset();
});

test("misFetch：403 換 cookie 再試一次仍被拒 → fatal，斷路器 60 秒內不再打 MIS", async () => {
  misReset(); let calls = 0, t = 1e6;
  const deny = async () => { calls++; return res(403, {}); };
  await assert.rejects(misFetch(["tse_2330.tw"], { fetchImpl: deny, now: () => t }), e => errKind(e) === "fatal");
  const first = calls; assert.ok(first <= 3, `403 不反覆重試：${first} 次`);
  await assert.rejects(misFetch(["tse_2330.tw"], { fetchImpl: deny, now: () => t + 1000 }), e => errKind(e) === "circuit");
  assert.equal(calls, first, "斷路器開著不發請求");
  assert.equal((await misFetch(["tse_2330.tw"], { fetchImpl: async () => res(200, { msgArray: [] }), now: () => t + MIS.denyDownMs + 1 })).length, 0, "60 秒後恢復");
  misReset();
});

test("misFetch：單次逾時不關斷路器（以前一次逾時就讓其他批次全部失敗），連續 3 次才關", async () => {
  misReset(); const to = async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); };
  await assert.rejects(misFetch(["a"], { fetchImpl: to }), e => errKind(e) === "timeout");
  assert.equal((await misFetch(["tse_2330.tw"], { fetchImpl: async () => res(200, { msgArray: [misRow("tse_2330.tw")] }) })).length, 1, "一次逾時後下一批照常查");
  for (let i = 0; i < MIS.netTrip; i++) await assert.rejects(misFetch(["a"], { fetchImpl: to }));
  await assert.rejects(misFetch(["a"], { fetchImpl: async () => res(200, { msgArray: [] }) }), e => errKind(e) === "circuit");
  misReset();
});

test("misFetch：429、500 不換 cookie、直接丟給重試分類", async () => {
  for (const s of [429, 500]) {
    misReset(); const urls = [];
    await assert.rejects(misFetch(["tse_2330.tw"], { fetchImpl: async u => { urls.push(u); return res(s, {}); } }), e => e.status === s);
    assert.equal(urls.length, 1, `${s} 只打一次，交給上層有限次重試`);
  }
  misReset();
});

// ---------- misAll ----------
test("misAll：MIS 正常回傳，全部批次成功，沒有重試", async () => {
  const rows = await misAll(BASE, fakeMis(), { sleep: noSleep });
  assert.equal(rows.length, 1800); assert.equal(rows.stats.okBatches, 18); assert.equal(rows.stats.retries, 0); assert.equal(rows.stats.failedBatches, 0);
  const r = rows.find(x => x.code === "1100");
  assert.equal(r.vol, 1234); assert.equal(r.value, +((1234 * 1000 * 101) / 1e8).toFixed(2), "成交量與成交值換算不變");
});

test("misAll：429、500、逾時有限次重試後成功；次數有上限", async () => {
  for (const e of [httpErr(429), httpErr(500), Object.assign(new Error("t"), { name: "TimeoutError" })]) {
    const seen = new Map();
    const f = async chs => { const k = chs[0], n = (seen.get(k) || 0) + 1; seen.set(k, n); if (n === 1) throw e; return fakeMis()(chs); };
    const rows = await misAll(BASE, f, { sleep: noSleep });
    assert.equal(rows.length, 1800, `${errKind(e)} 重試後補齊`); assert.equal(rows.stats.retries, 18);
  }
  let calls = 0;
  const rows = await misAll(BASE.slice(0, 100), async () => { calls++; throw httpErr(503); }, { sleep: noSleep });
  assert.equal(rows.length, 0); assert.ok(calls <= 3 + 2 * 3, `一直 503 也有上限：${calls} 次`);
});

test("misAll：403 立刻停止，不對其他批次繼續發請求（避免請求風暴）", async () => {
  let calls = 0;
  const rows = await misAll(BASE, async () => { calls++; throw httpErr(403); }, { sleep: noSleep });
  assert.equal(rows.length, 0); assert.equal(rows.stats.aborted, true);
  assert.ok(calls <= 4, `最多同時的 4 批各一次：${calls}`); assert.equal(rows.stats.failedBatches, 18);
});

test("misAll：HTTP 200 空資料、缺一大半判失敗並重試；缺少少數照收", async () => {
  let n = 0;
  const empty = await misAll(BASE.slice(0, 100), async chs => (++n <= 1 ? [] : fakeMis()(chs)), { sleep: noSleep });
  assert.equal(empty.length, 100, "空回應重試後拿到"); assert.ok(empty.stats.errors.includes("empty"));
  let m = 0;
  const half = await misAll(BASE.slice(0, 100), async chs => (++m <= 1 ? fakeMis()(chs.slice(0, 30)) : fakeMis()(chs)), { sleep: noSleep });
  assert.equal(half.length, 100, "只回 30/100 重試"); assert.ok(half.stats.errors.includes("incomplete"));
  let k = 0;
  const most = await misAll(BASE.slice(0, 100), async chs => { k++; return fakeMis()(chs.slice(0, 95)); }, { sleep: noSleep });
  assert.equal(most.length, 95); assert.equal(k, 1, "95/100 不重試");
});

test("misAll：整體時間上限，慢的 MIS 不會拖垮函式", async () => {
  let t = 0;
  const slow = async () => { t += 4000; throw Object.assign(new Error("t"), { name: "TimeoutError" }); };
  const rows = await misAll(BASE, slow, { budgetMs: 15000, now: () => t, sleep: async ms => { t += ms; } });
  assert.equal(rows.length, 0); assert.ok(t <= 15000 + 4000 * 4 + 2000, `模擬耗時 ${t}ms`);
  assert.ok(rows.stats.timedOut || rows.stats.failedBatches === 18);
});

// ---------- marketRows：狀態、最後有效資料、跨日、休市 ----------
test("MIS 正常：盤中即時，來源時間新 → live", async () => {
  const r = await marketRows(opts({ now: at("10:30"), misFetcher: fakeMis(), store: {} }));
  assert.equal(r.live, true); assert.equal(r.dataStatus, "live"); assert.equal(r.date, TODAY); assert.equal(r.time, "10:29:55"); assert.equal(r.completeness, "complete");
  assert.ok(r.misStats && r.misStats.retries === 0);
});

test("MIS 全部失敗、有今天最後有效資料：沿用它、標延遲，不退回昨天收盤", async () => {
  const store = {};
  await marketRows(opts({ now: at("10:30"), misFetcher: fakeMis(), store }));
  const r = await marketRows(opts({ now: at("10:31"), misFetcher: async () => { throw httpErr(503); }, store }));
  assert.equal(r.date, TODAY, "不是昨天"); assert.equal(r.live, false); assert.equal(r.isLastGood, true);
  assert.equal(r.dataStatus, "delayed"); assert.equal(r.time, "10:29:55", "保留原始來源時間");
  assert.match(r.note, /最後一筆有效資料/); assert.ok(r.fallbackReason);
  const old = await marketRows(opts({ now: at("10:45"), misFetcher: async () => { throw httpErr(503); }, store }));
  assert.equal(old.dataStatus, "stale", "來源時間落後超過 6 分鐘：停滯"); assert.equal(old.live, false);
});

test("MIS 403：不重試、改用最後有效資料", async () => {
  const store = {}; let calls = 0;
  await marketRows(opts({ now: at("10:30"), misFetcher: fakeMis(), store }));
  const r = await marketRows(opts({ now: at("10:31"), misFetcher: async () => { calls++; throw httpErr(403); }, store }));
  assert.ok(calls <= 4); assert.equal(r.isLastGood, true); assert.equal(r.date, TODAY);
});

test("部分資料不覆蓋 2 分鐘內的完整資料；超過 2 分鐘才用部分資料（標 partial）", async () => {
  const store = {};
  await marketRows(opts({ now: at("10:30"), misFetcher: fakeMis(), store }));
  const partial = fakeMis({ skip: x => x.startsWith("otc_") && +x.slice(4, 8) >= 3600, time: "10:30:55" }); // 上櫃只剩 500 檔
  const kept = await marketRows(opts({ now: at("10:31"), misFetcher: partial, store }));
  assert.equal(kept.completeness, "complete"); assert.equal(kept.isLastGood, true); assert.equal(kept.dataStatus, "delayed"); assert.match(kept.note, /部分資料/);
  assert.equal(store.lastGood.completeness, "complete", "完整資料沒被蓋掉");
  const later = new Date(at("10:30").getTime() + KEEP_COMPLETE_MS + 60000);
  const p = await marketRows(opts({ now: later, misFetcher: fakeMis({ skip: x => x.startsWith("otc_") && +x.slice(4, 8) >= 3600, time: "10:32:55" }), store }));
  assert.notEqual(p.completeness, "complete"); assert.equal(p.dataStatus, "partial"); assert.equal(p.isLastGood, undefined);
});

test("所有來源都失敗、沒有今天的資料：顯示昨天收盤並標 stale，不冒充今天", async () => {
  const r = await marketRows(opts({ now: at("10:30"), misFetcher: async () => { throw httpErr(500); }, store: {} }));
  assert.equal(r.date, YDAY); assert.equal(r.live, false); assert.equal(r.dataStatus, "stale"); assert.match(r.note, /今日即時暫未取得/);
  assert.ok(r.misStats.failedBatches > 0);
});

test("昨天的 MIS 資料（d 是前一天）不會標成今天即時", async () => {
  const r = await marketRows(opts({ now: at("10:30"), misFetcher: fakeMis({ date: YDAY }), store: {} }));
  assert.notEqual(r.live, true); assert.notEqual(r.dataStatus, "live"); assert.equal(r.date, YDAY);
});

test("跨日：昨天的最後有效資料今天不能用", async () => {
  const store = {};
  await marketRows(opts({ today: YDAY, now: new Date(`${YDAY}T10:30:00+08:00`), misFetcher: fakeMis({ date: YDAY }), store }));
  assert.equal(store.lastGood.dataDate, YDAY);
  const r = await marketRows(opts({ now: at("09:10"), misFetcher: async () => { throw httpErr(503); }, store }));
  assert.notEqual(r.isLastGood, true, "不沿用昨天的盤中資料"); assert.equal(r.dataStatus, "stale"); assert.equal(r.date, YDAY);
  const ok = await marketRows(opts({ now: at("09:11"), misFetcher: fakeMis({ time: "09:10:58" }), store }));
  assert.equal(ok.date, TODAY); assert.equal(store.lastGood.dataDate, TODAY, "今天的資料取代昨天的");
});

test("OpenAPI 清單拿不到：用今天最後有效資料的股票清單繼續問 MIS", async () => {
  const store = {};
  await marketRows(opts({ now: at("10:30"), misFetcher: fakeMis(), store }));
  const r = await marketRows(opts({ now: at("10:31"), fetcher: async () => { throw new Error("OpenAPI down"); }, misFetcher: fakeMis({ time: "10:30:58" }), store }));
  assert.equal(r.live, true); assert.equal(r.time, "10:30:58"); assert.equal(r.rows.length, 1800);
});

test("台股休市：不呼叫 MIS、不產生今天的即時行情", async () => {
  let called = false;
  const r = await marketRows(opts({ now: at("10:30"), isHoliday: d => d === TODAY, misFetcher: async () => { called = true; return []; }, store: {} }));
  assert.equal(called, false); assert.equal(r.live, false); assert.notEqual(r.date, TODAY); assert.notEqual(r.dataStatus, "live");
});

test("美股跨時區：美東夏令／冬令時間判斷各自正確（不用台灣時間或 UTC）", () => {
  const edt = usEasternParts(Date.parse("2026-10-30T13:30:00Z")), est = usEasternParts(Date.parse("2026-11-02T14:30:00Z"));
  assert.equal(edt.hm, "09:30"); assert.equal(edt.tzAbbr, "EDT"); assert.equal(edt.date, "2026-10-30");
  assert.equal(est.hm, "09:30"); assert.equal(est.tzAbbr, "EST"); assert.equal(est.date, "2026-11-02");
  const twMorning = usEasternParts(Date.parse("2026-10-30T01:00:00Z")); // 台北 10/30 09:00＝美東 10/29 21:00
  assert.equal(twMorning.date, "2026-10-29");
});

test("分時 K：合成 5 分 K 不重複、不跨日合併、成交量加總正確", () => {
  const bars = [["2026-10-27", "13:29", 5], ["2026-10-28", "09:00", 1], ["2026-10-28", "09:01", 2], ["2026-10-28", "09:04", 3], ["2026-10-28", "09:05", 4]]
    .map(([d, t, v]) => ({ d, t, o: 10, h: 11, l: 9, c: 10, v }));
  const out = aggregate(bars, 5);
  assert.deepEqual(out.map(b => `${b.d} ${b.t} ${b.v}`), ["2026-10-27 13:25 5", "2026-10-28 09:00 6", "2026-10-28 09:05 4"]);
  assert.equal(new Set(out.map(b => b.d + b.t)).size, out.length, "沒有重複的時間");
});

// ---------- 第二輪審查（P1-1、P2-1～3、P3）：用接近真實的母體（上市 1350＋上櫃 900，約等於實際上市櫃檔數） ----------
const REAL = [
  ...Array.from({ length: 1350 }, (_, i) => ({ code: String(1100 + i), name: `市${i}`, market: "上市", price: 100, vol: 10, date: YDAY })),
  ...Array.from({ length: 900 }, (_, i) => ({ code: String(5100 + i), name: `櫃${i}`, market: "上櫃", price: 50, vol: 10, date: YDAY })),
];
const bidx = chs => Math.floor(REAL.findIndex(b => chs[0] === `${b.market === "上櫃" ? "otc" : "tse"}_${b.code}.tw`) / 100);
const realRun = (misFetcher, o = {}) => marketRows(opts({ now: at("10:30"), fetcher: async () => REAL, misFetcher, store: {}, ...o }));
const e503 = () => httpErr(503);

test("P1-1：1 批持續只回 30%（上市少 70 檔）→ 不算 complete、不是 live", async () => {
  const r = await realRun(async chs => (bidx(chs) === 3 ? fakeMis()(chs.slice(0, 30)) : fakeMis()(chs)));
  assert.equal(r.rows.length, 2180); assert.notEqual(r.completeness, "complete"); assert.notEqual(r.dataStatus, "live");
  assert.ok(r.coverage.benchmark.tseRatio < 0.95, JSON.stringify(r.coverage.benchmark));
  assert.equal(r.misStats.partialBatches, 1); assert.equal(r.misStats.missing, 70); assert.match(r.note, /少 70 檔/);
});

test("P1-1：多批持續只回 40% → partial", async () => {
  const r = await realRun(async chs => ([1, 4, 15, 18].includes(bidx(chs)) ? fakeMis()(chs.slice(0, 40)) : fakeMis()(chs)));
  assert.equal(r.completeness, "partial"); assert.equal(r.dataStatus, "partial"); assert.equal(r.misStats.partialBatches, 4); assert.equal(r.misStats.missing, 240);
});

test("P1-1：部分批次重試後成功 → live／complete；重試耗盡 → partial", async () => {
  const seen = new Map();
  const ok = await realRun(async chs => { const b = bidx(chs), n = (seen.get(b) || 0) + 1; seen.set(b, n); if ([2, 5, 9].includes(b) && n === 1) throw e503(); return fakeMis()(chs); });
  assert.equal(ok.completeness, "complete"); assert.equal(ok.dataStatus, "live"); assert.equal(ok.misStats.okBatches, 23); assert.equal(ok.misStats.retries, 3);
  const bad = await realRun(async chs => { const b = bidx(chs); if (b === 2 || b === 5 || b === 9 || (b === -1 && chs.length === 50)) throw e503(); return fakeMis()(chs); });
  assert.notEqual(bad.completeness, "complete"); assert.notEqual(bad.dataStatus, "live");
  assert.equal(bad.misStats.failedBatches, 3, "拆半的兩半合起來算一批"); assert.equal(bad.misStats.okBatches + bad.misStats.partialBatches + bad.misStats.failedBatches, 23);
});

test("P1-1：部分批次成功後遭遇 403 → 不完整、不是 live；有今天完整資料時沿用它", async () => {
  let n = 0;
  const f = async chs => { if (++n > 6) throw httpErr(403); return fakeMis()(chs); };
  const r = await realRun(f);
  assert.notEqual(r.completeness, "complete"); assert.notEqual(r.dataStatus, "live"); assert.equal(r.misStats.aborted, true);
  const store = {};
  await realRun(fakeMis(), { store }); n = 0;
  const kept = await realRun(f, { now: at("10:31"), store });
  assert.equal(kept.isLastGood, true); assert.equal(kept.completeness, "complete"); assert.equal(kept.dataStatus, "delayed");
});

test("P1-1：基準清單完整取得時仍是 complete（不誤殺正常情況）；基準清單太小時不套用", async () => {
  assert.equal((await realRun(fakeMis())).completeness, "complete");
  const small = BASE.slice(0, 1500); // 基準清單只有 1500 檔（< 1710）：不夠當母體，不拿來判斷
  const r = await marketRows(opts({ now: at("10:30"), fetcher: async () => small, misFetcher: fakeMis(), store: {} }));
  assert.equal(r.coverage.benchmark.isBenchmarkComplete, false);
});

test("P2-1：期限過後才回來的資料不收，總時間不超過期限加一次請求", async () => {
  const t0 = Date.now();
  const rows = await misAll(REAL, async chs => { await new Promise(r => setTimeout(r, 600)); return fakeMis()(chs); }, { budgetMs: 1000, sleep: noSleep });
  const took = Date.now() - t0;
  assert.equal(rows.length, 400, "同時的 4 批在 600ms 回來照收；第二輪 1200ms 才回來，超過期限不收"); assert.equal(rows.stats.timedOut, true);
  assert.ok(took < 1000 + 600 + 300, `花了 ${took}ms`);
});

test("P2-1：misFetch 每個請求的逾時算在剩下的時間裡，換 cookie 也一樣，不會超過期限", async () => {
  misReset(); const t0 = Date.now(); let n = 0;
  const hang = (u, o) => new Promise((res, rej) => { n++; if (n === 1) return res(res403()); o.signal.addEventListener("abort", () => rej(Object.assign(new Error("timeout"), { name: "TimeoutError" }))); });
  const res403 = () => ({ ok: false, status: 403, headers: { get: () => "" }, json: async () => ({}) });
  const ka = setInterval(() => {}, 50);
  await assert.rejects(misFetch(["tse_1.tw"], { fetchImpl: hang, timeoutMs: 5000, deadline: Date.now() + 400 }));
  clearInterval(ka);
  assert.ok(Date.now() - t0 < 900, `花了 ${Date.now() - t0}ms，期限 400ms`);
  await assert.rejects(misFetch(["tse_1.tw"], { fetchImpl: async () => res(200, { msgArray: [] }), deadline: Date.now() - 1 }), e => errKind(e) === "timeout", "期限已過不發請求");
  misReset();
});

test("P2-2：沿用的最後有效資料本來就 partial，狀態維持 partial，不變成較輕的 delayed", async () => {
  const store = {};
  const p0 = await realRun(async chs => ([1, 4, 15, 18].includes(bidx(chs)) ? fakeMis()(chs.slice(0, 40)) : fakeMis()(chs)), { store });
  assert.equal(p0.dataStatus, "partial"); assert.equal(store.lastGood.dataStatus, "partial");
  const r = await realRun(async () => { throw e503(); }, { now: at("10:31"), store });
  assert.equal(r.isLastGood, true); assert.equal(r.dataStatus, "partial");
  const old = await realRun(async () => { throw e503(); }, { now: at("10:45"), store });
  assert.equal(old.dataStatus, "stale", "超過 6 分鐘：停滯比 partial 更嚴重");
});

test("P2-3：持續 503 一輪請求數有上限；連續 429 開斷路器、整輪停止", async () => {
  let calls = 0;
  const r = await misAll(REAL, async () => { calls++; throw e503(); }, { sleep: noSleep });
  assert.ok(calls <= 23 * 2 + 4, `請求數 ${calls}`); assert.equal(r.stats.capped, true); assert.equal(r.stats.failedBatches, 23);
  misReset(); let n = 0;
  const rate = async () => { n++; return res(429, {}); };
  const r2 = await misAll(REAL, chs => misFetch(chs, { fetchImpl: rate }), { sleep: noSleep });
  assert.ok(n <= MIS.rateTrip + 4, `429 只打 ${n} 次就停`); assert.equal(r2.stats.aborted, true); assert.ok(r2.stats.errors.includes("circuit"));
  misReset();
});

test("P2-3：單一 429 仍會重試（不是一次就停）", async () => {
  misReset(); let n = 0;
  const once = async u => (++n === 1 ? res(429, {}) : res(200, { msgArray: [misRow("tse_2330.tw")] }));
  const rows = await misAll([{ code: "2330", market: "上市" }], chs => misFetch(chs, { fetchImpl: once }), { sleep: noSleep });
  assert.equal(rows.length, 1); assert.equal(rows.stats.retries, 1);
  misReset();
});

test("P3-4：單一批次連續逾時 3 次不會開斷路器（門檻 5 次）", async () => {
  misReset(); const to = async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); };
  for (let i = 0; i < 3; i++) await assert.rejects(misFetch(["a"], { fetchImpl: to }), e => errKind(e) === "timeout");
  assert.equal((await misFetch(["tse_2330.tw"], { fetchImpl: async () => res(200, { msgArray: [misRow("tse_2330.tw")] }) })).length, 1);
  misReset();
});

// #380：盤中 z 是 "-"（這幾秒沒有新成交）時，pz 是前一筆真的成交價，不算估價；只有改用買賣價中間價才標 estimated
test("parseMis：z 有值照用；z 是 \"-\" 時用 pz（不算估價）；連 pz 都沒有才用買賣中間價並標估價", () => {
  const base = { c: "2330", y: "2250", v: "30000", d: "20261130", t: "10:30:05", a: "2285_2290_", f: "10_20_", b: "2280_2275_", g: "5_8_" };
  const z = parseMis({ ...base, z: "2283", pz: "2280" }); assert.deepEqual([z.price, z.estimated, z.vol], [2283, false, 30000]);
  const pz = parseMis({ ...base, z: "-", pz: "2280" }); assert.deepEqual([pz.price, pz.estimated, pz.chg, pz.vol], [2280, false, 30, 30000], "用 pz，不標估價，累積量照用");
  const mid = parseMis({ ...base, z: "-", pz: "-" }); assert.deepEqual([mid.price, mid.estimated], [2282.5, true], "沒有任何成交價：買賣中間價，標估價");
  const one = parseMis({ ...base, z: "-", a: "-", f: "-" }); assert.deepEqual([one.price, one.estimated], [2280, true], "只有買價");
  const none = parseMis({ ...base, z: "-", a: "-", f: "-", b: "-", g: "-" }); assert.deepEqual([none.price, none.estimated], [null, false], "什麼都沒有：沒有價格、也不是估價");
});

// ---------- #504：盤中退回前一天收盤時的 CDN 快取 ----------
test("#504：盤中 MIS 失敗、這個執行個體沒有今天的最後有效資料 → 退回昨天收盤，CDN 只留 5 秒、不給 stale-while-revalidate", async () => {
  const { marketCache } = await import("../api/_lib/market.js");
  const r = await marketRows(opts({ now: at("09:37"), misFetcher: async () => { throw httpErr(503); }, store: {} })); // 新執行個體：store 是空的
  assert.equal(r.date, YDAY); assert.equal(r.live, false); assert.equal(r.isFallback, true); assert.equal(r.dataStatus, "stale");
  assert.equal(olderIntraday(r, at("09:37")), true);
  assert.equal(marketCache(r, [], at("09:37")), "s-maxage=5");
  assert.equal(marketCache(r, ["hilo"], at("09:37")), "s-maxage=5", "附帶資料暫缺也一樣，不改成 30 秒");
  assert.doesNotMatch(marketCache(r, [], at("09:37")), /stale-while-revalidate/);
});

test("#504：今天的資料（即時、沿用最後有效資料）、開盤前與收盤後的前一天資料，快取照舊", async () => {
  const { marketCache } = await import("../api/_lib/market.js");
  const store = {};
  const live = await marketRows(opts({ now: at("10:30"), misFetcher: fakeMis(), store }));
  assert.equal(olderIntraday(live, at("10:30")), false); assert.equal(marketCache(live, [], at("10:30")), "s-maxage=10, stale-while-revalidate=10");
  const kept = await marketRows(opts({ now: at("10:31"), misFetcher: async () => { throw httpErr(503); }, store }));
  assert.equal(kept.isLastGood, true); assert.equal(olderIntraday(kept, at("10:31")), false);
  assert.equal(marketCache(kept, [], at("10:31")), "s-maxage=10, stale-while-revalidate=10");
  const yClose = { live: false, date: YDAY };
  assert.equal(olderIntraday(yClose, at("08:45")), false, "開盤前（pre）本來就顯示前一天收盤");
  assert.equal(olderIntraday(yClose, at("14:30")), false, "收盤後不算盤中");
  assert.equal(marketCache(yClose, [], at("14:30")), "s-maxage=300, stale-while-revalidate=900");
  assert.equal(olderIntraday({ live: false, date: YDAY }, new Date("2026-10-31T10:30:00+08:00")), false, "週六休市不算盤中");
});

test("#504 審查 P1：盤中退回前一天收盤時，執行個體快取（memo）必須短於 CDN 的 5 秒；其他情況照舊", async () => {
  const fb = await marketRows(opts({ now: at("09:37"), misFetcher: async () => { throw httpErr(503); }, store: {} }));
  assert.equal(fb.date, YDAY); assert.equal(olderIntraday(fb, at("09:37")), true);
  const ttl = memoTtl({ sess: "open", v: fb }, at("09:37"));
  assert.ok(ttl < 5000, `memo ${ttl}ms 要短於 CDN s-maxage=5，CDN 過期後才會重問 MIS`); assert.equal(ttl, 3000);
  const store = {};
  const live = await marketRows(opts({ now: at("10:30"), misFetcher: fakeMis(), store }));
  assert.equal(memoTtl({ sess: "open", v: live }, at("10:30")), 8000, "即時資料照舊 8 秒");
  const kept = await marketRows(opts({ now: at("10:31"), misFetcher: async () => { throw httpErr(503); }, store }));
  assert.equal(memoTtl({ sess: "open", v: kept }, at("10:31")), 8000, "沿用今天的最後有效資料不算退回昨收");
  assert.equal(memoTtl({ sess: "closed", v: { live: false, date: YDAY } }, at("14:30")), 30000, "收盤後照舊 30 秒");
  assert.equal(memoTtl({ sess: "pre", v: { live: false, date: YDAY } }, at("09:00")), 3000, "開盤前存的前一天收盤，到 09:00 開盤就改用 3 秒");
  assert.equal(memoTtl(null, at("10:00")), 30000, "沒有快取不會出錯");
});

test("#504 審查 P3：olderIntraday 的開盤、收盤邊界（09:00、13:35 算盤中，08:59、13:36 不算）", () => {
  const y = { live: false, date: YDAY };
  assert.equal(olderIntraday(y, at("08:59")), false);
  assert.equal(olderIntraday(y, at("09:00")), true);
  assert.equal(olderIntraday(y, at("13:35")), true);
  assert.equal(olderIntraday(y, at("13:36")), false);
  assert.equal(olderIntraday({ live: false, date: null }, at("10:00")), false, "沒有日期不判定");
});
