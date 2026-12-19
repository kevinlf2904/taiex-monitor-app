// 全市場融資增減批次檔 learner/data/market/margin.json（#481）：scripts/market-after.mjs 的 marginSide()、marginState()。
// 只用固定假資料，不連外、不讀寫 learner/data/。
import test from "node:test";
import assert from "node:assert/strict";
import { marginSide, marginState, MARGIN_MIN, parseMarginAll } from "../scripts/market-after.mjs";

const D = "20261218", ISO = "2026-12-18", PREV = "2026-12-17";
const NOW = Date.UTC(2026, 11, 18, 9, 40);
// 證交所 MI_MARGN（selectType=ALL）：融資、融券都叫「前日餘額」「今日餘額」，依出現順序
const TWSE_F = ["代號", "名稱", "買進", "賣出", "現金償還", "前日餘額", "今日餘額", "次一營業日限額", "買進", "賣出", "現券償還", "前日餘額", "今日餘額", "次一營業日限額", "資券互抵", "註記"];
// 櫃買中心融資融券餘額
const TPEX_F = ["代號", "名稱", "前資餘額(張)", "資買", "資賣", "現償", "資餘額", "資屬證金", "資使用率(%)", "資限額", "前券餘額(張)", "券賣", "券買", "券償", "券餘額", "券屬證金", "券使用率(%)", "券限額", "資券相抵(張)", "備註"];
const twRow = (c, prev, today) => [c, "上市" + c, "0", "0", "0", prev, today, "0", "0", "0", "0", "10", "12", "0", "0", ""];
const tpRow = (c, prev, today) => [c, "上櫃" + c, prev, "0", "0", "0", today, "", "", "", "5", "0", "0", "0", "5", "", "", "", "0", ""];
// n 檔：第 i 檔融資增減 = (i % 7) - 3，所以有正、負、0
function twse(n, { date = D, extra = [] } = {}) {
  const data = [...extra];
  for (let i = 0; i < n; i++) data.push(twRow(String(1101 + i), "1,000", String(1000 + (i % 7) - 3)));
  return { stat: "OK", date, tables: [{ title: `${+date.slice(0, 4) - 1911}年${date.slice(4, 6)}月${date.slice(6)}日 融資融券彙總`, fields: TWSE_F, data }] };
}
function tpex(n, { date = D, extra = [] } = {}) {
  const data = [...extra];
  for (let i = 0; i < n; i++) data.push(tpRow(String(5201 + i), "2,000", String(2000 + (i % 5) - 2)));
  return { date, tables: [{ date, title: "上櫃股票融資融券餘額", fields: TPEX_F, data }] };
}
const sides = (tw, tp) => ({ twse: marginSide(tw, D, "twse"), tpex: marginSide(tp, D, "tpex") });

test("雙邊成功：上市＋上櫃全部寫入；真的 0 張保留 0，「--」缺值不放、不補 0", () => {
  const tw = twse(300, { extra: [twRow("2330", "20,000", "19,875"), twRow("2317", "5,000", "5,000"), twRow("6666", "--", "--"), twRow("7777", "--", "300")] });
  const tp = tpex(250);
  assert.equal(parseMarginAll(tw).get("2330").mChg, -125, "解析證交所欄位：今日 − 前日");
  const r = marginState(null, sides(tw, tp), D, NOW);
  assert.equal(r.write, true);
  const o = r.out;
  assert.equal(o.date, ISO);
  assert.equal(o.updated, new Date(NOW).toISOString());
  assert.equal(o.partial, undefined, "兩邊都有：不標 partial");
  assert.equal(o.chg["2330"], -125);
  assert.equal(o.chg["2317"], 0, "真的 0 張照存 0");
  assert.ok(!("6666" in o.chg), "餘額是 -- 的不放");
  assert.ok(!("7777" in o.chg), "沒有前日餘額（新上市）的增減是缺值，不放、不補 0");
  assert.equal(o.chg["5201"], -2, "上櫃：資餘額 − 前資餘額");
  assert.equal(o.markets.twse.date, ISO);
  assert.equal(o.markets.twse.n, 302, "上市 300＋2330＋2317");
  assert.equal(o.markets.tpex.n, 250);
  assert.equal(Object.keys(o.chg).length, 552);
  assert.ok(Object.values(o.chg).every(Number.isInteger), "值都是整數張數");
});

