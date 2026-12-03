// ETF 配息組成（FIN-07）：排程解析公開資訊觀測站公告（scripts/etf-divmix.mjs）、前端帶入比例（learner/divmix.js）、
// 帳本選填欄位（learner/ledger.js）與報稅彙整的二代健保判斷（learner/taxrpt.js）。假資料照 2026-12 實際網頁的格式縮短，不連網。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { rocIso, readPrev, parseList, parseDetail, isActual, keyOf, merge, KEEP_DAYS } from "../scripts/etf-divmix.mjs";

const ctx = {}; vm.createContext(ctx);
for (const f of ["ledger.js", "taxrpt.js", "divmix.js"]) vm.runInContext(readFileSync(new URL(`../learner/${f}`, import.meta.url), "utf8"), ctx);
const { KLLedger: LG, KLTaxRpt: T, KLDivMix: DM } = ctx, J = x => JSON.parse(JSON.stringify(x));

const row = (cls, d, seq, code, name, subj, comp, d1) => `<tr class='${cls}'><td nowrap>${d}</td><td>${seq}</td><td nowrap>${code}</td><td nowrap>${name}</td><td nowrap>指數股票型</td><td align='left'>${subj}</td><td nowrap>${comp}</td><td nowrap>元大證券投資信託(股)公司</td><td nowrap><button onclick="action='/mops/web/ajax_t108sb19';document.fm1.COMP.value='${comp}';document.fm1.DATE1.value='${d1}';document.fm1.SEQ_NO.value='${seq}';document.fm1.TYPEK.value='pub';document.fm1.SKIND.value='F';openWindow(this.form ,'');">詳細資料</button></td></tr>`;
const LIST = `<table class='hasBorder'><tr class='tblHead'><th>日期</th></tr>
${row("even", "115/10/01", 2, "0056", "高股息", "公告元大台灣高股息證券投資信託基金 115年09月30日收益分配評價結果。", "A00005", "20261001")}
${row("odd", "115/10/20", 2, "0056", "高股息", "公告元大台灣高股息證券投資信託基金115年09月30日收益分配決定做成日每受益權單位實際配發金額。", "A00005", "20261020")}
<tr class='even'><td>壞掉的列</td></tr></table>`;
const DETAIL = `<html><body><script>var x="收益平準金占比99 %";</script><table><tr><td>交易證券代號：0056 交易證券名稱：元大高股息</td></tr>
<tr><td>每受 益權單位實際配發金額為新臺幣1.72元。</td></tr><tr><td>（五）除息交易日 115年10月22日 （六）收益分配發放日 115年11月11日</td></tr>
<tr><td>（八）預估收益分配組成占比資訊 (1)股利所得占比 17.97 % (2)利息所得占比 0.00 % (3)收益平準金占比 0.00 % (4)已實現資本利得占比 82.03 % (5)其他所得占比 0.00 %</td></tr></table></body></html>`;

test("排程解析：民國日期、公告清單、實際配發公告明細（詞中間換行、script 裡的字不算）", () => {
  assert.deepEqual([rocIso("115/10/20"), rocIso("115年10月22日"), rocIso("1151022"), rocIso("115/13/01"), rocIso("abc")], ["2026-10-20", "2026-10-22", "2026-10-22", null, null]);
  // 不存在的日子回 null；閏年 2/29、月底照常（民國 113 = 2024 閏年，114 = 2025 平年）
  assert.deepEqual([rocIso("115/02/31"), rocIso("114/02/29"), rocIso("113/02/29"), rocIso("115/04/31"), rocIso("115/04/30"), rocIso("115/12/31"), rocIso("115/01/00")], [null, null, "2024-02-29", null, "2026-04-30", "2026-12-31", null]);
  const L = parseList(LIST);
  assert.equal(L.length, 2, "壞掉的列跳過");
  assert.deepEqual(J(L[1]), { ann: "2026-10-20", code: "0056", name: "高股息", subj: L[1].subj, comp: "A00005", date1: "20261020", seq: "2" });
  assert.deepEqual(L.map(isActual), [false, true], "只讀實際配發那則");
  assert.equal(keyOf(L[1]), "A00005-20261020-2");
  assert.deepEqual(J(parseDetail(DETAIL)), { code: "0056", per: 1.72, ex: "2026-10-22", pay: "2026-11-11", r: { d54: 17.97, i5a: 0, eq: 0, cap: 82.03, oth: 0 } });
  assert.equal(parseDetail(DETAIL.replace(/（八）[\s\S]*?<\/td>/, "</td>")).r, null, "沒有組成占比這段");
  assert.equal(parseDetail(DETAIL.replace("82.03", "182.03")).r, null, "占比不合理不收");
  assert.equal(parseDetail(DETAIL.replace("新臺幣1.72元", "美元0.5元")).per, null, "外幣計價不記金額");
  assert.equal(parseDetail(DETAIL.replace("新臺幣1.72元", "新台幣0.6元")).per, 0.6, "「新台幣」寫法也認得");
  assert.equal(parseDetail(DETAIL.replace("實際配發金額為新臺幣1.72元", "實際配發金額為每單位新台幣0.25元")).per, 0.25);
});

