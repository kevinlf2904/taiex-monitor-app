// 期貨三大法人淨未平倉（api/_lib/mktstats.js 的 parseFutRows）：固定假資料，不連期交所
// #393 FIN-01：期交所盤後還沒結算完成時，當天的列未平倉欄位全是 0（佔位），不能當成有效資料
import test from "node:test";
import assert from "node:assert/strict";
import { parseFutRows, csvRows, futures, oapiRows, FUT_OAPI, FUT_CSV, slowPart, SLOW_MS } from "../api/_lib/mktstats.js";
import { liveCache } from "../api/_lib/_live.js";

const HEAD = "日期,商品名稱,身份別,多方交易口數,多方交易契約金額(千元),空方交易口數,空方交易契約金額(千元),多空交易口數淨額,多空交易契約金額淨額(千元),多方未平倉口數,多方未平倉契約金額(千元),空方未平倉口數,空方未平倉契約金額(千元),多空未平倉口數淨額,多空未平倉契約金額淨額(千元)";
// [日期, 商品, 身份, 多方未平倉, 空方未平倉, 淨額]；交易欄位隨便給非 0，確認判斷只看未平倉
const row = ([d, p, w, l, s, n]) => [d, p, w, 1000, 1, 900, 1, 100, 1, l, l * 10, s, s * 10, n, n * 10].join(",");
const day = (d, v) => [["臺股期貨", "外資", ...v[0]], ["臺股期貨", "投信", ...v[1]], ["臺股期貨", "自營商", ...v[2]], ["小型臺指期貨", "外資", ...v[3]], ["小型臺指期貨", "投信", ...v[4]], ["小型臺指期貨", "自營商", ...v[5]]].map(r => row([d, ...r]));
const D27 = day("2026/11/27", [[20000, 127503, -107503], [110000, 5645, 104355], [10000, 13566, -3566], [5000, 6000, -1000], [100, 50, 50], [2000, 3000, -1000]]);
const D26 = day("2026/11/26", [[20000, 125000, -105000], [108000, 5000, 103000], [10000, 12000, -2000], [5000, 5500, -500], [100, 60, 40], [2000, 2500, -500]]);
const Z30 = day("2026/11/30", Array(6).fill([0, 0, 0]));
const csv = lines => csvRows([HEAD, ...lines].join("\n"));

test("期貨法人：正常兩天，取最新一天並算出增減與散戶", () => {
  const f = parseFutRows(csv([...D26, ...D27]));
  assert.equal(f.date, "2026-11-27"); assert.equal(f.unpublished, undefined);
  assert.deepEqual(f.rows[0], { who: "外資", tx: -107503, mtx: -1000, txChg: -2503, mtxChg: -500 });
  assert.deepEqual(f.retail, { mtx: 1950, mtxChg: 990 });
});

test("期貨法人：當天未平倉全是 0（還沒公布）→ 略過那天，沿用前一天、增減照前一天算，標出還沒公布的日期", () => {
  const f = parseFutRows(csv([...D26, ...D27, ...Z30]));
  assert.equal(f.date, "2026-11-27", "不能把 11/30 的佔位 0 當成最新一天");
  assert.equal(f.unpublished, "2026-11-30");
  assert.deepEqual(f.rows.map(r => [r.tx, r.txChg]), [[-107503, -2503], [104355, 1355], [-3566, -1566]], "不能出現 +107,503 這種假增減");
  assert.notEqual(f.retail.mtx, 0);
});

test("期貨法人：只有佔位的那一天（期交所 OpenAPI 只給一天）→ 回 null，不顯示假資料", () => {
  assert.equal(parseFutRows(csv(Z30)), null);
});

