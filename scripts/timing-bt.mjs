// 大盤擇時長期回測：「加權站上 120 日均線才持有」「美國信用利差 4 週內沒擴大才持有」兩個規則，和一直持有比。
// 純計算（maPos、spreadPos、simulate…）給單元測試用假資料測；抓資料（loadAll）只在 probe-live 的 timing 模式跑，只讀、不寫檔。
// 不偷看未來：第 i 天收盤後算出的訊號，第 i+1 天收盤才成交，從第 i+2 天的漲跌開始算；美國數列只用日期早於當天的值。
// 規則與參數在 2024-09～2026-12 的資料上先選好；SPLIT 以前是當時沒看過的資料（樣本外）。
// 高收益債利差 FRED 只給近 3 年，更早的用替代指標（BAA10Y、HYG／IEI）；門檻只用和高收益債利差重疊的期間校準（空手天數比例相同），不看績效。
export const SPLIT = "2024-09-20", BUY = 0.001425 + 0.0005, SELL = 0.001425 + 0.001 + 0.0005; // 手續費、ETF 證交稅、單邊滑價 0.05%
const UA = { "User-Agent": "Mozilla/5.0" }, iso = ms => new Date(ms).toISOString().slice(0, 10);

// ---------- 抓資料 ----------
async function yahoo(sym) { // [{ d, c, ac（還原收盤） }]
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=820454400&period2=${Math.floor(Date.now() / 1000)}&interval=1d&events=div%2Csplits`, { headers: UA, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${sym} HTTP ${r.status}`);
  const x = (await r.json())?.chart?.result?.[0], q = x?.indicators?.quote?.[0], a = x?.indicators?.adjclose?.[0]?.adjclose, off = x?.meta?.gmtoffset ?? 0;
  const m = new Map(); (x?.timestamp || []).forEach((t, i) => { if (q.close[i] > 0) m.set(iso((t + off) * 1000), { c: q.close[i], ac: a?.[i] > 0 ? a[i] : q.close[i] }); });
  return [...m].map(([d, v]) => ({ d, ...v })).sort((p, n) => (p.d < n.d ? -1 : 1));
}
async function fred(id) { // [[日期, 值]]；錯誤訊息不帶網址（網址裡有金鑰）
  const key = (process.env.FRED_API_KEY || "").trim(); if (!key) throw new Error("沒有 FRED_API_KEY");
  const r = await fetch(`https://api.stlouisfed.org/fred/series/observations?series_id=${id}&api_key=${key}&file_type=json&observation_start=1996-01-01`, { headers: UA, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`FRED ${id} HTTP ${r.status}`);
  return ((await r.json()).observations || []).filter(o => o.value !== "." && Number.isFinite(+o.value)).map(o => [o.date, +o.value]);
}
export async function loadAll() {
  const names = ["twii", "etf", "hyg", "iei", "hy", "baa"], got = await Promise.allSettled([yahoo("^TWII"), yahoo("0050.TW"), yahoo("HYG"), yahoo("IEI"), fred("BAMLH0A0HYM2"), fred("BAA10Y")]);
  const out = { notes: [] }; got.forEach((g, i) => { if (g.status === "fulfilled" && g.value.length) out[names[i]] = g.value; else { out[names[i]] = null; out.notes.push(`${names[i]}：${g.reason?.message || "沒有資料"}`); } });
  return out;
}

// ---------- 訊號（1 持有、0 空手、null 資料不夠） ----------
export function maPos(C, n) { let s = 0; return C.map((c, i) => { s += c; if (i >= n) s -= C[i - n]; return i < n - 1 ? null : +(c > s / n); }); }
// 每個台股日期 → 信用利差 28 天的變化倍數（只用日期早於當天的值；最新值超過 14 天沒更新就當缺資料）
export function spreadChg(days, S, back = 28) {
  const out = []; let k = -1, j = -1;
  for (const d of days) {
    while (k + 1 < S.length && S[k + 1][0] < d) k++;
    if (k < 0 || Date.parse(d) - Date.parse(S[k][0]) > 14 * 864e5) { out.push(null); continue; }
    const lim = iso(Date.parse(S[k][0]) - back * 864e5); while (j + 1 < S.length && S[j + 1][0] <= lim) j++;
    out.push(j < 0 ? null : S[k][1] / S[j][1]);
  }
  return out;
}
export const spreadPos = (chg, th) => chg.map(v => (v == null ? null : +(v <= th)));
// 替代指標的門檻：讓重疊期間空手的比例和原本的規則一樣
export function matchTh(chg, ref) { const P = chg.map((v, i) => [v, ref[i]]).filter(([v, r]) => v != null && r != null); if (P.length < 100) return null;
  const hold = P.filter(([, r]) => r === 1).length / P.length, s = P.map(([v]) => v).sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil(hold * s.length) - 1))]; }