test("排程合併：新公告覆蓋同一次配息、超過保留天數刪掉、讀過的記下來不重抓", () => {
  const today = "2026-12-04", old = new Date(Date.parse(today) - (KEEP_DAYS + 5) * 864e5).toISOString().slice(0, 10);
  const prev = { items: { "0056": [{ code: "0056", ann: old, ex: old, pay: old, per: 1, r: { d54: 100, i5a: 0, eq: 0, cap: 0, oth: 0 } }] }, seen: { "A-old-1": old, "A-keep-1": "2026-07-17" } };
  const it = { code: "0056", ann: "2026-10-20", ex: "2026-10-22", pay: "2026-11-11", per: 1.72, r: { d54: 17.97, i5a: 0, eq: 0, cap: 82.03, oth: 0 } };
  const M = merge(prev, [{ key: "A00005-20261020-2", ann: "2026-10-20", item: it }, { key: "B-REIT-1", ann: "2026-11-01", item: null }], today);
  assert.deepEqual(J(M.items), { "0056": [it] }, "舊的刪掉");
  assert.deepEqual(Object.keys(M.seen), ["A-keep-1", "A00005-20261020-2", "B-REIT-1"], "沒有組成的也記成讀過");
  const M2 = merge({ items: M.items, seen: M.seen }, [{ key: "A00005-20261020-3", ann: "2026-10-20", item: { ...it, per: 1.8 } }], today);
  assert.equal(M2.items["0056"].length, 1); assert.equal(M2.items["0056"][0].per, 1.8, "同一次配息（公告日、除息日相同）用新的");
});

const DATA = { items: { "0056": [
  { code: "0056", ann: "2026-10-20", ex: "2026-10-22", pay: "2026-11-11", per: 1.72, r: { d54: 17.97, i5a: 0, eq: 0, cap: 82.03, oth: 0 } },
  { code: "0056", ann: "2026-07-17", ex: "2026-07-21", pay: null, per: 1, r: { d54: 40, i5a: 10, eq: 30, cap: 15, oth: 5 } }] } };

test("前端帶入：依入帳日找對應公告、拆金額不超過總額", () => {
  const h = DM.hint("0056", "2026-11-12", DATA);
  assert.equal(h.ann, "2026-10-20", "發放日前後 20 天內");
  assert.match(h.label, /股利 17\.97%、資本利得 82\.03%/);
  assert.equal(DM.hint("0056", "2026-08-10", DATA).ann, "2026-07-17", "沒有發放日：用除息日之後 120 天內最近的");
  assert.equal(DM.hint("0056", "2026-06-01", DATA), null, "除息之前不算");
  assert.equal(DM.hint("0050", "2026-11-12", DATA), null);
  assert.equal(DM.hint("0056", "", DATA), null);
  assert.deepEqual(J(DM.split(30000, h.ratios)), { d54: 5391, cap: 24609 });
  const s = DM.split(1001, { d54: 33.4, i5a: 33.4, eq: 33.4, cap: 0 }); assert.ok(Object.values(s).reduce((a, b) => a + b, 0) <= 1001, "四捨五入後合計不超過金額");
  assert.deepEqual(J(DM.split(0, h.ratios)), {});
});