test("期貨法人：合法的 0 不會被排除（只有部分法人或部分欄位是 0）", () => {
  const some0 = day("2026/11/30", [[20000, 20000, 0], [0, 0, 0], [10000, 13566, -3566], [5000, 5000, 0], [0, 0, 0], [2000, 3000, -1000]]);
  const f = parseFutRows(csv([...D27, ...some0]));
  assert.equal(f.date, "2026-11-30"); assert.equal(f.unpublished, undefined);
  assert.deepEqual(f.rows.map(r => r.tx), [0, 0, -3566]);
  assert.equal(f.rows[0].txChg, 107503, "外資淨額真的變成 0 時，增減照算");
});

test("期貨法人：只有淨額欄位（沒有多空未平倉欄）時，淨額全為 0 也當成還沒公布", () => {
  const rows = [["日期", "商品名稱", "身份別", "多空未平倉口數淨額"].join(","), ...[["2026/11/27", -107503, 104355, -3566, -1000, 50, -1000], ["2026/11/30", 0, 0, 0, 0, 0, 0]].flatMap(([d, ...n]) =>
    [["臺股期貨", "外資"], ["臺股期貨", "投信"], ["臺股期貨", "自營商"], ["小型臺指期貨", "外資"], ["小型臺指期貨", "投信"], ["小型臺指期貨", "自營商"]].map(([p, w], i) => [d, p, w, n[i]].join(",")))];
  const f = parseFutRows(csvRows(rows.join("\n")));
  assert.deepEqual([f.date, f.unpublished, f.rows[0].tx], ["2026-11-27", "2026-11-30", -107503]);
});

test("期貨法人：格式不對、沒資料回 null", () => {
  assert.equal(parseFutRows([]), null); assert.equal(parseFutRows(null), null);
  assert.equal(parseFutRows([{ a: 1 }]), null);
});

test("期貨法人：最新一天只收到部分列（法人／商品沒到齊）→ 資料不完整，不當有效、也不說成佔位 0（Codex 審查 #395 P1）", () => {
  // Codex 的重現：某日只剩一筆外資台指、未平倉全 0，其他五種組合缺漏
  const one0 = csv([...D26, ...D27, row(["2026/11/30", "臺股期貨", "外資", 0, 0, 0])]);
  const f = parseFutRows(one0);
  assert.deepEqual([f.date, f.unpublished, f.incomplete], ["2026-11-27", undefined, "2026-11-30"], "只有一筆 0 不能判定成「整天還沒公布」，標成不完整");
  // 只收到部分、而且不是 0 的列：同樣不完整，沿用前一天
  const part = csv([...D26, ...D27, ...day("2026/11/30", Array(6).fill([1, 2, 3])).slice(0, 4)]);
  const g = parseFutRows(part);
  assert.deepEqual([g.date, g.incomplete, g.rows[0].tx], ["2026-11-27", "2026-11-30", -107503]);
  // 只有一天而且不完整 → null
  assert.equal(parseFutRows(csv(day("2026/11/30", Array(6).fill([1, 2, 3])).slice(0, 3))), null);
});

test("期貨法人：英文欄位（OpenAPI 形式）也能辨識佔位 0 與完整度", () => {
  // 欄位名稱依程式的判斷規則（Date／ContractName／Item／OpenInterest…Net…Volume）編寫；不是從期交所實際回應擷取，真實欄位名稱要另用唯讀 probe-live 確認
  const P = { tx: "TAIEX Futures", mtx: "Mini-TAIEX Futures" }, Wh = ["Foreign Institutional Investors", "Investment Trust", "Dealers"];
  const mk = (d, nets) => [P.tx, P.mtx].flatMap((p, i) => Wh.map((w, j) => ({ Date: d, ContractName: p, Item: w, "LongOpenInterestVolume": 0 + Math.abs(nets[i * 3 + j]), "ShortOpenInterestVolume": 0, "NetOpenInterestVolume": nets[i * 3 + j], "NetOpenInterestValue": nets[i * 3 + j] * 10 })));
  const ok = mk("20261127", [-107503, 104355, -3566, -1000, 50, -1000]), zero = mk("20261130", [0, 0, 0, 0, 0, 0]);
  const f = parseFutRows([...ok, ...zero]);
  assert.deepEqual([f.date, f.unpublished, f.rows[0].who, f.rows[0].tx, f.rows[2].mtx], ["2026-11-27", "2026-11-30", "外資", -107503, -1000]);
  assert.equal(parseFutRows(zero), null, "只有佔位的一天");
  const g = parseFutRows([...ok, ...zero.slice(0, 2)]);
  assert.deepEqual([g.date, g.incomplete, g.unpublished], ["2026-11-27", "2026-11-30", undefined]);
});