// ---------- 模擬 ----------
// px：標的價格；pos[i]：第 i 天收盤知道的訊號；lag：晚幾天成交。回傳 [{ d, r（淨報酬）, b（一直持有的報酬）, w }]
export function simulate(days, px, pos, lag = 1) {
  const out = []; let w = 0;
  for (let i = lag; i < days.length - 1; i++) {
    const s = pos[i - lag]; if (s == null && !out.length) continue;
    const t = s == null ? w : s, cost = t > w ? (t - w) * BUY : (w - t) * SELL; w = t;
    const b = px[i + 1] / px[i] - 1; out.push({ d: days[i + 1], r: (1 - cost) * (1 + w * b) - 1, b, w });
  }
  return out;
}
const mean = a => a.reduce((x, y) => x + y, 0) / a.length, sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };
export const sharpe = a => { const s = sd(a); return s > 0 ? mean(a) / s * Math.sqrt(245) : 0; };
export function stats(a) { let n = 1, pk = 1, dd = 0; for (const r of a) { n *= 1 + r; pk = Math.max(pk, n); dd = Math.min(dd, n / pk - 1); } return { total: n - 1, cagr: n ** (245 / a.length) - 1, sh: sharpe(a), dd }; }
// 區塊拔靴（每塊 60 天，保留趨勢）：夏普差、年化算術報酬差的 95% 區間
export function boot(R, times = 2000, len = 60, seed = 7) {
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, n = R.length, S = [], E = [];
  for (let t = 0; t < times; t++) { const x = [], y = []; while (x.length < n) { const j = Math.floor(rnd() * n); for (let l = 0; l < len && x.length < n; l++) { const q = R[(j + l) % n]; x.push(q.r); y.push(q.b); } } S.push(sharpe(x) - sharpe(y)); E.push((mean(x) - mean(y)) * 245); }
  const q = a => { a.sort((p, c) => p - c); return [a[Math.floor(times * 0.025)], a[Math.floor(times * 0.975)]]; }; return { sh: q(S), ex: q(E) };
}

// 台股單日漲跌超過 11% 是分割／除權沒還原：只留最後一次假跳空之後的資料（Yahoo 的 0050 在 2014-01-02 有約 −70% 的假跳空）
export const afterBreak = A => { let k = 0; A.forEach((x, i) => { if (i && Math.abs(x.ac / A[i - 1].ac - 1) > 0.11) k = i; }); return A.slice(k); };

// ---------- 報告 ----------
const p = x => `${(x * 100).toFixed(1)}%`, f2 = x => x.toFixed(2);
const line = (nm, R) => { if (R.length < 120) return `${nm}｜資料不足（${R.length} 天）`; const a = stats(R.map(x => x.r)), b = stats(R.map(x => x.b)); let to = 0; R.forEach((x, i) => { if (i && x.w !== R[i - 1].w) to++; });
  return `${nm}｜${R[0].d}～${R.at(-1).d}｜規則 年化${p(a.cagr)} 夏普${f2(a.sh)} 回撤${p(a.dd)}｜持有 年化${p(b.cagr)} 夏普${f2(b.sh)} 回撤${p(b.dd)}｜持倉${p(mean(R.map(x => x.w)))} 每年換手${(to / R.length * 245).toFixed(1)}次`; };
