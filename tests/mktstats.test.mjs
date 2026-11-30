// 期貨三大法人淨未平倉（api/_lib/mktstats.js 的 parseFutRows）：固定假資料，不連期交所
// #393 FIN-01：期交所盤後還沒結算完成時，當天的列未平倉欄位全是 0（佔位），不能當成有效資料
import test from "node:test";
import assert from "node:assert/strict";
import { parseFutRows, csvRows } from "../api/_lib/mktstats.js";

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