test("期貨法人：6 種組合都在、淨額全 0，但多方／空方未平倉欄位是空的 → 資料不完整，不當成全 0 佔位（Codex 重審 #395 P2）", () => {
  const blank = day("2026/11/30", Array(6).fill([0, 0, 0])).map(l => { const c = l.split(","); c[9] = ""; c[11] = ""; return c.join(","); });
  const f = parseFutRows(csv([...D26, ...D27, ...blank]));
  assert.deepEqual([f.date, f.unpublished, f.incomplete], ["2026-11-27", undefined, "2026-11-30"], "缺值不能當成 0");
  // 有空欄位但淨額有非 0 值：仍是有效資料（缺的是多空明細，淨額照用）
  const partBlank = day("2026/11/30", [[1, 1, -100], [1, 1, 50], [1, 1, 10], [1, 1, -5], [1, 1, 3], [1, 1, 2]]).map(l => { const c = l.split(","); c[9] = ""; return c.join(","); });
  const g = parseFutRows(csv([...D27, ...partBlank]));
  assert.deepEqual([g.date, g.incomplete, g.rows[0].tx], ["2026-11-30", undefined, -100]);
});

// ---------- futures()：OpenAPI 與 CSV 各自抓，一邊失敗不拖累另一邊（#393 FIN-01 正式站 futures: null）----------
// 用假的 fetch，不連期交所。CSV 用英文欄位（純 ASCII，Big5 解碼結果相同）
const EN = { tx: "TAIEX Futures", mtx: "Mini-TAIEX Futures" }, EW = ["Foreign Institutional Investors", "Investment Trust", "Dealers"];
const enRows = (d, nets) => [EN.tx, EN.mtx].flatMap((p, i) => EW.map((w, j) => ({ Date: d, ContractName: p, Item: w, LongOpenInterestVolume: Math.abs(nets[i * 3 + j]) + 1, ShortOpenInterestVolume: 1, NetOpenInterestVolume: nets[i * 3 + j] })));
const N27 = [-107503, 104355, -3566, -1000, 50, -1000], N26 = [-105000, 103000, -2000, -500, 40, -500];
const enCsv = rows => [Object.keys(rows[0]).join(","), ...rows.map(r => Object.values(r).join(","))].join("\n");
async function withFetch(routes, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opt) => { const h = routes[String(url)]; if (!h) throw new Error("unexpected " + url); return h(opt); };
  try { return await fn(); } finally { globalThis.fetch = orig; }
}
const ok = body => () => ({ ok: true, status: 200, text: async () => (typeof body === "string" ? body : JSON.stringify(body)), arrayBuffer: async () => new TextEncoder().encode(body).buffer });
const fail = st => () => ({ ok: false, status: st, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) });
const boom = () => { throw new Error("timeout"); };
const NOW = new Date(Date.UTC(2026, 11, 1, 10));