export function report(A, log = console.log) {
  for (const n of A.notes || []) log("抓不到", n);
  for (const k of ["twii", "etf", "hyg", "iei"]) if (A[k]) log(k, A[k].length, A[k][0].d, A[k].at(-1).d, "單日變動>11%：", A[k].filter((x, i) => i && Math.abs(x.ac / A[k][i - 1].ac - 1) > 0.11).map(x => x.d).join(",") || "無");
  for (const k of ["hy", "baa"]) if (A[k]) log(k, A[k].length, A[k][0][0], A[k].at(-1)[0]);
  if (!A.twii) return;
  const D = A.twii.map(x => x.d), C = A.twii.map(x => x.c), ratio = (() => { if (!A.hyg || !A.iei) return null; const m = new Map(A.iei.map(x => [x.d, x.ac])); return A.hyg.filter(x => m.has(x.d)).map(x => [x.d, m.get(x.d) / x.ac]); })(); // 公債／高收益債：變大＝信用變差，方向和利差一樣
  const sig = { MA120: maPos(C, 120) };
  if (A.hy) { const ref = sig["高收益利差"] = spreadPos(spreadChg(D, A.hy), 1.05);
    for (const [nm, S] of [["替代：BAA利差", A.baa], ["替代：HYG對公債", ratio]]) { if (!S) continue; const ch = spreadChg(D, S), th = matchTh(ch, ref); if (th == null) continue; const q = sig[nm] = spreadPos(ch, th), P = q.map((v, i) => [v, ref[i]]).filter(([a, b]) => a != null && b != null);
      log(`${nm} 門檻 ×${th.toFixed(4)}；重疊 ${P.length} 天，和高收益利差同方向 ${p(P.filter(([a, b]) => a === b).length / P.length)}，高收益利差空手時也空手 ${p(P.filter(([a, b]) => !a && !b).length / Math.max(1, P.filter(([, b]) => !b).length))}`); } }
  const etf = A.etf && new Map(afterBreak(A.etf).map(x => [x.d, x.ac]));
  const assets = [["加權指數（不含息）", D, C, D.map((_, i) => i)]]; if (etf) { const ix = D.map((_, i) => i).filter(i => etf.has(D[i])); assets.push(["0050 還原價（含息）", ix.map(i => D[i]), ix.map(i => etf.get(D[i])), ix]); }
  for (const [an, d, px, ix] of assets) {
    log(`\n===== ${an} =====`); const run = (s, lag) => simulate(d, px, ix.map(i => s[i]), lag);
    for (const k in sig) { const R = run(sig[k]), O = R.filter(x => x.d < SPLIT); log(line(`${k} 全期`, R)); log(line(`${k} 樣本外（${SPLIT} 以前）`, O));
      if (O.length > 500) { const b = boot(O); log(`   樣本外 規則－持有：夏普差 95% [${b.sh.map(f2)}]，年化算術差 95% [${b.ex.map(p)}]`);
        log("   延遲 1/2/3/5 天 樣本外夏普", [1, 2, 3, 5].map(l => f2(sharpe(run(sig[k], l).filter(x => x.d < SPLIT).map(x => x.r)))).join("／"));
        for (let y = 1995; y < 2030; y += 5) { const Y = O.filter(x => +x.d.slice(0, 4) >= y && +x.d.slice(0, 4) < y + 5); if (Y.length > 240) log("   " + line(`${y}-${y + 4}`, Y)); } }
      log("   逐年 規則/持有：", [...new Set(R.map(x => x.d.slice(0, 4)))].map(y => { const Y = R.filter(x => x.d.startsWith(y)); return `${y} ${(stats(Y.map(x => x.r)).total * 100).toFixed(0)}/${(stats(Y.map(x => x.b)).total * 100).toFixed(0)}`; }).join("  ")); }
    log("均線天數 樣本外 年化/夏普/回撤：", [60, 80, 90, 100, 110, 120, 130, 140, 150, 160, 180, 200, 240].map(n => { const s = stats(run(maPos(C, n)).filter(x => x.d < SPLIT && x.d >= "1998-06-01").map(x => x.r)); return `${n}:${p(s.cagr)}/${f2(s.sh)}/${p(s.dd)}`; }).join("  "));
  }
}
