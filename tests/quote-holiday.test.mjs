// #454：週末／休市日證交所 MIS 會回當天日期的測試報價（數字每分鐘變），不能蓋掉最近交易日收盤。
// 固定假資料：fetch 換成假的（MIS 回測試報價、Yahoo 回 12/04 收盤），不連外部。
import test from "node:test";
import assert from "node:assert/strict";
import handler, { misReset } from "../api/_lib/quote.js";
import { holLoad, holState } from "../api/_lib/calendar.js";

delete process.env.FUGLE_API_KEY;
// 休市日表要是「今年」的才算數（holState 只認今年），所以日期依執行當下的台北年份產生：
// 平日休市＝今年第一個週三（只在這個測試裡當成休市），交易日＝它的隔天（週四）；週六、週日用固定日期（只看星期）
const Y = new Date(Date.now() + 8 * 3600e3).getUTCFullYear();
const ymd = d => d.toISOString().slice(0, 10).replaceAll("-", "");
const wed = new Date(Date.UTC(Y, 0, 7)); while (wed.getUTCDay() !== 3) wed.setUTCDate(wed.getUTCDate() + 1);
const HOLI = ymd(wed), TRADE = ymd(new Date(+wed + 864e5));
assert.ok(holLoad([{ date: wed.toISOString().slice(0, 10), name: "測試休市" }]), "情境有效：休市日表載入");
assert.equal(holState(wed.toISOString().slice(0, 10)), "closed");

const misRow = (code, d, z) => ({ c: code, n: code === "t00" ? "發行量加權股價指數" : "台積電", ex: "tse", d, t: "10:29:55", z: String(z), y: "42040.00", o: String(z), h: String(z), l: String(z), v: "1" });
const ymeta = (price, prev) => ({ chart: { result: [{ meta: { regularMarketPrice: price, chartPreviousClose: prev, regularMarketTime: Math.floor(+new Date("2026-12-04T13:30:00+08:00") / 1000), gmtoffset: 28800, exchangeTimezoneName: "Asia/Taipei" }, indicators: { quote: [{ open: [price] }] } }] } });
const json = body => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });

async function call(codes, misD) {
  const orig = globalThis.fetch, hits = [];
  globalThis.fetch = async url => {
    url = String(url); hits.push(url);
    if (url.includes("mis.twse.com.tw/stock/api")) return json({ msgArray: codes.split(",").map(c => misRow(c.toLowerCase() === "t00" ? "t00" : c, misD, c.toLowerCase() === "t00" ? 43032.48 : 1234)) });
    if (url.includes("query1.finance.yahoo.com")) return json(url.includes("TWII") ? ymeta(40963.21, 42040) : ymeta(1010, 1000));
    return json({});
  };
  misReset?.();
  let out; const res = { status() { return this; }, setHeader() {}, json(b) { out = b; return this; } };
  try { await handler({ query: { codes, src: "mis" } }, res); } finally { globalThis.fetch = orig; }
  return { body: out, hits };
}

test("週日 MIS 回當天日期的測試報價：丟掉，改用備援的最近交易日收盤（#454）", async () => {
  const { body, hits } = await call("t00", "20261206");
  assert.ok(hits.some(u => u.includes("mis.twse")), "情境有效：先問了 MIS");
  assert.equal(body.ok, true);
  const q = body.quotes.find(x => x.code === "T00");
  assert.notEqual(q.price, 43032.48, "不能用週日的測試報價");
  assert.equal(q.price, 40963.21);
  assert.match(body.source, /Yahoo|備援/);
});

test("週六、平日國定假日也一樣；個股同理（#454）", async () => {
  for (const [codes, d] of [["2330", "20261205"], ["2317", HOLI]]) {
    const { body } = await call(codes, d);
    const q = body.quotes[0];
    assert.notEqual(q.price, 1234, `${codes} ${d}：不能用休市日的測試報價`);
    assert.equal(q.price, 1010);
  }
});

test("交易日的 MIS 報價照常使用（不誤傷）", async () => {
  const { body, hits } = await call("2454", TRADE);
  assert.equal(body.source, "證交所 MIS");
  assert.equal(body.quotes[0].price, 1234);
  assert.ok(!hits.some(u => u.includes("yahoo")), "不必問備援");
});

test("MIS 資料日期缺漏或不合法（例如 2026-02-30）：無法確認是交易日，保守丟掉改用備援（ChatGPT 審查 #463 P2）", async () => {
  for (const [codes, d] of [["2603", ""], ["2609", "20260230"], ["2615", "2026120"]]) {
    const { body } = await call(codes, d);
    assert.equal(body.quotes[0].price, 1010, `${codes} d=${JSON.stringify(d)}：要改用備援`);
  }
});