test("17:40 全未公布：兩邊都沒資料或日期讀不到 → 不寫，保留舊檔", () => {
  const old = marginState(null, sides(twse(300, { date: "20261217" }), tpex(300, { date: "20261217" })), "20261217", NOW).out;
  const none = marginState(old, sides({ stat: "很抱歉，沒有符合條件的資料!" }, null), D, NOW);
  assert.equal(none.write, false);
  assert.match(none.why, /兩邊都不能用/);
  // 有資料但讀不到來源日期：無法確認是當天的，也不收
  const noDate = tw => { const j = structuredClone(tw); delete j.date; delete j.tables[0].title; delete j.tables[0].date; return j; };
  const r = marginState(old, sides(noDate(twse(300)), noDate(tpex(300))), D, NOW);
  assert.equal(r.write, false, "來源日期讀不到：不寫");
  const nd = marginSide(noDate(twse(300)), D, "twse");
  assert.equal(nd.rows.size, 300, "排行照舊使用");
  assert.match(nd.note, /來源沒有日期（300 檔）/, "有資料但缺日期：留 note 給 log（審查 P3）");
  assert.equal(marginSide({ stat: "很抱歉，沒有符合條件的資料!" }, D, "twse").note, undefined, "沒資料就不用 note");
  assert.equal(marginState(old, { twse: null, tpex: undefined }, D, NOW).write, false, "抓取失敗（例外）");
});

test("來源回前一個交易日：日期強校驗整邊丟掉，不把前一天的資券當成今天的", () => {
  const s = marginSide(twse(300, { date: "20261217" }), D, "twse");
  assert.equal(s.rows.size, 0, "日期不符：整邊不用（排行也不用）");
  assert.equal(s.src, PREV);
  assert.match(s.why, /資料日期是 2026-12-17，不是 2026-12-18/);
  const legacy = marginSide({ reportDate: "115/12/17", tables: [{ fields: TPEX_F, data: [tpRow("5201", "1", "2")] }] }, D, "tpex");
  assert.equal(legacy.rows.size, 0, "櫃買舊版 reportDate（民國年）也要比對");
  assert.equal(legacy.src, PREV);
  assert.equal(marginSide(tpex(300), "2026-12-18", "tpex").rows.size, 300, "日期相符照用（日期也接受帶連字號）");
  const r = marginState(null, sides(twse(300, { date: "20261217" }), tpex(300, { date: "20261217" })), D, NOW);
  assert.equal(r.write, false, "兩邊都是前一天：不寫");
  // 舊檔比這次新（例如今天收盤行情抓不到、退回前一天）：不拿舊日期蓋掉新檔
  const today = marginState(null, sides(twse(300), tpex(300)), D, NOW).out;
  const back = marginState(today, { twse: marginSide(twse(300, { date: "20261217" }), "20261217", "twse"), tpex: marginSide(tpex(300, { date: "20261217" }), "20261217", "tpex") }, "20261217", NOW);
  assert.equal(back.write, false);
  assert.match(back.why, /比這次的 2026-12-17 新/);
});

test("單邊失敗與少筆數保護：同日舊檔沿用、否則標 partial；每邊低於 200 檔不收", () => {
  assert.equal(MARGIN_MIN, 200);
  // 上櫃還沒公布（回前一天）、舊檔是前一天 → 只寫上市，標 partial
  const yest = marginState(null, { twse: marginSide(twse(300, { date: "20261217" }), "20261217", "twse"), tpex: marginSide(tpex(260, { date: "20261217" }), "20261217", "tpex") }, "20261217", NOW).out;
  const a = marginState(yest, sides(twse(300), tpex(260, { date: "20261217" })), D, NOW);
  assert.equal(a.write, true);
  assert.deepEqual(a.out.partial, ["tpex"]);
  assert.equal(a.out.markets.tpex, null);
  assert.equal(a.out.markets.twse.n, 300);
  assert.ok(!("5201" in a.out.chg), "不混入前一天的上櫃資料");
  // 上櫃只有 199 檔（沒公布完整）→ 不收，一樣 partial
  const few = marginState(yest, sides(twse(300), tpex(MARGIN_MIN - 1)), D, NOW);
  assert.deepEqual(few.out.partial, ["tpex"]);
  assert.match(few.why, /tpex 只有 199 檔/);
  // 剛好 200 檔可以收
  assert.equal(marginState(null, sides(twse(300), tpex(MARGIN_MIN)), D, NOW).out.partial, undefined);
  // 兩邊都低於 200 → 不寫
  assert.equal(marginState(yest, sides(twse(150), tpex(150)), D, NOW).write, false);
  // 同一天的舊檔兩邊都有（17:40 成功），21:30 重跑上市失敗 → 沿用舊檔的上市，不標 partial
  const full = marginState(null, sides(twse(300), tpex(260)), D, NOW).out;
  const b = marginState(full, sides({ stat: "查詢失敗" }, tpex(260)), D, NOW + 3 * 3600e3);
  assert.equal(b.out.partial, undefined);
  assert.equal(b.out.markets.twse.n, 300, "上市沿用同日舊檔");
  assert.deepEqual(b.out.chg, full.chg);
  assert.equal(b.write, false, "沿用後內容跟舊檔一樣：不寫");
  // 同一天舊檔只有上市（partial），這次上櫃補到、上市失敗 → 合起來變完整
  const c = marginState(a.out, sides(null, tpex(260)), D, NOW + 3 * 3600e3);
  assert.equal(c.write, true);
  assert.equal(c.out.partial, undefined);
  assert.equal(c.out.markets.twse.n, 300);
  assert.equal(c.out.markets.tpex.n, 260);
  assert.equal(Object.keys(c.out.chg).length, 560);
});