test("futures()：OpenAPI 逾時，CSV 正常 → 仍用 CSV（有增減），不回 null", async () => {
  const f = await withFetch({ [FUT_OAPI]: boom, [FUT_CSV]: ok(enCsv([...enRows("20261126", N26), ...enRows("20261127", N27)])) }, () => futures(NOW));
  assert.deepEqual([f.date, f.rows[0].tx, f.rows[0].txChg, f.error], ["2026-11-27", -107503, -2503, undefined]);
});
test("futures()：CSV 失敗，OpenAPI 正常 → 用 OpenAPI（沒有增減）", async () => {
  const f = await withFetch({ [FUT_OAPI]: ok(enRows("20261127", N27)), [FUT_CSV]: fail(520) }, () => futures(NOW));
  assert.deepEqual([f.date, f.rows[0].tx, f.rows[0].txChg], ["2026-11-27", -107503, null]);
});
test("futures()：兩邊同一天 → 用 CSV（有增減）；OpenAPI 較新 → 用 OpenAPI", async () => {
  const both = await withFetch({ [FUT_OAPI]: ok(enRows("20261127", N27)), [FUT_CSV]: ok(enCsv([...enRows("20261126", N26), ...enRows("20261127", N27)])) }, () => futures(NOW));
  assert.equal(both.rows[0].txChg, -2503);
  const newer = await withFetch({ [FUT_OAPI]: ok(enRows("20261130", N27)), [FUT_CSV]: ok(enCsv([...enRows("20261126", N26), ...enRows("20261127", N27)])) }, () => futures(NOW));
  assert.deepEqual([newer.date, newer.rows[0].txChg], ["2026-11-30", null]);
});
test("futures()：兩邊都失敗或都沒有效資料 → 回 error（寫明各自原因），不給假資料", async () => {
  const e = await withFetch({ [FUT_OAPI]: fail(403), [FUT_CSV]: boom }, () => futures(NOW));
  assert.deepEqual(Object.keys(e), ["error"]); assert.match(e.error, /OpenAPI：HTTP 403/); assert.match(e.error, /CSV：timeout/);
  const z = await withFetch({ [FUT_OAPI]: ok(enRows("20261130", Array(6).fill(0)).map(r => ({ ...r, LongOpenInterestVolume: 0, ShortOpenInterestVolume: 0 }))), [FUT_CSV]: ok("Date\n") }, () => futures(NOW));
  assert.match(z.error, /OpenAPI：沒有有效資料；CSV：沒有有效資料/);
});

test("期貨法人：期交所 OpenAPI 實際欄位（ContractCode、OpenInterest(Net)，2026-12-01 probe-live futoi 擷取）能解析，其他商品與金額欄不混入", () => {
  const K = ["Date", "ContractCode", "Item", "TradingVolume(Long)", "TradingValue(Long)(Thousands)", "TradingVolume(Short)", "TradingValue(Short)(Thousands)", "TradingVolume(Net)", "TradingValue(Net)(Thousands)", "OpenInterest(Long)", "ContractValueofOpenInterest(Long)(Thousands)", "OpenInterest(Short)", "ContractValueofOpenInterest(Short)(Thousands)", "OpenInterest(Net)", "ContractValueofOpenInterest(Net)(Thousands)"];
  const r = (p, w, l, s) => Object.fromEntries(K.map((k, i) => [k, String([ "20261130", p, w, 5424, 44140691, 5810, 47119891, -386, -2979200, l, l * 8000, s, s * 8000, l - s, (l - s) * 8000][i])]));
  const rows = [r("臺股期貨", "自營商", 2262, 6209), r("臺股期貨", "投信", 109232, 3072), r("臺股期貨", "外資及陸資", 20000, 127503),
    r("電子期貨", "外資及陸資", 999, 1), r("微型臺指期貨", "外資及陸資", 888, 1),
    r("小型臺指期貨", "自營商", 2000, 3000), r("小型臺指期貨", "投信", 100, 50), r("小型臺指期貨", "外資及陸資", 5000, 6000)];
  const f = parseFutRows(rows);
  assert.equal(f.date, "2026-11-30");
  assert.deepEqual(f.rows.map(x => [x.who, x.tx, x.mtx, x.txChg]), [["外資", -107503, -1000, null], ["投信", 106160, 50, null], ["自營商", -3947, -1000, null]]);
  assert.deepEqual(f.retail, { mtx: 1950, mtxChg: null });
});

