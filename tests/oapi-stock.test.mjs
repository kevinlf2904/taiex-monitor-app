// /api/oapi?stock=：dir（董監事、經理人持股，t187ap11 每人一列）要回傳該公司全部列（董事長排在最前面，不能被「只留最後 24 筆」截掉）；
// 其他資料集仍只留最後 24 筆；上櫃版欄位名是英文也要能依代號篩出。全部 mock fetch，不連證交所、櫃買中心。
import test from "node:test";
import assert from "node:assert/strict";
import h from "../api/_lib/oapi.js";

const dirRows = (code, n) => Array.from({ length: n }, (_, i) => ({ 出表日期: "1151205", 資料年月: "11510", 公司代號: code, 公司名稱: "測試公司", 職稱: i === 0 ? "董事長" : i < 9 ? "董事" : "副總經理", 姓名: `人${i}`, "選任時持股 ": "1000", 目前持股: String(2000 + i), 設質股數: "0", 設質股數佔持股比例: "0%" }));
const bigRows = (code, n) => Array.from({ length: n }, (_, i) => ({ 出表日期: "1151205", 資料年月: "11510", 公司代號: code, 公司名稱: "測試公司", 大股東名稱: `大股東${i}` }));
const FIX = {
  "/opendata/t187ap11_L": [...dirRows("9101", 253), ...dirRows("9102", 3)],
  "/opendata/t187ap02_L": [...bigRows("9101", 30), ...bigRows("9102", 2)],
  "/mopsfin_t187ap02_O": [{ Date: "1151223", SecuritiesCompanyCode: "9201", CompanyName: "測試", 大股東名稱: "甲" }, { Date: "1151223", SecuritiesCompanyCode: "9202", CompanyName: "別家", 大股東名稱: "乙" }],
  "/mopsfin_t187ap11_O": [{ Date: "1151205", SecuritiesCompanyCode: "9201", CompanyName: "Test", Title: "Chairman", Name: "Wang", Shareholding: "1234567" }, ...Array.from({ length: 40 }, (_, i) => ({ Date: "1151205", SecuritiesCompanyCode: "9201", CompanyName: "Test", Title: "Director", Name: `P${i}`, Shareholding: "1" }))],
};
const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = async url => { const p = Object.keys(FIX).find(k => String(url).endsWith(k)); return { ok: true, status: 200, json: async () => (p ? FIX[p] : []) }; }; });
test.after(() => { globalThis.fetch = realFetch; });
const call = async query => { let body; await h({ query }, { setHeader() {}, status() { return { json(j) { body = j; } }; } }); return body; };

test("dir 回傳該公司全部列：253 列、董事長（第 1 列）仍在，不再只留最後 24 筆", async () => {
  const r = await call({ stock: "9101" }), dir = r.items.find(x => x.k === "dir");
  assert.equal(dir.rows.length, 253); assert.equal(dir.rows[0].職稱, "董事長"); assert.ok(dir.rows.every(x => x.公司代號 === "9101"), "只有這家公司的列");
  assert.ok(Object.keys(dir.rows[0]).includes("選任時持股 "), "欄位照真實回傳（上市「選任時持股 」尾端有空白）");
});
test("dir 以外仍只留最後 24 筆（big 30 列 → 24 列，是最後 24 筆）", async () => {
  const big = (await call({ stock: "9101" })).items.find(x => x.k === "big");
  assert.equal(big.rows.length, 24); assert.equal(big.rows[0].大股東名稱, "大股東6"); assert.equal(big.rows.at(-1).大股東名稱, "大股東29");
});
test("上櫃：英文欄位（SecuritiesCompanyCode）可依代號篩出，dir 同樣全部回傳", async () => {
  const dir = (await call({ stock: "9201" })).items.find(x => x.k === "dir");
  assert.equal(dir.src, "tpex"); assert.equal(dir.rows.length, 41); assert.equal(dir.rows[0].Title, "Chairman");
});
test("上櫃 t187ap02 真實欄位（Date／SecuritiesCompanyCode／CompanyName＋大股東名稱）可依代號篩出", async () => {
  const big = (await call({ stock: "9201" })).items.find(x => x.k === "big");
  assert.equal(big.src, "tpex"); assert.deepEqual(big.rows.map(r => r.大股東名稱), ["甲"]);
});