test("資料未變略過寫檔：只有 updated 不同時不寫；內容變了才寫", () => {
  const first = marginState(null, sides(twse(300), tpex(260)), D, NOW);
  assert.equal(first.write, true);
  const again = marginState(first.out, sides(twse(300), tpex(260)), D, NOW + 4 * 3600e3);
  assert.equal(again.write, false);
  assert.equal(again.why, "內容沒變");
  // 經過 JSON 存檔再讀回來也判斷得出來
  const disk = JSON.parse(JSON.stringify(first.out));
  assert.equal(marginState(disk, sides(twse(300), tpex(260)), D, NOW + 1).write, false);
  // 有一檔數字更正 → 要寫
  const fixed = twse(300); fixed.tables[0].data[0][6] = "1,050";
  const changed = marginState(disk, sides(fixed, tpex(260)), D, NOW + 1);
  assert.equal(changed.write, true);
  assert.equal(changed.out.chg["1101"], 50);
  // 隔天的資料就算數字一樣也要寫（日期不同）
  assert.equal(marginState(disk, { twse: marginSide(twse(300, { date: "20261221" }), "20261221", "twse"), tpex: marginSide(tpex(260, { date: "20261221" }), "20261221", "tpex") }, "20261221", NOW).write, true);
});

test("同日沿用只補缺的那一邊原本的代號：這次權威那一邊已經不回報的代號不能復活（審查 P2）", () => {
  // 舊檔（同一天）上市 300 檔＋上櫃 260 檔；這次上市失敗、上櫃成功但少了 5201、5202
  const full = marginState(null, sides(twse(300), tpex(260)), D, NOW).out;
  assert.equal(full.chg["5201"], -2);
  const tp = tpex(260); tp.tables[0].data = tp.tables[0].data.filter(r => r[0] !== "5201" && r[0] !== "5202");
  const a = marginState(JSON.parse(JSON.stringify(full)), sides({ stat: "查詢失敗" }, tp), D, NOW + 1);
  assert.equal(a.write, true);
  assert.ok(!("5201" in a.out.chg) && !("5202" in a.out.chg), "上櫃這次的完整快照沒有的代號不能從舊檔補回");
  assert.equal(a.out.markets.twse.n, 300, "上市照樣沿用同日舊檔");
  assert.equal(a.out.markets.tpex.n, 258);
  assert.equal(a.out.partial, undefined);
  // 反過來：上櫃失敗、上市成功但少了 1101 → 1101 也不能被當成上櫃的補回
  const tw = twse(300); tw.tables[0].data = tw.tables[0].data.filter(r => r[0] !== "1101");
  const b = marginState(JSON.parse(JSON.stringify(full)), sides(tw, null), D, NOW + 1);
  assert.ok(!("1101" in b.out.chg), "上市這次沒有的代號不能從舊檔補回");
  assert.equal(b.out.markets.tpex.n, 260, "上櫃照樣沿用同日舊檔");
  assert.equal(b.out.chg["5201"], -2);
  // 舊檔沒有記下上櫃代號（無法確定每檔屬於哪一邊）→ 不沿用，標 partial，不猜
  const noCodes = JSON.parse(JSON.stringify(full)); delete noCodes.markets.tpex.codes;
  const c = marginState(noCodes, sides({ stat: "查詢失敗" }, tpex(260)), D, NOW + 1);
  assert.deepEqual(c.out.partial, ["twse"]);
  assert.ok(!("1101" in c.out.chg));
});