test("futures()：OpenAPI 回 CSV（中文欄位、開頭帶 BOM）也能讀，不會因為不是 JSON 就丟掉（2026-12-01 probe-live 實測）", async () => {
  const text = "\uFEFF" + [HEAD, ...D27].join("\n");
  assert.equal(oapiRows(text).length, 6);
  const f = await withFetch({ [FUT_OAPI]: ok(text), [FUT_CSV]: fail(500) }, () => futures(NOW));
  assert.deepEqual([f.date, f.rows[0].tx], ["2026-11-27", -107503]);
  assert.equal(oapiRows("[]").length, 0); assert.equal(oapiRows('{"x":1}').length, 0);
});

test("futures()：CSV 結束日是今天（期交所還沒公布）回 HTML 錯誤頁 → 往前退一天再抓；一直是錯誤頁就放棄，不無限重試", async () => {
  const html = '<!DOCTYPE HTML><html><body><script>alert("DateTime error");</script></body></html>', seen = [];
  const csvRoute = opt => { const end = decodeURIComponent(/queryEndDate=([^&]*)/.exec(opt.body)[1]); seen.push(end); return end === "2026/12/01" ? ok(html)() : ok(enCsv([...enRows("20261126", N26), ...enRows("20261127", N27)]))(); };
  const f = await withFetch({ [FUT_OAPI]: fail(503), [FUT_CSV]: csvRoute }, () => futures(NOW));
  assert.deepEqual(seen, ["2026/12/01", "2026/11/30"]); assert.deepEqual([f.date, f.rows[0].txChg], ["2026-11-27", -2503]);
  let n = 0; const e = await withFetch({ [FUT_OAPI]: fail(503), [FUT_CSV]: () => { n++; return ok(html)(); } }, () => futures(NOW));
  assert.equal(n, 3); assert.match(e.error, /CSV：期交所回錯誤頁/);
});

