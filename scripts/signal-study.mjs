// 訊號回測（選股條件的歷史勝率）：全市場上市櫃普通股過去每一次「技術條件／K 線組合成立」之後，
// 持有 5／10／20 個交易日的平均報酬、中位數、上漲機率，以及與同日成交量達 500 張之同池等權基準比較（含訊號股），寫進 learner/data/signal-study.json（看盤「選股 → 訊號回測」）。
// 計算在 learner/sigstudy.js（和網頁同一份，透過 scripts/_engine.mjs 載入）：
//   - 不偷看未來：每一天只拿到那天為止的 K 棒判斷；訊號日收盤後才知道 → 隔天開盤進場，第 n 根收盤出場
//   - 扣來回手續費 0.1425% × 2 與證交稅 0.3%；隔天一字漲停買不到、單日跳動超過 50%（未還原的減資／分割）不算
//   - 同一檔同一條件 5 根內重複成立只算一次；訊號日成交量不到 500 張不算；前 60 根暖機不出訊號
// 條件：learner/tools.js 的 COND（不含「策略訊號」，那些會讓全市場計算多好幾倍時間）用預設參數，加上 learner/analysis.js 的 KPAT（K 線組合）。
// 在 .github/workflows/market-scan.yml 裡、全市場日 K 更新之後執行：日 K 用 .cache/allk.json（最近約 260 個交易日）。
// 限制（網頁上也會寫）：只有約一年的資料、只有現在還在上市櫃的股票（倖存者偏差）。沒有日 K 快取或算不出樣本時保留舊檔。
// 輸出：{ updated, from, to, stocks, ns, cost, minN, defs: [{ id, group, side, name, desc, stats: { 5|10|20: { n, avg, med, p25, p75, win, exN, pairedAvg, benchAvg, ex, exWin, signalAudit, benchCov } | null }, hist: [10 格], recent: [[代號, 名稱, 訊號日, r5, r10, r20]] }] }
//   --dry  只印統計，不寫檔
// 結束碼：有算出結果是 0；沒有快取、算不出樣本或執行錯誤是 1（保留舊檔），workflow 靠它決定要不要 commit
import { readFile, writeFile, rename, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { engine } from "./_engine.mjs";
import { parseYahoo, adjOf } from "../api/_lib/kline.js";

const L = f => fileURLToPath(new URL(`../${f}`, import.meta.url));
const r5 = v => Math.round(v * 1e5) / 1e5;

// 條件清單：[{ id, group, side, name, desc, hit(D, I) }]；id 的 k: 開頭和 learner/watch.html 的 CSCANS 一樣
export function sigDefs(E = engine()) {
  const nm = C => (/\bN\b/.test(C[1]) ? E.condName(C[0]) : C[3] != null ? `${C[1]} ${C[3]}${C[2] === "天數" ? " 天" : ""}` : C[1]);
  return [...E.COND.filter(C => !C[0].startsWith("s:") && typeof C[4] === "function").map(C => ({ id: "c:" + C[0], group: "tech", side: null, name: nm(C), desc: "", hit: (D, I) => C[4](D, I, C[3]) })),
    ...E.KPAT.map(k => ({ id: "k:" + k.id, group: "kline", side: k.side, name: k.name, desc: k.desc, hit: D => k.hit(D) }))];
}
// 外部基準（#377）：TAIEX 用 Yahoo ^TWII 日 K（價格指數，不含息）；0050 用日 K 快取的原始價加除權息調整（還原價，含息）。
// 回傳 { taiex, etf, note }：taiex／etf 是 { 日期: [開, 收] }，抓不到的那個是 null（只少一個基準，不擋訊號回測）。fetchJson、adj 給測試換掉，不連網路
const yahooJson = async url => { const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
export async function extBench(H, { fetchJson = yahooJson, adj = adjOf } = {}) {
  const ds = Object.values(H?.s || {}).flatMap(s => (s?.b?.length ? [s.b[0].d, s.b.at(-1).d] : [])).sort(), note = {};
  if (!ds.length) return { taiex: null, etf: null, note: { taiex: "沒有日 K", etf: "沒有日 K" } };
  const sec = d => Math.floor(Date.parse(d + "T00:00:00Z") / 1000), ok = r => r && r.o > 0 && r.c > 0;
  let taiex = null, etf = null;
  try {
    const rows = parseYahoo(await fetchJson(`https://query1.finance.yahoo.com/v8/finance/chart/%5ETWII?period1=${sec(ds[0]) - 7 * 86400}&period2=${sec(ds.at(-1)) + 3 * 86400}&interval=1d`))?.rows || [];
    if (rows.length) taiex = Object.fromEntries(rows.filter(ok).map(r => [r.d, [r.o, r.c]])); else note.taiex = "Yahoo 沒有資料";
  } catch (e) { note.taiex = e.message; }
  try {
    const R = H?.s?.["0050"]?.b;
    if (R?.length) { const A = await adj("0050.TW", R, false, "0050", "上市"); etf = Object.fromEntries((A?.rows || []).filter(r => ok(r) && r.ac > 0).map(r => [r.d, [+(r.o * r.ac / r.c).toFixed(4), r.ac]])); if (!Object.keys(etf).length) { etf = null; note.etf = "還原價沒有資料"; } }
    else note.etf = "日 K 快取沒有 0050";
  } catch (e) { note.etf = e.message; }
  return { taiex, etf, note };
}
// H 是全市場快取 { date, s: { 代號: { n, b: [{ d, o, h, l, c, v（張） }] } } }；沒有任何樣本回傳 null
// ext：extBench 的結果（沒給就不算外部基準）
export function build(H, E = engine(), now = new Date(), ext = null) {
  const G = E.G, stocks = Object.entries(H?.s || {}).filter(([c, s]) => /^[1-9]\d{3}$/.test(c) && s?.b?.length > G.SIG_WARM).map(([c, s]) => ({ c, n: s.n || c, bars: s.b }));
  if (!stocks.length) return null;
  const X = ext && (ext.taiex || ext.etf) ? { taiex: ext.taiex || null, etf: ext.etf || null } : null;
  const defs = G.sigStudy(stocks, sigDefs(E), E.indicators, { includeEvents: false, ext: X }); if (!defs.some(x => x.stats[G.SIG_NS[0]]?.n)) return null;
  const days = stocks.flatMap(s => [s.bars[0].d, s.bars.at(-1).d]).sort();
  // extBench：每個外部基準的口徑與狀態（網頁照這裡寫說明；ok＝false 時那一欄顯示「—」並寫原因）
  const extInfo = ext ? { taiex: { ok: !!ext.taiex, basis: "TAIEX 價格指數（Yahoo ^TWII，不含息、不扣成本）", err: ext.note?.taiex || null }, etf: { ok: !!ext.etf, basis: "0050 還原價（含息、扣 ETF 來回成本）", cost: r5(G.SIG_ETF_COST), err: ext.note?.etf || null } } : null;
  return { updated: now.toISOString(), from: days[0], to: days.at(-1), stocks: stocks.length, ns: [...G.SIG_NS], cost: r5(G.SIG_COST), minN: G.SIG_MIN_N, ...(extInfo ? { ext: extInfo } : {}), defs };
}
// extFn：外部基準怎麼抓（測試換成假資料）；環境變數 SIG_EXT=0 時不抓（測試用 CLI 跑時不連網路）
export async function main({ cache = process.env.SIG_CACHE || L(".cache/allk.json"), out = L("learner/data/signal-study.json"), dry = process.argv.includes("--dry"), extFn = process.env.SIG_EXT === "0" ? null : extBench } = {}) {
  let H; try { H = JSON.parse(await readFile(cache, "utf8")); } catch { console.log("::warning::沒有全市場日 K 快取，訊號回測保留舊檔"); return null; }
  const ext = extFn ? await extFn(H) : null; if (ext && (ext.note?.taiex || ext.note?.etf)) console.log(`::warning::外部基準有缺：${JSON.stringify(ext.note)}`);
  const t = Date.now(), R = build(H, engine(), new Date(), ext); if (!R) { console.log("::warning::算不出任何訊號樣本，訊號回測保留舊檔"); return null; }
  const last = R.ns.at(-1), none = R.defs.filter(x => !x.stats[R.ns[0]]?.n).map(x => x.name);
  if (none.length) console.log(`::warning::這些條件全市場一筆樣本都沒有（條件可能在排程裡出錯，sigScan 會把錯誤當成不成立）：${none.join("、")}`);
  console.log(`訊號回測完成（${R.from}～${R.to}・${R.stocks} 檔・${Math.round((Date.now() - t) / 1000)} 秒）：`, R.defs.map(x => `${x.name} ${x.stats[last]?.n ?? 0} 筆`).join("、"));
  if (!dry) { const tmp = out + ".tmp"; try { await writeFile(tmp, JSON.stringify(R)); await rename(tmp, out); } catch (e) { await unlink(tmp).catch(() => {}); throw e; } } // 先寫暫存檔再換名，中斷時不會留下壞掉的 JSON
  return R;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().then(R => { if (!R) process.exitCode = 1; }, e => { console.log("::warning::訊號回測這次沒有更新：" + e.message); process.exitCode = 1; }); // 沒更新就非零結束：workflow 的 step 會顯示失敗、也不會 commit