const tx = (id, date, type, symbol, o = {}) => ({ v: 1, id, date, type, symbol, market: "tw", currency: "TWD", fee: 0, tax: 0, ...o });

test("帳本：配息組成是選填欄位，檢查負數與超過金額；沒填的交易資料形狀不變", () => {
  const b = tx("a", "2026-01-02", "dividend", "0056", { amount: 30000 });
  assert.equal("mix" in LG.checkTx(b).tx, false, "沒填就沒有這個欄位");
  assert.deepEqual(J(LG.checkTx({ ...b, mix: { d54: "12,000".replace(",", ""), eq: 15000, i5a: "" } }).tx.mix), { d54: 12000, eq: 15000 });
  assert.deepEqual(J(LG.checkTx({ ...b, mix: { d54: 40000 } }).errors.map(e => e.code)), ["mix_over"]);
  assert.deepEqual(J(LG.checkTx({ ...b, mix: { cap: -1 } }).errors.map(e => e.code)), ["invalid_mix"]);
  assert.deepEqual(J(LG.checkTx({ ...b, mix: [1] }).errors.map(e => e.code)), ["invalid_mix"]);
  assert.equal("mix" in LG.checkTx({ ...tx("s", "2026-01-02", "sell", "0056", { shares: 1, price: 30 }), mix: { d54: 1 } }).tx, false, "只有現金股息才收");
});

test("報稅彙整：有填組成時 54C／5A 各自滿 2 萬才算補充保費、免稅部分分開；ETF 沒填組成的列出來", () => {
  const TXS = [
    tx("a", "2025-01-02", "buy", "0056", { shares: 100000, price: 35, fee: 0 }),
    tx("b", "2025-04-10", "dividend", "0056", { amount: 30000, mix: { d54: 5391, cap: 24609 } }), // 整筆 3 萬，但股利所得只有 5,391：不用扣
    tx("c", "2025-07-10", "dividend", "0056", { amount: 50000, mix: { d54: 25000, i5a: 21000, eq: 4000 } }), // 54C、5A 各自滿 2 萬：兩項都扣
    tx("d", "2025-10-10", "dividend", "0056", { amount: 25000 }), // 沒填：照總額
  ];
  const L = LG.buildLedger(TXS, { method: "avg" }), R = T.build({ L, txs: TXS, year: 2025 });
  assert.deepEqual(J([R.tw.d54, R.tw.i5a, R.tw.exempt, R.tw.mixOther, R.tw.mixN]), [30391, 21000, 28609, 0, 2]);
  assert.deepEqual(J(R.nhiMiss), [{ symbol: "0056", date: "2025-07-10", amount: 50000, est: 971, mix: true }, { symbol: "0056", date: "2025-10-10", amount: 25000, est: 528 }], "25,000×2.11%＝528＋21,000×2.11%＝443");
  assert.deepEqual(J(R.noMix), ["0056"]);
  assert.match(T.toCSV(R), /股利所得 54C（有填組成的）,,,TWD,30391/);
  const R2 = T.build({ L: LG.buildLedger(TXS.slice(0, 3), { method: "avg" }), txs: TXS.slice(0, 3), year: 2025 });
  assert.deepEqual(J(R2.noMix), [], "都填了就不提醒");
});

test("FIN-07 資料檔：不存在當第一次跑，JSON 壞掉要丟錯、不能拿空資料覆寫", async () => {
  const dir = mkdtempSync(join(tmpdir(), "divmix-"));
  try {
    assert.equal(await readPrev(join(dir, "none.json")), null);
    const ok = join(dir, "ok.json"); writeFileSync(ok, JSON.stringify({ v: 1, items: {}, seen: { a: 1 } }));
    assert.deepEqual((await readPrev(ok)).seen, { a: 1 });
    const bad = join(dir, "bad.json"); writeFileSync(bad, "{\"v\":1,\"items\":");
    await assert.rejects(readPrev(bad), /不是正確的 JSON/);
    assert.equal(readFileSync(bad, "utf8"), "{\"v\":1,\"items\":"); // 舊檔原封不動
    await assert.rejects(readPrev(dir), e => e.code === "EISDIR"); // 其他讀檔錯誤也丟出
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