// 盤中 /api/mktstats 快取縮到 15 秒：融資融券、期貨未平倉（盤後日資料）在同一個執行個體 10 分鐘內共用，失敗只留 60 秒，非盤中不共用
const TPE = s => Date.parse(s + "+08:00");
test("slowPart：盤中共用日資料、失敗短留、非盤中每次重抓", async () => {
  const M = new Map(), F = new Map(); let n = 0; const fn = async () => ({ date: "2026-12-08", k: ++n });
  const T = TPE("2026-12-09T10:00:00");
  assert.equal((await slowPart("m", fn, true, T, M, F)).k, 1);
  assert.equal((await slowPart("m", fn, true, T + SLOW_MS.ok - 1, M, F)).k, 1, "10 分鐘內共用");
  assert.equal((await slowPart("m", fn, true, T + SLOW_MS.ok, M, F)).k, 2, "滿 10 分鐘重抓");
  let f = 0; const bad = async () => (++f, null), err = async () => (++f, { error: "x" });
  await slowPart("b", bad, true, T, M, F); await slowPart("b", bad, true, T + SLOW_MS.fail - 1, M, F);
  assert.equal(f, 1, "null 在 60 秒內不重抓");
  await slowPart("b", bad, true, T + SLOW_MS.fail, M, F); assert.equal(f, 2, "null 滿 60 秒重抓");
  await slowPart("e", err, true, T, M, F); await slowPart("e", err, true, T + SLOW_MS.fail, M, F); assert.equal(f, 4, "error 也只留 60 秒");
  n = 0; await slowPart("c", fn, false, T, M, F); await slowPart("c", fn, false, T + 1, M, F);
  assert.equal(n, 2, "非盤中不共用"); assert.equal(M.has("c"), false);
  await assert.rejects(slowPart("t", async () => { throw new Error("boom"); }, true, T, M, F)); assert.equal(M.has("t"), false, "丟錯不記"); assert.equal(F.has("t"), false, "丟錯後清掉進行中的抓取");
});
test("slowPart：跨收盤抓失敗不留舊資料、隔日不命中前一天的（ChatGPT #490 P1）", async () => {
  const M = new Map(), F = new Map(); let n = 0; const fn = async () => ({ date: "2026-12-08", k: ++n }), boom = async () => { throw new Error("TWSE 503"); };
  const T = TPE("2026-12-09T13:25:00");
  await slowPart("m", fn, true, T, M, F); assert.equal(M.get("m").v.k, 1);
  // 13:31 收盤後抓失敗：盤中留的那份要先清掉，不能留到之後
  await assert.rejects(slowPart("m", boom, false, TPE("2026-12-09T13:31:00"), M, F));
  assert.equal(M.has("m"), false, "收盤後抓失敗也要清掉盤中留的");
  // 就算之後又被當成盤中（例如時段判斷邊界），也不能拿到 13:25 那份
  assert.equal((await slowPart("m", fn, true, TPE("2026-12-09T13:32:00"), M, F)).k, 2);
  // 隔日：前一天 23:58 留的（不到 10 分鐘）在 00:02 也不能命中
  const M2 = new Map(); n = 0;
  await slowPart("f", fn, true, TPE("2026-12-09T23:58:00"), M2, F);
  assert.equal((await slowPart("f", fn, true, TPE("2026-12-10T00:02:00"), M2, F)).k, 2, "跨日一律重抓");
  // 盤中過期後重抓失敗：舊的也不能留著
  const M3 = new Map(); n = 0;
  await slowPart("g", fn, true, T, M3, F);
  await assert.rejects(slowPart("g", boom, true, T + SLOW_MS.ok, M3, F));
  assert.equal(M3.has("g"), false, "過期後重抓失敗不沿用舊的");
});
test("slowPart：盤中同一個 key 併發只抓一次（ChatGPT #490 P2）", async () => {
  const M = new Map(), F = new Map(); let n = 0, go;
  const gate = new Promise(r => { go = r; }), fn = async () => { const k = ++n; await gate; return { date: "2026-12-08", k }; };
  const T = TPE("2026-12-09T10:00:00");
  const ps = [slowPart("m", fn, true, T, M, F), slowPart("m", fn, true, T + 5, M, F), slowPart("m", fn, true, T + 9, M, F)];
  const other = slowPart("f", fn, true, T, M, F); // 不同 key 各自抓
  assert.equal(n, 2, "同一個 key 三個請求只呼叫一次，另一個 key 一次");
  go(); const r = await Promise.all(ps); await other;
  assert.deepEqual(r.map(x => x.k), [1, 1, 1]); assert.equal(F.size, 0, "完成後清掉進行中的抓取");
  // 併發中途失敗：大家一起收到錯誤，之後的請求重新抓
  let m = 0, rej; const g2 = new Promise((_, j) => { rej = j; }), bad = async () => { m++; return g2; };
  const qs = [slowPart("x", bad, true, T, M, F), slowPart("x", bad, true, T + 1, M, F)];
  rej(new Error("boom")); const rs = await Promise.allSettled(qs);
  assert.deepEqual(rs.map(x => x.status), ["rejected", "rejected"]); assert.equal(m, 1);
  assert.equal(M.has("x"), false); assert.equal(F.has("x"), false);
});
test("liveCache：swr 可另外指定，預設仍是 open×2", () => {
  // session() 依現在時間：盤中／盤前回 open 的設定；收盤回 300 秒。live=true 一律走盤中設定
  assert.equal(liveCache(true, 10, 10), "s-maxage=10, stale-while-revalidate=10");
  assert.equal(liveCache(true, 20), "s-maxage=20, stale-while-revalidate=40");
});

// /api/market 的日資料與國際指數記憶體快取（#491）
import { memoPart, PART_TTL } from "../api/_lib/market.js";
test("memoPart：跨台北日期時不加入前一天還沒回來的請求，舊日結果晚回來也不蓋掉新日快取（ChatGPT #497 P2）", async () => {
  const M = new Map(), F = new Map(), O = PART_TTL.day, late = Date.parse("2026-12-09T15:59:00Z"), next = late + 120000;
  let release; const gate = new Promise(r => (release = r));
  const old = memoPart("k", () => gate.then(() => "昨天"), O, late, M, F);
  assert.equal(await memoPart("k", () => Promise.resolve("今天"), O, next, M, F), "今天", "新的一天自己重抓");
  release(); assert.equal(await old, "昨天", "舊請求照樣回給原本的呼叫者");
  assert.equal(await memoPart("k", () => Promise.resolve("不該再抓"), O, next + 1000, M, F), "今天", "快取仍是新的一天");
  assert.equal(F.size, 0);
});
test("memoPart：同一台北日期內共用、不完整或丟錯只短留、跨日重抓、併發只抓一次", async () => {
  const T = Date.parse("2026-12-09T02:00:00Z"), M = new Map(), F = new Map(), O = PART_TTL.day;
  let n = 0; const ok = () => Promise.resolve(++n);
  assert.equal(await memoPart("a", ok, O, T, M, F), 1);
  assert.equal(await memoPart("a", ok, O, T + O.ok - 1, M, F), 1, "10 分鐘內共用");
  assert.equal(await memoPart("a", ok, O, T + O.ok, M, F), 2, "過期重抓");
  // 跨日：台北 23:59 抓到的，00:01 不能用
  const late = Date.parse("2026-12-09T15:59:00Z"); M.clear(); n = 0;
  assert.equal(await memoPart("a", ok, O, late, M, F), 1);
  assert.equal(await memoPart("a", ok, O, late + 120000, M, F), 2, "跨台北日期重抓");
  // 不完整（bad）只留 fail 毫秒
  M.clear(); let v = [];
  const part = () => Promise.resolve(v), B = { ...O, bad: x => !x.length };
  assert.deepEqual(await memoPart("b", part, B, T, M, F), []);
  v = [1]; assert.deepEqual(await memoPart("b", part, B, T + O.fail - 1, M, F), [], "短留期間沿用");
  assert.deepEqual(await memoPart("b", part, B, T + O.fail, M, F), [1], "短留過後重抓");
  // 丟錯：短留錯誤（不在 60 秒內反覆打來源），過後重抓
  M.clear(); let calls = 0; const boom = () => { calls++; return Promise.reject(new Error("403")); };
  await assert.rejects(memoPart("c", boom, O, T, M, F), /403/);
  await assert.rejects(memoPart("c", boom, O, T + 1000, M, F), /403/); assert.equal(calls, 1, "失敗短留期間不重打");
  const before = n; assert.equal(await memoPart("c", ok, O, T + O.fail, M, F), before + 1, "失敗短留過後重抓");
  // 併發：同一 key 只抓一次，失敗也一起拿到錯誤
  M.clear(); let c2 = 0, release; const gate = new Promise(r => (release = r));
  const slow = () => { c2++; return gate.then(() => "x"); };
  const ps = [memoPart("d", slow, O, T, M, F), memoPart("d", slow, O, T, M, F)]; release();
  assert.deepEqual(await Promise.all(ps), ["x", "x"]); assert.equal(c2, 1); assert.equal(F.size, 0);
  let c3 = 0, rel2; const g2 = new Promise(r => (rel2 = r));
  const slowBad = () => { c3++; return g2.then(() => { throw new Error("逾時"); }); };
  const qs = [memoPart("e", slowBad, O, T, M, F), memoPart("e", slowBad, O, T, M, F)]; rel2();
  for (const q of qs) await assert.rejects(q, /逾時/); assert.equal(c3, 1);
});
