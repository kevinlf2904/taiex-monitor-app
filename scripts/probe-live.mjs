// 線上網站即時性檢查：每隔幾秒打一次 /api/quote、/api/market、/api/futures，記錄資料來源、資料時間和現在差多少、回應時間。
// 用法：node scripts/probe-live.mjs [次數=12] [間隔秒=10]；次數填 ext 改成檢查外部資料源（Polymarket、FRED、MIS 槓桿 ETF）的原始回應。由 .github/workflows/probe-live.yml 手動或盤中排程執行（這個容器連不到線上網站）。
const SITE = (process.env.SITE_URL || "https://kline-school.vercel.app").replace(/\/$/, "");
const N = +process.argv[2] || 12, GAP = (+process.argv[3] || 10) * 1000, sleep = ms => new Promise(r => setTimeout(r, ms));
const tpe = ms => new Date(ms + 8 * 3600e3).toISOString().slice(11, 19);
async function hit(path) {
  const t0 = Date.now(); try { const r = await fetch(SITE + path, { headers: { "Cache-Control": "no-cache", "X-KL-Client": "2" }, signal: AbortSignal.timeout(25000) }); const j = await r.json().catch(() => null);
    return { ms: Date.now() - t0, status: r.status, age: r.headers.get("age"), cache: r.headers.get("x-vercel-cache"), j }; } catch (e) { return { ms: Date.now() - t0, err: e.message }; }
}
async function raw(url, n = 600) {
  const t0 = Date.now(); try { const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Accept: "*/*", Referer: "https://mis.twse.com.tw/stock/index.jsp" }, signal: AbortSignal.timeout(20000) }); const t = await r.text();
    console.log(`\n### ${url}\n${r.status} ${Date.now() - t0}ms ${t.length} bytes\n${t.slice(0, n)}`); return t; } catch (e) { console.log(`\n### ${url}\n錯誤 ${e.message}`); }
}
if (process.argv[2] === "txo") {
  // 臺指選擇權未平倉驗收（#372）：抓期交所「選擇權每日交易行情下載」CSV（Big5），印實際欄名、各交易時段／契約筆數，
  // 用 scripts/chipx.mjs 的 parseOptCsv／txoSummary 整理，再用另一份獨立寫的逐列解析與最大痛點窮舉核對（OI 合計、最大痛點、最大未平倉履約價）。只讀，不寫任何檔案
  const X = await import("./chipx.mjs"), twD = d => d.replace(/-/g, "/");
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  for (let i = 0, got = 0; i < 8 && got < 1; i++) {
    const d = new Date(Date.parse(today + "T00:00:00Z") - i * 864e5).toISOString().slice(0, 10); if ([0, 6].includes(new Date(d + "T00:00:00Z").getUTCDay())) continue;
    let text; try { const r = await fetch("https://www.taifex.com.tw/cht/3/optDataDown", { method: "POST", headers: { "User-Agent": "Mozilla/5.0", Accept: "text/csv,*/*", "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ down_type: "1", commodity_id: "TXO", commodity_id2: "", queryStartDate: twD(d), queryEndDate: twD(d) }), signal: AbortSignal.timeout(30000) });
      text = new TextDecoder("big5").decode(await r.arrayBuffer()); console.log(`\n### ${d} HTTP ${r.status} ${text.length} 字`); } catch (e) { console.log(d, "錯誤", e.message); continue; }
    const L = text.replace(/^\ufeff/, "").split(/\r?\n/).filter(l => l.trim()), sp = l => l.split(",").map(x => x.trim().replace(/^"|"$/g, "")), H = sp(L[0] || "");
    console.log("欄名", JSON.stringify(H)); console.log("前兩筆", JSON.stringify(L.slice(1, 3)));
    const rows = X.parseOptCsv(text); if (!rows.length) { console.log("parseOptCsv 0 筆（非交易日或欄名不符）"); continue; } got++;
    // 獨立核對：不用 parseOptCsv，直接照欄名位置逐列讀
    const ix = n => H.findIndex(h => h.includes(n)), iC = ix("契約"), iE = ix("到期月份"), iK = ix("履約價"), iP = ix("買賣權"), iO = ix("未沖銷"), iS = ix("交易時段");
    const cnt = {}; for (const l of L.slice(1)) { const r = sp(l), k = `${r[iC]}｜${r[iS] ?? "（無時段欄）"}`; cnt[k] = (cnt[k] || 0) + 1; }
    console.log("各契約｜交易時段筆數", JSON.stringify(cnt), "｜parseOptCsv 留下", rows.length, "筆，資料日", rows[0].d);
    const raw = L.slice(1).map(sp).filter(r => r[iC] === "TXO" && (iS < 0 || /一般/.test(r[iS]))).map(r => ({ exp: r[iE].replace(/\s/g, ""), k: +r[iK].replace(/,/g, ""), cp: /買/.test(r[iP]) ? "C" : "P", oi: +String(r[iO]).replace(/,/g, "") || 0 }));
    const S = X.txoSummary(rows, 99, 3);
    console.log("到期", S.map(x => `${x.exp}（${x.label}）`).join("、"));
    for (const E of S.slice(0, 2)) {
      const R = raw.filter(r => r.exp === E.exp && r.oi > 0), ks = [...new Set(R.map(r => r.k))].sort((a, b) => a - b);
      const pain = s => R.reduce((v, r) => v + r.oi * (r.cp === "C" ? Math.max(0, s - r.k) : Math.max(0, r.k - s)), 0), P = ks.map(k => [k, pain(k)]).sort((a, b) => a[1] - b[1]);
      const c = R.filter(r => r.cp === "C").reduce((s, r) => s + r.oi, 0), p = R.filter(r => r.cp === "P").reduce((s, r) => s + r.oi, 0), top = cp => R.filter(r => r.cp === cp).sort((a, b) => b.oi - a.oi)[0]?.k ?? null;
      console.log(`\n${E.exp} ${E.label}：履約價 ${ks.length} 檔（有 OI）`);
      console.log(`  程式：最大痛點 ${E.mp}｜買權 OI ${E.cOI}｜賣權 OI ${E.pOI}｜P/C ${E.pcr}%｜買權最大 ${E.cMax}｜賣權最大 ${E.pMax}`);
      console.log(`  獨立：最大痛點 ${P[0]?.[0]}｜買權 OI ${c}｜賣權 OI ${p}｜P/C ${c ? (p / c * 100).toFixed(2) : "—"}%｜買權最大 ${top("C")}｜賣權最大 ${top("P")}`);
      console.log(`  痛點最小的 5 個結算價（買方價值，點×口）：${P.slice(0, 5).map(([k, v]) => `${k}=${v}`).join("、")}`);
      const ok = P[0]?.[0] === E.mp && c === E.cOI && p === E.pOI && top("C") === E.cMax && top("P") === E.pMax;
      console.log(`  → ${ok ? "一致" : "不一致（請檢查）"}`);
    }
  }
  process.exit(0);
}
if (process.argv[2] === "extbench") {
  // 訊號回測外部基準驗收（#391）：用證交所 0050 原始日 K（和全市場日 K 快取同一種原始價）跑 scripts/signal-study.mjs 的 extBench（真的連 Yahoo ^TWII 與 adjOf），
  // 再和獨立來源核對：TAIEX 對證交所「發行量加權股價指數歷史資料」逐日開收盤；0050 還原收盤對 Yahoo adjclose 的逐日報酬與期間報酬，列出除權息日前後的原始價、還原因子、還原開盤。只讀，不寫任何檔案
  const K = await import("../api/_lib/kline.js"), S = await import("./signal-study.mjs");
  const J = async u => { const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" }, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`HTTP ${r.status}（${new URL(u).host}）`); return r.json(); };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const months = []; for (let i = 12; i >= 0; i--) { const t = new Date(); t.setUTCDate(1); t.setUTCMonth(t.getUTCMonth() - i); months.push([t.getUTCFullYear(), String(t.getUTCMonth() + 1).padStart(2, "0")]); }
  const raw = [], twii = new Map();
  for (const [y, m] of months) {
    try { const p = K.parseTwseStockDay(await J(`https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=${y}${m}01&stockNo=0050&response=json`)); if (p) raw.push(...p.rows); } catch (e) { console.log("0050 逐月失敗", y, m, e.message); } await wait(400);
    try { const p = K.parseTwseIndex(await J(`https://www.twse.com.tw/rwd/zh/TAIEX/MI_5MINS_HIST?date=${y}${m}01&response=json`)); for (const r of p?.rows || []) twii.set(r.d, [r.o, r.c]); } catch (e) { console.log("加權指數逐月失敗", y, m, e.message); } await wait(400);
  }
  raw.sort((a, b) => a.d.localeCompare(b.d)); console.log(`0050 原始日 K ${raw.length} 天（${raw[0]?.d}～${raw.at(-1)?.d}）；證交所加權指數 ${twii.size} 天`);
  const ext = await S.extBench({ s: { "0050": { n: "元大台灣50", b: raw } } }); console.log("extBench note", JSON.stringify(ext.note));
  const pc = v => (v * 100).toFixed(3) + "%";
  if (ext.taiex) { const ds = Object.keys(ext.taiex).filter(d => d >= raw[0].d), miss = [...twii.keys()].filter(d => d >= raw[0].d && !ext.taiex[d]), extra = ds.filter(d => !twii.has(d));
    const bad = ds.filter(d => twii.has(d)).map(d => [d, ext.taiex[d], twii.get(d)]).filter(([, a, b]) => Math.abs(a[0] / b[0] - 1) > 1e-4 || Math.abs(a[1] / b[1] - 1) > 1e-4);
    console.log(`\nTAIEX（Yahoo ^TWII）vs 證交所：共同 ${ds.length - extra.length} 天；Yahoo 缺 ${miss.length} 天 ${miss.slice(0, 10).join(",")}；Yahoo 多 ${extra.length} 天 ${extra.slice(0, 10).join(",")}；開或收差 >0.01% 的 ${bad.length} 天`);
    for (const [d, a, b] of bad.slice(0, 12)) console.log(`  ${d} Yahoo 開 ${a[0]} 收 ${a[1]}｜證交所 開 ${b[0]} 收 ${b[1]}`);
    const rc = new Map(raw.map(r => [r.d, r])); console.log("  最近 8 天：", ds.slice(-8).map(d => `${d} Yahoo ${ext.taiex[d].join("/")}｜證交所 ${twii.get(d)?.join("/") ?? "—"}｜0050 ${rc.get(d) ? rc.get(d).o + "/" + rc.get(d).c : "—"}`).join("；")); }
  if (ext.etf) {
    const p1 = Math.floor(Date.parse(raw[0].d) / 1000) - 86400, p2 = Math.floor(Date.now() / 1000), yj = await J(`https://query1.finance.yahoo.com/v8/finance/chart/0050.TW?period1=${p1}&period2=${p2}&interval=1d&events=div%2Csplit`), res = yj.chart.result[0];
    const YA = new Map(res.timestamp.map((t, i) => [new Date((t + (res.meta.gmtoffset ?? 28800)) * 1000).toISOString().slice(0, 10), res.indicators.adjclose?.[0]?.adjclose?.[i]]).filter(([, v]) => v > 0));
    const R = raw.filter(r => ext.etf[r.d]), f = r => ext.etf[r.d][1] / r.c, ev = [];
    for (let i = 1; i < R.length; i++) if (Math.abs(f(R[i]) / f(R[i - 1]) - 1) > 1e-3) ev.push(i);
    console.log(`\n0050 還原價：${R.length} 天；還原因子變動（除權息／分割）${ev.length} 次`);
    for (const i of ev) for (const r of R.slice(Math.max(0, i - 1), i + 1)) console.log(`  ${r.d} 原始 開 ${r.o} 收 ${r.c}｜還原 開 ${ext.etf[r.d][0]} 收 ${ext.etf[r.d][1]}｜因子 ${f(r).toFixed(5)}｜開盤換算檢查 ${(ext.etf[r.d][0] / r.o).toFixed(5)}`);
    const com = R.filter(r => YA.has(r.d)), dr = (a, i, g) => g(a[i]) / g(a[i - 1]) - 1;
    const diff = com.map((r, i) => i && [r.d, dr(com, i, x => ext.etf[x.d][1]), dr(com, i, x => YA.get(x.d))]).filter(x => x && Math.abs(x[1] - x[2]) > 0.005);
    const ret = g => g(com.at(-1)) / g(com[0]) - 1, rO = ret(x => ext.etf[x.d][1]), rY = ret(x => YA.get(x.d));
    console.log(`  對 Yahoo adjclose：共同 ${com.length} 天（${com[0]?.d}～${com.at(-1)?.d}）期間報酬 本專案 ${pc(rO)}｜Yahoo ${pc(rY)}｜差 ${((rO - rY) * 100).toFixed(3)} 個百分點；每日報酬差 >0.5% 的 ${diff.length} 天 ${diff.slice(0, 8).map(([d, a, b]) => `${d} ${pc(a)} vs ${pc(b)}`).join("；")}`);
  }
  // 手算幾個 5 日持有期間（和訊號同口徑：第 i+1 天開盤進、第 i+5 天收盤出；TAIEX 不扣成本、0050 扣 ETF 來回成本）
  const D = raw, cost = 0.001425 * 2 + 0.001, picks = [D.length - 7, D.length - 30, D.length - 120].filter(i => i > 0);
  for (const e of (ext.etf ? Object.keys(ext.etf) : []).filter((d, i, a) => i && Math.abs(ext.etf[d][1] / D.find(x => x.d === d).c / (ext.etf[a[i - 1]][1] / D.find(x => x.d === a[i - 1]).c) - 1) > 1e-3).slice(-1)) { const j = D.findIndex(x => x.d === e); if (j > 3) picks.push(j - 3); }
  console.log("\n手算 5 日期間（訊號日 → 進場開盤 → 出場收盤）：");
  for (const i of picks) { if (i + 5 >= D.length) continue; const a = D[i + 1].d, b = D[i + 5].d, T = ext.taiex, E = ext.etf;
    const t = T?.[a] && T?.[b] ? T[b][1] / T[a][0] - 1 : null, f = E?.[a] && E?.[b] ? E[b][1] / E[a][0] - 1 - cost : null, tw = twii.get(a) && twii.get(b) ? twii.get(b)[1] / twii.get(a)[0] - 1 : null;
    console.log(`  訊號日 ${D[i].d}：${a} 開 → ${b} 收｜TAIEX ${t == null ? "—" : pc(t)}（證交所 ${tw == null ? "—" : pc(tw)}）｜0050 扣成本 ${f == null ? "—" : pc(f)}（原始價不扣成本 ${pc(D[i + 5].c / D[i + 1].o - 1)}）`); }
  process.exit(0);
}
if (process.argv[2] === "adj") {
  // 還原股價驗收（B0-1）：近 3 年報酬，本專案的算法 vs. Yahoo adjclose（另一家獨立算的還原價）；目標差距 < 0.5 個百分點。
  // A＝Yahoo 價格＋Yahoo 事件（美股、官方資料失敗時的路線）；B＝原始價格（FinMind 免費的 TaiwanStockPrice，失敗改證交所／櫃買逐月）＋官方參考價＋Yahoo 分割（台股的正式路線）
  // 也列出 B 和 Yahoo 每天報酬差超過 1% 的日子（找兩邊對除權息、減資處理不同的地方）。FinMind 的還原股價要付費等級，所以不用。只讀，不寫任何東西
  const K = await import("../api/_lib/kline.js");
  const tk = (process.env.FINMIND_TOKEN || "").trim(), FH = tk ? { Authorization: `Bearer ${tk}` } : {};
  const J = async (u, h = {}) => { const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (compatible; kline-school-learner)", Accept: "application/json", ...h }, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`HTTP ${r.status}（${new URL(u).host}）${(await r.text().catch(() => "")).slice(0, 120)}`); return r.json(); };
  const now = Date.now(), from = new Date(now - 3 * 365.25 * 864e5).toISOString().slice(0, 10), to = new Date(now).toISOString().slice(0, 10);
  const pp = v => (v * 100).toFixed(2) + "%", ret = (a, k = "ac") => a[a.length - 1][k] / a[0][k] - 1, wait = ms => new Promise(r => setTimeout(r, ms));
  const rawOf = async (c, otc) => {
    try { const j = await J(`https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockPrice&data_id=${c}&start_date=${from}`, FH); const R = (j.data || []).filter(x => x.close > 0).map(x => ({ d: x.date, c: x.close })); if (R.length > 500) return { R, src: "FinMind 原始價" }; } catch (e) { console.log("FinMind 原始價失敗", e.message); }
    const R = []; for (let m = new Date(from.slice(0, 7) + "-01T00:00:00Z"); m <= new Date(now); m.setUTCMonth(m.getUTCMonth() + 1)) { const y = m.getUTCFullYear(), mm = String(m.getUTCMonth() + 1).padStart(2, "0");
      try { const p = otc ? K.parseTpex(await J(`https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code=${c}&date=${y}/${mm}/01&response=json`)) : K.parseTwseStockDay(await J(`https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=${y}${mm}01&stockNo=${c}&response=json`)); if (p) R.push(...p.rows.map(x => ({ d: x.d, c: x.c }))); } catch (e) { console.log("逐月失敗", y, mm, e.message); } await wait(350); }
    return { R: R.filter(x => x.d >= from).sort((a, b) => a.d.localeCompare(b.d)), src: otc ? "櫃買逐月" : "證交所逐月" };
  };
  for (const [c, otc] of [["0050", 0], ["0056", 0], ["2330", 0], ["2317", 0], ["2002", 0], ["8299", 1], ["6488", 1]]) {
    console.log(`\n### ${c}（${from}～${to}）`);
    try {
      const yj = await J(`https://query1.finance.yahoo.com/v8/finance/chart/${c}.${otc ? "TWO" : "TW"}?period1=${Math.floor(Date.parse(from) / 1000)}&period2=${Math.floor(now / 1000)}&interval=1d&events=div%2Csplit`);
      const yr = K.parseYahoo(yj).rows, yev = K.parseYahooEvents(yj) || [], res = yj.chart.result[0], adjc = res.indicators?.adjclose?.[0]?.adjclose || [];
      const YA = res.timestamp.map((t, i) => ({ d: new Date((t + (res.meta.gmtoffset ?? 28800)) * 1000).toISOString().slice(0, 10), ac: adjc[i] })).filter(x => x.ac > 0);
      const A = K.adjustRows(yr, yev, true), { R, src } = await rawOf(c, otc);
      let refs = []; for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) { const x = await K.officialRefs(c, y === +from.slice(0, 4) ? from : `${y}-01-01`, y === +to.slice(0, 4) ? to : `${y}-12-31`, !!otc); if (x == null) { console.log("官方參考價失敗", y); refs = null; break; } refs.push(...x); await wait(400); }
      console.log(`Yahoo 事件 ${yev.length}（分割 ${JSON.stringify(yev.filter(e => e.kind === "split"))}）；官方參考價 ${refs ? refs.length : "失敗"} 筆 ${JSON.stringify((refs || []).slice(0, 4).map(e => [e.d, e.why, +e.f.toFixed(4)]))}；原始價 ${src} ${R.length} 天`);
      const inf = K.inferSplits(R, yr); if (inf.length) console.log("由價格比值找到的分割", JSON.stringify(inf));
      const B = R.length && refs ? K.adjustRows(R, [...yev, ...inf.filter(e => !yev.some(x => x.kind === "split" && x.d === e.d)), ...refs], false) : null;
      if (c === "2002" && B) { const win = d => d >= "2024-07-19" && d <= "2024-07-31", YC = new Map(yr.map(x => [x.d, x.c])), YAm = new Map(YA.map(x => [x.d, x.ac]));
        console.log("  2002 颱風前後：", B.rows.filter(x => win(x.d)).map(x => `${x.d} 原始 ${x.c} 還原 ${x.ac}｜Yahoo ${YC.get(x.d) ?? "—"} adj ${YAm.get(x.d)?.toFixed(3) ?? "—"}`).join("；"), "｜Yahoo 列", yr.filter(x => win(x.d)).map(x => x.d).join(","), "｜Yahoo 事件", JSON.stringify(yev.filter(e => e.d >= "2024-07-01" && e.d <= "2024-08-31"))); }
      // 報酬只算三邊都有的日期（第一天到最後一天要一樣，不然 Yahoo 多一根今天的價格就會差很多）
      const has = (a, d) => a.some(x => x.d === d), common = YA.map(x => x.d).filter(d => has(A.rows, d) && (!B || has(B.rows, d))), d0 = common[0], d1 = common[common.length - 1];
      const cut = a => a.filter(x => x.d >= d0 && x.d <= d1 && common.includes(x.d)); console.log(`  比較期間 ${d0}～${d1}，共同 ${common.length} 天`);
      const rY = ret(cut(YA)), rA = ret(cut(A.rows)), rB = B ? ret(cut(B.rows)) : null;
      console.log(`報酬：Yahoo adjclose ${pp(rY)}｜A（Yahoo 事件）${pp(rA)} 差 ${((rA - rY) * 100).toFixed(2)} 個百分點 → ${Math.abs(rA - rY) < 0.005 ? "通過" : "未通過"}｜B（官方）${rB == null ? "—" : `${pp(rB)} 差 ${((rB - rY) * 100).toFixed(2)} 個百分點 → ${Math.abs(rB - rY) < 0.005 ? "通過" : "未通過"}`}｜原始價 ${R.length ? pp(ret(cut(R), "c")) : "—"}`);
      if (B) { const ym = new Map(YA.map((x, i) => [x.d, i ? x.ac / YA[i - 1].ac - 1 : null])); const bad = B.rows.map((x, i) => [x.d, i ? x.ac / B.rows[i - 1].ac - 1 : null]).filter(([d, r]) => r != null && ym.get(d) != null && Math.abs(r - ym.get(d)) > 0.01);
        console.log(`  B 和 Yahoo 每日報酬差 >1%：${bad.length} 天 ${bad.slice(0, 8).map(([d, r]) => `${d} ${pp(r)} vs ${pp(ym.get(d))}`).join("；")}；B 可疑日 ${JSON.stringify(B.suspect.slice(0, 5))}`); }
    } catch (e) { console.log("錯誤", e.message); }
  }
  process.exit(0);
}
if (process.argv[2] === "confai") {
  // 法說會重點：找台積電、鴻海最近的法說會簡報，AI 讀簡報（需要 GEMINI_API_KEY）
  const C = await import("../api/_lib/confai.js");
  const U = await import("../api/_lib/usconf.js");
  for (const c of ["NVDA", "AAPL"]) { try { const t0 = Date.now(), L = await U.usConfList(c); console.log(c, "8-K 2.02", L.length, "份", `${Date.now() - t0}ms`, JSON.stringify(L.slice(0, 2)));
    if (L[0] && process.env.GEMINI_API_KEY) { const t1 = Date.now(), v = await U.summarizeUs(c, L[0].file, c, process.env.GEMINI_API_KEY.trim(), Date.now() + 120000, C.parseConfSum); console.log(c, "AI", `${Date.now() - t1}ms`, JSON.stringify(v).slice(0, 900)); } } catch (e) { console.log(c, "失敗", e.message); } }
  for (const c of ["2330", "2317", "2454", "1216", "8299", "6488"]) { try { const t0 = Date.now(), L = await C.confList(c); console.log(c, "法說會", L.length, "次", `${Date.now() - t0}ms`, JSON.stringify(L.slice(0, 3)).slice(0, 600)); if (!["2330", "2317"].includes(c)) continue;
    const f = L.find(x => x.file); if (f && process.env.GEMINI_API_KEY) { const t0 = Date.now(), v = await C.summarizeConf(f.file, c, process.env.GEMINI_API_KEY.trim(), Date.now() + 120000); console.log(c, "AI", `${Date.now() - t0}ms`, JSON.stringify(v).slice(0, 900));
      const pv = C.prevConf(L, f, c); if (c === "2330" && pv) { const v2 = await C.summarizeConf(pv.file, c, process.env.GEMINI_API_KEY.trim(), Date.now() + 120000), t2 = Date.now(), cm = await C.compareConf(v, v2, c, process.env.GEMINI_API_KEY.trim()); console.log(c, "上一季", pv.file, "比較", `${Date.now() - t2}ms`, JSON.stringify(cm)); } } } catch (e) { console.log(c, "失敗", e.message); } }
  process.exit(0);
}
if (process.argv[2] === "conf2") {
  // 法說會找不到的原因：線上 /api/confai 的回應、觀測站用 co_id 單查一家公司（一年）可不可以
  const { parseConfRows } = await import("../api/_lib/confai.js");
  for (const c of ["2330", "2454", "2603", "3008", "1301", "2884", "8299", "6488", "3529"]) {
    const r = await hit(`/api/confai?code=${c}`); console.log("線上", c, r.status, r.ms + "ms", r.err || JSON.stringify(r.j).slice(0, 300)); }
  for (const body of ["encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=all&co_id=2454&year=115&month=", "encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=sii&co_id=2454&year=115&month=all", "encodeURIComponent=1&step=1&firstin=1&off=1&co_id=2454&year=115", "encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=otc&co_id=8299&year=115&month="]) {
    try { const t0 = Date.now(), h = await (await fetch("https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0" }, body, signal: AbortSignal.timeout(20000) })).text(), code = body.match(/co_id=(\d+)/)[1], L = parseConfRows(h, code);
      console.log("單查", body, `${Date.now() - t0}ms`, h.length, "列", L.length, JSON.stringify(L.slice(0, 4)).slice(0, 500), L.length ? "" : h.replace(/\s+/g, " ").slice(0, 300)); } catch (e) { console.log("單查失敗", body, e.message); } }
  process.exit(0);
}
if (process.argv[2] === "earnplus") {
  // 財報新功能的資料來源：FinMind 資產負債表科目名稱、觀測站法說會簡報檔、美股財測新聞
  const tok = (process.env.FINMIND_TOKEN || "").trim(), H = tok ? { Authorization: `Bearer ${tok}` } : {};
  try { const j = await (await fetch("https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockBalanceSheet&data_id=2330&start_date=2026-01-01", { headers: H })).json(), L = (j.data || []).filter(r => r.date === j.data.at(-1)?.date);
    console.log("FinMind 資產負債", j.data?.length, L.filter(r => /Inventor|Receivable|Contract|存貨|應收|合約/.test(r.type + r.origin_name)).map(r => `${r.type}｜${r.origin_name}｜${r.value}`).join("\n")); } catch (e) { console.log("FinMind 失敗", e.message); }
  for (const [y, m] of [[115, "09"], [115, "08"], [115, "07"]]) { try { const h = await (await fetch("https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0" }, body: `encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=sii&year=${y}&month=${m}` })).text();
    const i = h.indexOf("2330"); console.log("法說會", y, m, h.length, "表頭", (h.match(/<th[^>]*>[\s\S]*?<\/th>/gi) || []).map(x => x.replace(/<[^>]+>/g, "").trim()).filter(Boolean).slice(0, 14).join("|"), "\n2330 附近", i >= 0 ? h.slice(i - 100, i + 900).replace(/\s+/g, " ") : "沒有");
    const pdf = (h.match(/[\w]+\.pdf/gi) || [])[0]; if (pdf) for (const u of [`https://mopsov.twse.com.tw/nas/STR/${pdf}`, `https://mops.twse.com.tw/nas/STR/${pdf}`]) { try { const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0" } }); console.log("PDF", u, r.status, r.headers.get("content-type"), r.headers.get("content-length")); } catch (e) { console.log("PDF", u, e.message); } }
  } catch (e) { console.log("法說會失敗", e.message); } }
  for (const s of ["NVDA", "TSLA", "NFLX"]) { try { const t = await (await fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(s + " guidance when:30d")}&hl=en-US&gl=US&ceid=US:en`)).text(); console.log("財測新聞", s, (t.match(/<title>[^<]+<\/title>/g) || []).slice(1, 7).map(x => x.replace(/<\/?title>/g, "")).join(" ｜ ")); } catch (e) { console.log("財測新聞失敗", s, e.message); } }
  process.exit(0);
}
if (process.argv[2] === "levels") {
  // 今日市場位置燈號的價位推估回測（scripts/levels-bt.mjs）：先確認夜盤掛在哪一天，再比較各種算法；只讀資料，不寫檔
  const L = await import("./levels-bt.mjs"), A = await L.loadAll(), fd = Object.keys(A.fut).sort();
  console.log(`加權 ${A.tw.length} 天（${A.tw[0]?.d}～${A.tw.at(-1)?.d}）、費半 ${A.sox.length}、那指 ${A.ixic.length}、ADR ${A.tsm.length}、台指期 ${fd.length} 天（${fd[0]}～${fd.at(-1)}）`);
  const corr = D => { const P = D.filter(x => x.futChg != null), n = P.length, mx = P.reduce((s, x) => s + x.futChg, 0) / n, my = P.reduce((s, x) => s + (x.o - x.prev), 0) / n;
    let a = 0, b = 0, c = 0; for (const x of P) { a += (x.futChg - mx) * (x.o - x.prev - my); b += (x.futChg - mx) ** 2; c += (x.o - x.prev - my) ** 2; } return [n, a / Math.sqrt(b * c)]; };
  const opt = ["same", "prev"].map(k => [k, ...corr(L.buildDays(A, k))]).sort((x, y) => y[2] - x[2]);
  for (const [k, n, r] of opt) console.log(`夜盤掛在${k === "same" ? "所屬交易日" : "前一天"}：${n} 天有夜盤漲跌，和加權開盤跳空的相關係數 ${r.toFixed(3)}`);
  const D = L.buildDays(A, opt[0][0]), k = Math.floor(D.length * 0.6);
  console.log(`\n回測 ${D.length} 天：訓練期 ${D[0].d}～${D[k - 1].d}（${k} 天），測試期 ${D[k].d}～${D.at(-1).d}（${D.length - k} 天）`);
  console.log("欄位：天數｜分水嶺離收盤（點）｜離開盤（點）｜方向對（%）｜開盤那一邊收盤還在（%）｜收盤在支撐～壓力內（%）｜碰到壓力（%）｜碰到支撐（%）｜間距（點）");
  const K = L.prodK(D); console.log(`網頁用的倍數（全部 ${D.length} 天校準）：壓力 ${K.up.toFixed(3)}、支撐 ${K.dn.toFixed(3)} × 近 14 日平均波動`);
  for (const r of L.evalMethods(D)) for (const [t, s] of [["訓練", r.train], ["測試", r.test]]) if (s) console.log(`${t}｜${r.name}｜${s.n}｜${s.mae}｜${s.gapMae}｜${s.dir}｜${s.keep}｜${s.inBand}｜${s.hitP}｜${s.hitS}｜${s.band}`);
  process.exit(0);
}
if (process.argv[2] === "history") {
  // 每日歷史存檔（scripts/history.mjs）的來源檢查：最近一個交易日、約 1 年前、約 5 年前各一天，只印每段檔數與 2330 的內容，不寫檔
  const { doDay, isoTw, NEED, section, SOURCES } = await import("./history.mjs"); let bad = 0;
  for (const back of [1, 365, 1826]) for (let k = 0; k < 12; k++) {
    const d = isoTw(Date.now() - (back + k) * 864e5); if (new Date(d).getUTCDay() % 6 === 0) continue;
    const r = await doDay(d, { store: null, gap: 3000 }); if (r.state === "休市") continue;
    if (r.miss?.length || r.state === "連線失敗") bad++; console.log("==", d, r.state, "必要段落缺", r.miss?.join("、") || "無", "／", NEED.length);
    for (const s of ["px.twse", "margin.twse", "val.twse"]) { const x = await section(s, d); console.log("  ", s, "2330", JSON.stringify(x.rows?.["2330"] ?? x.why)); await sleep(3000); } break;
  }
  // 櫃買個股法人的原始格式（欄位名稱、第一列），確認 parseInstTpex 的位置
  { const { getJSON } = await import("../api/_lib/_tw.js"); let d = isoTw(Date.now() - 864e5); while (new Date(d).getUTCDay() % 6 === 0) d = isoTw(Date.parse(d) - 864e5);
    for (const u of SOURCES["inst.tpex"][0](d)) { try { const j = await getJSON(u, 30000), t = j.tables?.[0] || j; console.log("== inst.tpex", u.split("?")[0], j.date, t.date, "欄", t.fields?.length, JSON.stringify(t.fields), "列", t.data?.length ?? j.aaData?.length, JSON.stringify((t.data || j.aaData)?.[0])); } catch (e) { console.log("== inst.tpex", u.split("?")[0], e.message); } await sleep(3000); } }
  console.log(bad ? `有 ${bad} 天不齊` : "三天都齊全", Object.keys(SOURCES).length, "段"); process.exit(0);
}
if (process.argv[2] === "fred") {
  // 總經數據排程（scripts/macro.mjs）同一套：FRED 官方介面＋CSV，看幾個數列拿得到、拿不到的原因（不印金鑰）
  const { buildMacro } = await import("../api/_lib/macro.js"), t0 = Date.now(), j = await buildMacro();
  console.log("FRED", j.ok ? "成功" : "失敗", `${Date.now() - t0}ms`, "數列", j.series?.length ?? 0, "拿不到", (j.notes || []).length, j.error ? j.error.slice(0, 600) : (j.notes || []).slice(0, 5).join("；"));
  process.exit(0);
}
if (process.argv[2] === "yt") {
  // YouTube：搜尋頻道、用 @帳號找頻道、讀影片 RSS（Podcast 觀點的 YouTube 來源）
  const P = await import("../api/_lib/podcast.js");
  for (const q of ["M觀點", "柴鼠兄弟", "Mr.Market市場先生", "老王愛說笑"]) { try { const L = await P.ytSearch(q); console.log("搜尋", q, "→", L.slice(0, 3).map(x => `${x.name}｜${x.id}`).join("、") || "（沒有）"); } catch (e) { console.log("搜尋", q, "錯誤", e.message); } }
  try { const ch = await P.ytChannel("@Gooaye"); console.log("@Gooaye →", JSON.stringify(ch)); if (ch) { const t = await (await fetch(ch.feed)).text(), R = P.parseRss(t, 5); console.log("RSS", R.show.name, R.eps.length, "支", JSON.stringify(R.eps.slice(0, 2).map(e => [e.title, e.date, e.video, e.desc.slice(0, 60)]))); } } catch (e) { console.log("@Gooaye 錯誤", e.message); }
  process.exit(0);
}
if (process.argv[2] === "jk") {
  // 日股、韓股：用網站同一套 Yahoo 報價、日 K（產業地圖裡 6981.T、005930.KS 這種代號）
  const { yahooQuote } = await import("../api/_lib/_yahoo.js");
  for (const c of ["6981.T", "8035.T", "005930.KS", "000660.KS", "000990.KS"]) { try { const q = await yahooQuote(c); console.log(c, q.name, q.market, q.currency, q.price, q.chgPct + "%", q.date, q.time, q.session?.state, q.session?.open, q.session?.close); } catch (e) { console.log(c, "錯誤", e.message); } }
  const k = await hit("/api/kline?code=6981.T&months=3"); console.log("網站 /api/kline 6981.T", k.status, k.j?.ok, k.j?.data?.length, k.j?.error || "");
  const q = await hit("/api/quote?codes=6981.T,005930.KS"); console.log("網站 /api/quote", q.status, JSON.stringify(q.j?.quotes?.map(x => [x.code, x.price, x.chgPct]) || q.j).slice(0, 300));
  process.exit(0);
}
if (process.argv[2] === "taifexdl") {
  // 期交所「前 30 個交易日期貨每筆成交資料」：看下載頁的連結、壓縮檔大小、CSV 欄位與台指期（TX）的日期時間寫法（夜盤怎麼標日期）
  const { execFileSync } = await import("node:child_process"), { writeFileSync } = await import("node:fs"), os = await import("node:os");
  const page = await fetch("https://www.taifex.com.tw/cht/3/dlFutPrevious30DataView", { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) }).then(r => r.text()).catch(e => "ERR " + e.message);
  const links = [...new Set([...page.matchAll(/(?:https?:\/\/[^"' ]*|\/file[^"' ]*)Daily_\d{4}_\d{2}_\d{2}[^"' ]*\.zip/gi)].map(m => m[0].startsWith("/") ? "https://www.taifex.com.tw" + m[0] : m[0]))];
  console.log("下載頁", page.length, "bytes；zip 連結", links.length, links.slice(0, 4).join("  "), "…", links.slice(-2).join("  "));
  const csv = links.filter(u => /CSV/i.test(u)); let pick = (csv.length ? csv : links).sort().reverse()[0];
  if (!pick) { // 下載頁抓不到連結：直接試最近幾天的固定網址
    console.log(page.slice(0, 300));
    for (let i = 1; i < 8 && !pick; i++) { const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10).replace(/-/g, "_");
      for (const dir of ["DailydownloadCSV", "Dailydownload"]) { const u = `https://www.taifex.com.tw/file/taifex/Dailydownload/${dir}/Daily_${d}.zip`; const r = await fetch(u, { method: "HEAD", headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) }).catch(e => ({ status: e.message, headers: new Map() }));
        console.log("試", u, r.status, r.headers.get?.("content-type"), r.headers.get?.("content-length")); if (r.status === 200 && !/html/i.test(r.headers.get("content-type") || "")) { pick = u; break; } } }
  }
  if (!pick) process.exit(0);
  const t0 = Date.now(), buf = Buffer.from(await (await fetch(pick, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(60000) })).arrayBuffer()), f = os.tmpdir() + "/d.zip"; writeFileSync(f, buf);
  console.log("下載", pick, buf.length, "bytes", Date.now() - t0, "ms"); console.log(execFileSync("unzip", ["-l", f]).toString());
  const raw = execFileSync("unzip", ["-p", f], { maxBuffer: 1 << 30 }), txt = new TextDecoder("big5").decode(raw), L = txt.split(/\r?\n/);
  console.log("行數", L.length); console.log(L.slice(0, 4).join("\n"));
  const tx = L.filter(l => /^\s*\d{8}\s*,\s*TX\s*,/.test(l)); console.log("TX 行數", tx.length);
  const show = re => console.log(re.toString(), "\n" + tx.filter(l => re.test(l)).slice(0, 3).join("\n"));
  show(/,\s*0845\d\d\s*,|,\s*84[5-9]\d\d\s*,/); show(/,\s*1500\d\d\s*,/); show(/,\s*0000\d\d\s*,/); show(/,\s*0459\d\d\s*,/); show(/,\s*1344\d\d\s*,/);
  const mon = {}; tx.forEach(l => { const c = l.split(","); const k = c[2].trim(); mon[k] = (mon[k] || 0) + 1; }); console.log("到期月份分佈", JSON.stringify(mon));
  const dates = {}; tx.forEach(l => { const k = l.split(",")[0].trim(); dates[k] = (dates[k] || 0) + 1; }); console.log("日期分佈", JSON.stringify(dates));
  process.exit(0);
}
if (process.argv[2] === "usearn") {
  // 美股財報行事曆：Finnhub /calendar/earnings（要 FINNHUB_API_KEY，只印有沒有、筆數與一筆範例）與 Nasdaq 公開行事曆（不用金鑰）
  const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), key = (process.env.FINNHUB_API_KEY || "").trim();
  console.log("FINNHUB_API_KEY", key ? "有" : "沒有");
  if (key) { try { const r = await fetch(`https://finnhub.io/api/v1/calendar/earnings?from=${d(-14)}&to=${d(14)}`, { headers: { "X-Finnhub-Token": key }, signal: AbortSignal.timeout(20000) }); const j = await r.json().catch(() => null), L = j?.earningsCalendar || [];
    console.log("Finnhub", r.status, "筆數", L.length, "有實際 EPS", L.filter(x => x.epsActual != null).length, "範例", JSON.stringify(L.find(x => ["NFLX", "TSLA", "TSM", "JPM", "AAPL", "MSFT"].includes(x.symbol)) || L[0])); } catch (e) { console.log("Finnhub 失敗", e.message); } }
  for (const day of [d(-3), d(-2), d(-1), d(1), d(2)]) { try { const r = await fetch(`https://api.nasdaq.com/api/calendar/earnings?date=${day}`, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" }, signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => null), L = j?.data?.rows || []; console.log("Nasdaq", day, r.status, "筆數", L.length, "欄位", L[0] ? Object.keys(L[0]).join(",") : "", "範例", JSON.stringify(L[0] || j?.status || null).slice(0, 400)); } catch (e) { console.log("Nasdaq 失敗", day, e.message); } }
  process.exit(0);
}
if (process.argv[2] === "earn") {
  // 情報局「財報」：用真的證交所、櫃買資料跑 /api/oapi?earn=1 的合併邏輯，印出欄位有沒有對上
  const { rowsOf, earnRows } = await import("../api/_lib/oapi.js"), get = (s, p) => rowsOf(s, p).catch(e => (console.log("失敗", s, p, e.message), []));
  const [revL, revO, epsL, epsO, pmL, pmO] = await Promise.all([get("twse", "/opendata/t187ap05_L"), get("tpex", "/mopsfin_t187ap05_O"), get("twse", "/opendata/t187ap14_L"), get("tpex", "/mopsfin_t187ap14_O"), get("twse", "/opendata/t187ap17_L"), get("tpex", "/mopsfin_187ap17_O")]);
  const E = earnRows({ revL, revO, epsL, epsO, pmL, pmO }), n = i => E.rows.filter(r => r[i] != null).length;
  console.log("ym", E.ym, "yq", E.yq, "rows", E.rows.length, "上市", E.rows.filter(r => r[3] === "上市").length, "上櫃", E.rows.filter(r => r[3] === "上櫃").length);
  console.log("有值的筆數：營收", n(4), "年增", n(6), "EPS", n(8), "淨利", n(10), "毛利率", n(11), "營益率", n(12), "淨利率", n(13), "產業", E.rows.filter(r => r[2]).length);
  for (const c of ["2330", "2317", "1101", "6488", "3105"]) console.log(JSON.stringify(E.rows.find(r => r[0] === c)));
  console.log("JSON 大小", JSON.stringify(E).length);
  process.exit(0);
}
if (process.argv[2] === "oapi") {
  // 證交所、櫃買中心 OpenAPI：列出 swagger 裡所有 GET 資料集（分類、名稱），逐一抓一次，印筆數與第一筆的欄位、範例值（截短）
  for (const [nm, base, sw] of [["證交所", "https://openapi.twse.com.tw/v1", "https://openapi.twse.com.tw/v1/swagger.json"], ["櫃買", "https://www.tpex.org.tw/openapi/v1", "https://www.tpex.org.tw/openapi/swagger.json"]]) {
    let S; try { S = await (await fetch(sw, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(30000) })).json(); } catch (e) { console.log(nm, "swagger 失敗", e.message); continue; }
    const paths = Object.entries(S.paths || {}).filter(([, v]) => v.get).map(([k, v]) => [k, (v.get.tags || []).join("/"), v.get.summary || ""]);
    console.log(`\n######## ${nm} ${paths.length} 個資料集`);
    let i = 0; const out = new Array(paths.length);
    await Promise.all(Array.from({ length: 6 }, async () => { while (i < paths.length) { const k = i++, [p, tag, sum] = paths[k];
      try { const r = await fetch(base + p, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" }, signal: AbortSignal.timeout(30000) }); const j = await r.json().catch(() => null);
        const rows = Array.isArray(j) ? j : []; out[k] = `${p}｜${tag}｜${sum}｜${r.status}｜${rows.length} 筆｜${rows[0] ? Object.entries(rows[0]).map(([a, b]) => `${a}=${String(b).slice(0, 14)}`).join("; ").slice(0, 420) : JSON.stringify(j)?.slice(0, 80)}`; }
      catch (e) { out[k] = `${p}｜${tag}｜${sum}｜錯誤 ${e.message}`; } } }));
    out.forEach(x => console.log(x));
  }
  process.exit(0);
}
if (process.argv[2] === "mops") {
  // 公開資訊觀測站上櫃月營收彙總（過去月份的 HTML 表）：看抓不抓得到、表格長怎樣，給櫃買「產業營收」補歷史用
  for (const u of ["https://mopsov.twse.com.tw/nas/t21/otc/t21sc03_115_8_0.html", "https://mops.twse.com.tw/nas/t21/otc/t21sc03_115_8_0.html", "https://mopsov.twse.com.tw/nas/t21/otc/t21sc03_114_9_0.html"]) {
    try { const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(30000) }); const b = Buffer.from(await r.arrayBuffer()); const t = new TextDecoder(/big5/i.test(r.headers.get("content-type") || "") ? "big5" : "utf-8").decode(b);
      const i = t.indexOf("公司代號"); console.log(`\n### ${u} ${r.status} ${r.headers.get("content-type")} ${b.length} bytes\n${t.slice(0, 300)}\n…\n${t.slice(Math.max(0, i - 600), i + 2500).replace(/\s+/g, " ")}`); } catch (e) { console.log(u, "錯誤", e.message); } }
  process.exit(0);
}
if (process.argv[2] === "divmixrun") {
  // FIN-07：用排程本身的程式（scripts/etf-divmix.mjs）以 --dump 跑一次：全部清單 1 個請求＋前 3 則明細，只印解析結果、不寫檔
  const { main } = await import("./etf-divmix.mjs"); await main({ dump: true }); process.exit(0);
}
if (process.argv[2] === "divmix") {
  // FIN-07（scripts/etf-divmix.mjs 的資料源）：(1) 不指定代號查分配收益公告，看回傳多少、日期範圍；(2) 0056 最近兩則公告的詳細資料（看有沒有股利所得／平準金組成）。唯讀，共 4 個請求，間隔 3 秒
  const base = "https://mopsov.twse.com.tw/mops/web/", H = { "User-Agent": "Mozilla/5.0", Referer: base + "t108sb30", "Content-Type": "application/x-www-form-urlencoded" };
  const post = async (path, body) => { await sleep(3000); const r = await fetch(base + path, { method: "POST", headers: H, body: new URLSearchParams(body), signal: AbortSignal.timeout(40000) }); return { st: r.status, t: await r.text() }; };
  const rowsOf = t => [...t.matchAll(/<tr class='(?:even|odd)'>([\s\S]*?)<\/tr>/g)].map(m => ({ cells: [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => c[1].replace(/<[^>]+>/g, "").trim()), btn: (m[1].match(/COMP\.value='(\w+)'.*?DATE1\.value='(\d+)'.*?SEQ_NO\.value='(\d+)'/) || []).slice(1) }));
  const all = await post("ajax_t108sb30", { encodeURIComponent: "1", step: "1", firstin: "1", off: "1", announcementType: "1", queryRange: "", commodityType: "" });
  const A = rowsOf(all.t); console.log(`### 全部 ${all.st} ${all.t.length} chars ${A.length} 列；前 3 列：${JSON.stringify(A.slice(0, 3).map(r => r.cells.slice(0, 6)))}；最後：${JSON.stringify(A.slice(-2).map(r => r.cells.slice(0, 6)))}`);
  const one = await post("ajax_t108sb30", { encodeURIComponent: "1", step: "1", firstin: "1", off: "1", announcementType: "1", queryRange: "1", tra_co_id: "0056", commodityType: "" });
  const R = rowsOf(one.t).filter(r => r.btn.length === 3); console.log(`### 0056 ${R.length} 列，最後 4 列主旨：${JSON.stringify(R.slice(-4).map(r => [r.cells[0], r.cells[5]]))}`);
  for (const r of R.slice(-2)) { const [COMP, DATE1, SEQ_NO] = r.btn; const d = await post("ajax_t108sb19", { step: "2", firstin: "1", colorchg: "1", TYPEK: "pub", SKIND: "F", COMP, DATE1, SEQ_NO });
    console.log(`\n### 詳細 ${DATE1} ${SEQ_NO} → ${d.st} ${d.t.length} chars\n${d.t.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").slice(0, 5000)}`); }
  process.exit(0);
}
if (process.argv[2] === "mispz") {
  // #380：MIS 快照的 z（最近成交價）是 "-" 時，pz 是什麼？每 3 秒抓 20 次，印出 z、pz、tv（這一筆量）、v（累積量）、t（時間）、a／b（五檔第一價）；另抓富果報價的 lastPrice 對照
  const codes = ["2330", "2317", "2454", "0050", "2603", "2881"], key = (process.env.FUGLE_API_KEY || "").trim();
  let ck = ""; try { const r = await fetch("https://mis.twse.com.tw/stock/index.jsp", { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) }); ck = (r.headers.get("set-cookie") || "").split(";")[0]; } catch {}
  for (let k = 0; k < 20; k++) {
    try { const r = await fetch(`https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${codes.map(c => `tse_${c}.tw`).join("|")}&json=1&delay=0&_=${Date.now()}`, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://mis.twse.com.tw/stock/index.jsp", Cookie: ck }, signal: AbortSignal.timeout(10000) }); const j = await r.json();
      console.log(tpe(Date.now()), (j.msgArray || []).map(m => `${m.c} z=${m.z} pz=${m.pz} tv=${m.tv} v=${m.v} t=${m.t} a1=${String(m.a || "").split("_")[0]} b1=${String(m.b || "").split("_")[0]}`).join(" | ")); } catch (e) { console.log("MIS 錯誤", e.message); }
    if (key && k % 5 === 0) for (const c of codes.slice(0, 2)) { try { const q = await (await fetch(`https://api.fugle.tw/marketdata/v1.0/stock/intraday/quote/${c}`, { headers: { "X-API-KEY": key }, signal: AbortSignal.timeout(10000) })).json(); console.log("  富果", c, "lastPrice", q.lastPrice, "lastTrade", JSON.stringify(q.lastTrade)?.slice(0, 120), "total.tradeVolume", q.total?.tradeVolume); } catch (e) { console.log("  富果錯誤", e.message); } }
    await sleep(3000);
  }
  process.exit(0);
}
if (process.argv[2] === "auction") {
  // #376：開盤集合競價量在各來源的口徑。富果當日 1 分 K 09:00 那根、富果成交明細最早幾筆、富果報價累積量、富果歷史 5 分 K、Yahoo 5 分 K 的 09:00 那根，和日 K 成交量對照（只印數字）
  const Y = await import("../api/_lib/_yahoo.js"), key = (process.env.FUGLE_API_KEY || "").trim(), H = { "X-API-KEY": key }, F = "https://api.fugle.tw/marketdata/v1.0/stock";
  const gj = async (label, url, h = {}) => { try { const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json", ...h }, signal: AbortSignal.timeout(20000) }); const j = await r.json().catch(() => null); console.log(`${label} → HTTP ${r.status}`); return r.ok ? j : null; } catch (e) { console.log(`${label} → 錯誤 ${e.message}`); return null; } };
  const day = a => { const m = new Map(); for (const b of a) { const k = b.d; m.set(k, (m.get(k) || 0) + b.v); } return m; };
  for (const c of ["2330", "2317", "2603"]) {
    console.log(`\n===== ${c}`);
    if (key) {
      const q = await gj("富果報價", `${F}/intraday/quote/${c}`, H); if (q) console.log("date", q.date, "total", JSON.stringify(q.total), "openTime", q.openTime, "lastTrial", JSON.stringify(q.lastTrial)?.slice(0, 200));
      const k1 = await gj("富果當日 1 分 K", `${F}/intraday/candles/${c}?timeframe=1`, H); if (k1?.data) { const L = k1.data; console.log("date", k1.date, "根數", L.length, "前 3 根", JSON.stringify(L.slice(0, 3).map(x => [x.date.slice(11, 16), x.volume])), "最後 2 根", JSON.stringify(L.slice(-2).map(x => [x.date.slice(11, 16), x.volume])), "合計", L.reduce((s, x) => s + (x.volume || 0), 0)); }
      const tr = await gj("富果成交明細", `${F}/intraday/trades/${c}?limit=500`, H); if (tr?.data) { const L = [...tr.data].sort((a, b) => a.time - b.time); console.log("筆數", L.length, "最早 4 筆", JSON.stringify(L.slice(0, 4).map(x => [new Date(x.time / 1000 + 8 * 3600e3).toISOString().slice(11, 19), x.size, x.volume, x.serial]))); }
      const to = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), from = new Date(Date.now() - 50 * 864e5 + 8 * 3600e3).toISOString().slice(0, 10);
      for (const tf of ["5", "D"]) { const h = await gj(`富果歷史 ${tf}`, `${F}/historical/candles/${c}?from=${from}&to=${to}&timeframe=${tf}&fields=open,high,low,close,volume`, H);
        if (h?.data) { const L = h.data.map(x => ({ d: String(x.date).slice(0, 10), t: String(x.date).slice(11, 16), v: x.volume })); const D = [...new Set(L.map(x => x.d))].sort(); console.log(`富果歷史 ${tf}：${L.length} 筆、${D.length} 天（${D[0]}～${D.at(-1)}）`, tf === "5" ? `最近 3 天 09:00 那根量 ${JSON.stringify(D.slice(-3).map(d => [d, L.find(x => x.d === d && x.t === "09:00")?.v, L.find(x => x.d === d && x.t === "13:30")?.v ?? L.filter(x => x.d === d).at(-1)?.t]))} 每日合計 ${JSON.stringify(D.slice(-3).map(d => [d, L.filter(x => x.d === d).reduce((s, x) => s + x.v, 0)]))}` : `最近 3 天 ${JSON.stringify(L.slice(-3).map(x => [x.d, x.v]))}`); } }
    } else console.log("沒有 FUGLE_API_KEY");
    try { const p2 = Date.now() / 1000, P = await Y.yahooBars(`${c}.TW`, 5, { period1: p2 - 20 * 86400, period2: p2 }); const L = P?.bars || [], D = [...new Set(L.map(x => x.d))].sort(), S = day(L);
      console.log(`Yahoo 5 分 K：${L.length} 筆、${D.length} 天`, "最近 3 天 09:00/09:05 量與每日合計", JSON.stringify(D.slice(-3).map(d => [d, L.find(x => x.d === d && x.t === "09:00")?.v, L.find(x => x.d === d && x.t === "09:05")?.v, L.filter(x => x.d === d).at(-1)?.t, S.get(d)]))); } catch (e) { console.log("Yahoo 5 分 K 錯誤", e.message); }
    try { const p2 = Date.now() / 1000, P = await Y.yahooBars(`${c}.TW`, 1, { period1: p2 - 5 * 86400, period2: p2 }); const L = P?.bars || [], D = [...new Set(L.map(x => x.d))].sort(); console.log("Yahoo 1 分 K 最近一天前 3 根", JSON.stringify(L.filter(x => x.d === D.at(-1)).slice(0, 3).map(x => [x.t, x.v]))); } catch (e) { console.log("Yahoo 1 分 K 錯誤", e.message); }
    const tw = await gj("證交所日成交", `https://www.twse.com.tw/exchangeReport/STOCK_DAY?response=json&stockNo=${c}`); if (tw?.data) console.log("證交所最近 3 天 [日期, 成交股數]", JSON.stringify(tw.data.slice(-3).map(r => [r[0], r[1]])));
  }
  process.exit(0);
}
if (process.argv[2] === "histprobe4") {
  // 第四輪：觀測站內部人轉讓日報表的第二步（ajax_t56sb12 step=2、report=SY）實際表格；上櫃（t56sb12_q2）的 report 代碼
  const cut = (s, n = 900) => String(s).replace(/\s+/g, " ").slice(0, n), UA = { "User-Agent": "Mozilla/5.0" };
  const post = async (u, body) => { try { const r = await fetch(u, { method: "POST", headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(30000) }); const t = await r.text(), i = t.indexOf("<table");
    const trs = [...t.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => [...m[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(c => c[1].replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()));
    console.log(`\n### POST ${u.split("/").pop()} ${body} → ${r.status} ${t.length} 表格 ${(t.match(/<table/g) || []).length} 列 ${trs.length}\n${trs.slice(0, 8).map(x => JSON.stringify(x)).join("\n")}\n${i < 0 ? cut(t, 1200) : ""}`); return t; } catch (e) { console.log("錯誤", e.message); return ""; } };
  await post("https://mopsov.twse.com.tw/mops/web/ajax_t56sb12", "encodeURIComponent=1&run=Y&step=2&year=114&month=03&day=03&report=SY&firstin=true");
  await post("https://mopsov.twse.com.tw/mops/web/ajax_t56sb12", "encodeURIComponent=1&step=2&year=114&month=03&day=03&report=SY&firstin=true");
  for (const q of ["t56sb12_q2", "t56sb12_q3"]) {
    try { const t = await (await fetch(`https://mopsov.twse.com.tw/mops/web/${q}`, { headers: UA, signal: AbortSignal.timeout(30000) })).text(); console.log(`\n### ${q} 標題 ${cut((t.match(/id='caption'>([\s\S]*?)<\/div>/) || [])[1] || "", 120)}`); } catch (e) { console.log(q, "錯誤", e.message); }
    const t2 = await post(`https://mopsov.twse.com.tw/mops/web/ajax_${q}`, "encodeURIComponent=1&step=1&firstin=true&off=1&year=114&month=03&day=03"); console.log("report 代碼", (t2.match(/name='report' value='(\w+)'/) || [])[1]);
  }
  await post("https://mopsov.twse.com.tw/mops/web/ajax_t56sb12", "encodeURIComponent=1&step=2&year=110&month=06&day=01&report=SY&firstin=true");
  process.exit(0);
}
if (process.argv[2] === "histprobe3") {
  // 第三輪：觀測站內部人轉讓的查詢表單送到哪裡、月日欄位的值；新版觀測站 JSON API
  const cut = (s, n = 900) => String(s).replace(/\s+/g, " ").slice(0, n), UA = { "User-Agent": "Mozilla/5.0" };
  try { const t = await (await fetch("https://mopsov.twse.com.tw/mops/web/t56sb12_q1", { headers: UA, signal: AbortSignal.timeout(30000) })).text(), i = t.search(/name=['"]?year/);
    console.log(`\n### t56sb12_q1 年月日附近\n${cut(t.slice(Math.max(0, i - 1500), i + 2500), 4000)}`);
    console.log(`\n### ajax／action\n${[...new Set([...t.matchAll(/(ajax_\w+|action=['"][^'"]+['"]|doAction\w*\([^)]*\)|ajax1\([^)]*\))/g)].map(m => m[1]))].slice(0, 30).join("\n")}`); } catch (e) { console.log("錯誤", e.message); }
  const tryMops = async (u, body) => { try { const r = await fetch(u, { method: "POST", headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(30000) }); const t = await r.text(), i = t.indexOf("<table");
    console.log(`\n### POST ${u.split("/").pop()} ${body} → ${r.status} ${t.length} 表格 ${(t.match(/<table/g) || []).length} 列 ${(t.match(/<tr/g) || []).length}\n${cut(t.slice(i < 0 ? 0 : i, (i < 0 ? 0 : i) + 1500), 1500)}`); } catch (e) { console.log("錯誤", e.message); } };
  for (const u of ["https://mopsov.twse.com.tw/mops/web/ajax_t56sb12_q1", "https://mopsov.twse.com.tw/mops/web/ajax_t56sb12"])
    for (const b of ["encodeURIComponent=1&step=1&firstin=true&off=1&year=114&month=03&day=03", "encodeURIComponent=1&step=1&firstin=true&off=1&TYPEK=sii&year=114&month=3&day=3", "encodeURIComponent=1&step=1&firstin=true&off=1&year=114&month=03&day="]) await tryMops(u, b);
  for (const [u, b] of [["https://mops.twse.com.tw/mops/api/t56sb12", { year: "114", month: "03", day: "03" }], ["https://mops.twse.com.tw/mops/api/t56sb12_q1", { year: "114", month: "03", day: "03" }], ["https://mops.twse.com.tw/mops/api/t56sb12", { marketKind: "sii", year: "114", month: "3", dayStart: "1", dayEnd: "31" }]]) {
    try { const r = await fetch(u, { method: "POST", headers: { ...UA, "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(b), signal: AbortSignal.timeout(30000) }); console.log(`\n### JSON ${u} ${JSON.stringify(b)} → ${r.status}\n${cut(await r.text(), 1500)}`); } catch (e) { console.log(u, "錯誤", e.message); } }
  process.exit(0);
}
if (process.argv[2] === "histprobe2") {
  // 第二輪：先讀表單欄位名稱，再照欄位送出查詢（觀測站內部人轉讓、集保個股某一週）
  const cut = (s, n = 900) => String(s).replace(/\s+/g, " ").slice(0, n), UA = { "User-Agent": "Mozilla/5.0" };
  const fields = t => [...t.matchAll(/<(input|select)[^>]*name=["']?([\w.]+)["']?[^>]*>/gi)].map(m => `${m[1]}:${m[2]}${(m[0].match(/value=["']([^"']*)["']/) || [])[1] ? "=" + m[0].match(/value=["']([^"']*)["']/)[1].slice(0, 20) : ""}`);
  for (const u of ["https://mopsov.twse.com.tw/mops/web/t56sb12", "https://mopsov.twse.com.tw/mops/web/t56sb12_q1"]) {
    try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(30000) }); const t = await r.text(); console.log(`\n### 表單 ${u} ${r.status} ${t.length}\n${fields(t).join(" ")}\n${cut(t.slice(t.indexOf("<form"), t.indexOf("<form") + 2500), 2500)}`); } catch (e) { console.log(u, "錯誤", e.message); } }
  const tryMops = async (u, body) => { try { const r = await fetch(u, { method: "POST", headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(30000) }); const t = await r.text(), i = t.indexOf("<table");
    console.log(`\n### POST ${u.split("/").pop()} ${body} → ${r.status} ${t.length} 表格 ${(t.match(/<table/g) || []).length} 列 ${(t.match(/<tr/g) || []).length}\n${cut(t.slice(i < 0 ? 0 : i, (i < 0 ? 0 : i) + 1800), 1800)}`); } catch (e) { console.log("錯誤", e.message); } };
  for (const b of ["encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=sii&sdate=114/03/01&edate=114/03/31", "encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=sii&date1=114/03/01&date2=114/03/31",
    "encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=sii&year=114&month=03&day1=01&day2=31", "encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=sii&s_date=1140301&e_date=1140331"]) await tryMops("https://mopsov.twse.com.tw/mops/web/ajax_t56sb12", b);
  // 集保：拿 token 與 cookie，再查 2330 最近第二個週次、一年前的週次
  try { const r = await fetch("https://www.tdcc.com.tw/portal/zh/smWeb/qryStock", { headers: UA, signal: AbortSignal.timeout(30000) }), t = await r.text(), ck = (r.headers.get("set-cookie") || "").split(";")[0];
    const tok = (t.match(/name="SYNCHRONIZER_TOKEN"[^>]*value="([^"]+)"/) || t.match(/value="([^"]+)"[^>]*name="SYNCHRONIZER_TOKEN"/) || [])[1], D = [...t.matchAll(/<option[^>]*value="(\d{8})"/g)].map(m => m[1]);
    console.log(`\n### 集保表單欄位 ${fields(t.slice(t.indexOf("<form"), t.indexOf("</form>") + 7)).join(" ")}\ntoken ${tok ? tok.length + " 字" : "沒有"} cookie ${ck ? "有" : "沒有"}`);
    for (const d of [D[1], D.at(-1)]) {
      const body = new URLSearchParams({ SYNCHRONIZER_TOKEN: tok || "", SYNCHRONIZER_URI: "/portal/zh/smWeb/qryStock", method: "submit", firmNo: "", scaDate: d, sqlMethod: "StockNo", stockNo: "2330", stockName: "" });
      const r2 = await fetch("https://www.tdcc.com.tw/portal/zh/smWeb/qryStock", { method: "POST", headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded", Cookie: ck }, body, signal: AbortSignal.timeout(30000) }), t2 = await r2.text(), i = t2.indexOf("持股/單位數分級");
      console.log(`\n### 集保 2330 ${d} → ${r2.status} ${t2.length} bytes\n${cut(t2.slice(Math.max(0, i - 200), i + 2200), 2400)}`);
    } } catch (e) { console.log("集保錯誤", e.message); }
  process.exit(0);
}
if (process.argv[2] === "histprobe") {
  // 大戶國會補歷史資料：觀測站內部人持股轉讓事前申報（過去月份）、集保股權分散表過去週次、FinMind 全市場持股分級（看有沒有權限）
  const cut = (s, n = 900) => String(s).replace(/\s+/g, " ").slice(0, n), UA = { "User-Agent": "Mozilla/5.0" };
  const post = async (u, body) => { try { const r = await fetch(u, { method: "POST", headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded" }, body, signal: AbortSignal.timeout(30000) }); const t = await r.text(), i = Math.max(t.indexOf("申報日期"), t.indexOf("申報人"), t.indexOf("公司代號"));
    console.log(`\n### POST ${u.split("/").pop()} ${body.slice(0, 120)} → ${r.status} ${t.length} bytes 表格 ${(t.match(/<table/g) || []).length}\n${cut(t.slice(Math.max(0, i - 200), i + 1500), 1700)}`); } catch (e) { console.log(u, "錯誤", e.message); } };
  for (const typ of ["sii", "otc"]) for (const u of ["https://mopsov.twse.com.tw/mops/web/ajax_t56sb12_q1", "https://mopsov.twse.com.tw/mops/web/ajax_t56sb12"]) {
    await post(u, `encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=${typ}&year=114&smonth=3&emonth=3&sday=1&eday=31&co_id=`);
    await post(u, `encodeURIComponent=1&run=Y&step=1&TYPEK=${typ}&year=114&month=03&begin_day=1&end_day=31&co_id=`);
  }
  for (const u of ["https://www.tdcc.com.tw/portal/zh/smWeb/qryStock", "https://www.tdcc.com.tw/smWeb/QryStockAjax.do"]) {
    try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(30000) }); const t = await r.text(), d = [...t.matchAll(/<option[^>]*value="(\d{8})"/g)].map(m => m[1]);
      console.log(`\n### GET ${u} → ${r.status} ${t.length} bytes 週次 ${d.length} 個：${d.slice(0, 3).join(",")}…${d.slice(-2).join(",")} token ${/SYNCHRONIZER_TOKEN/.test(t)} cookie ${(r.headers.get("set-cookie") || "").slice(0, 60)}`); } catch (e) { console.log(u, "錯誤", e.message); } }
  const K = (process.env.FINMIND_TOKEN || "").trim(), fm = async q => { try { const r = await fetch(`https://api.finmindtrade.com/api/v4/data?${q}`, { headers: K ? { Authorization: `Bearer ${K}` } : {}, signal: AbortSignal.timeout(60000) }); const j = await r.json(); console.log(`\n### FinMind ${q} → ${r.status} ${j.msg || ""} ${j.data?.length ?? "?"} 筆 ${JSON.stringify(j.data?.[0] || "")}`); } catch (e) { console.log("FinMind 錯誤", e.message); } };
  console.log("FINMIND_TOKEN", K ? "有設定" : "沒有");
  await fm("dataset=TaiwanStockHoldingSharesPer&start_date=2025-10-17&end_date=2025-10-17");
  await fm("dataset=TaiwanStockHoldingSharesPer&data_id=2330&start_date=2023-01-01&end_date=2023-02-01");
  await fm("dataset=TaiwanStockHoldingSharesPer&data_id=2330&start_date=2019-01-01&end_date=2019-01-31");
  process.exit(0);
}
if (process.argv[2] === "official") {
  // 「全部加入」用到的證交所、櫃買資料集：印筆數、欄位、第一筆（截短）
  const P = [["twse", "/opendata/t187ap04_L"], ["tpex", "/mopsfin_t187ap04_O"], ["twse", "/Announcement/BFZFZU_T"], ["twse", "/opendata/t187ap22_L"], ["tpex", "/mopsfin_t187ap22_O"], ["twse", "/opendata/t187ap23_L"], ["twse", "/opendata/t187ap24_L"], ["tpex", "/mopsfin_t187ap24_O"],
    ["twse", "/opendata/t187ap10_L"], ["tpex", "/mopsfin_t187ap10_O"], ["twse", "/exchangeReport/TWT85U"], ["twse", "/exchangeReport/TWTAWU"], ["tpex", "/tpex_cmode"], ["twse", "/company/applylistingLocal"], ["twse", "/company/newlisting"], ["twse", "/company/suspendListingCsvAndHtml"],
    ["twse", "/exchangeReport/TWT88U"], ["tpex", "/tpex_esb_applicant_companies"], ["tpex", "/tpex_ipo_no_limit"], ["tpex", "/mopsfin_t187ap03_R"], ["tpex", "/t187ap05_R"], ["tpex", "/tpex_esb_latest_statistics"], ["twse", "/ETFReport/ETFRank"], ["tpex", "/tpex_active_broker_volume"],
    ["twse", "/holidaySchedule/holidaySchedule"], ["twse", "/opendata/t187ap06_L_ci"], ["tpex", "/mopsfin_t187ap06_O_ci"], ["twse", "/opendata/t187ap07_L_ci"], ["tpex", "/mopsfin_t187ap07_O_ci"], ["twse", "/exchangeReport/MI_MARGN"], ["tpex", "/tpex_mainboard_margin_balance"],
    ["twse", "/block/BFIAUU_d"], ["tpex", "/tpex_daily_qutoes_block"], ["twse", "/exchangeReport/FMNPTK_ALL"], ["twse", "/opendata/t187ap43_L"], ["twse", "/opendata/t187ap42_L"], ["tpex", "/tpex_warrant_wcb_daily_quts"], ["twse", "/opendata/t187ap46_L_16"], ["tpex", "/t187ap46_O_16"], ["twse", "/opendata/t187ap46_L_2"]];
  const B = { twse: "https://openapi.twse.com.tw/v1", tpex: "https://www.tpex.org.tw/openapi/v1" };
  const cut = r => JSON.stringify(r && Object.fromEntries(Object.entries(r).map(([a, b]) => [a, String(b).replace(/\s+/g, " ").slice(0, 30)]))).slice(0, 900);
  await Promise.all(P.map(async ([s, p], i) => { await sleep(i * 300); let line;
    try { const r = await fetch(B[s] + p, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" }, signal: AbortSignal.timeout(90000) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} const L = Array.isArray(j) ? j : [];
      line = L.length ? `### ${s}${p} ${r.status} ${L.length} 筆\n${cut(L[0])}\n…${cut(L[L.length - 1])}` : `### ${s}${p} ${r.status} 0 筆 ${t.length} bytes ${t.slice(0, 160)}`; } catch (e) { line = `### ${s}${p} 錯誤 ${e.message}`; }
    P[i].out = line; }));
  for (const x of P) console.log("\n" + x.out);
  process.exit(0);
}
if (process.argv[2] === "twsecharts") {
  // 情報局「上市」圖表：證交所 rwd 的月資料（補歷史用）、類股指數、觀測站上市月營收彙總表，印格式
  const H = { "User-Agent": "Mozilla/5.0", Accept: "*/*" }, cut = (s, n = 700) => String(s).replace(/\s+/g, " ").slice(0, n);
  for (const u of ["https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date=20240301&response=json", "https://www.twse.com.tw/rwd/zh/indicesReport/MI_5MINS_HIST?date=20240301&response=json", "https://www.twse.com.tw/rwd/zh/TAIEX/MI_5MINS_HIST?date=20240301&response=json",
    "https://www.twse.com.tw/rwd/zh/TAIEX/MFI94U?date=20240301&response=json", "https://www.twse.com.tw/rwd/zh/indicesReport/MFI94U?date=20240301&response=json", "https://www.twse.com.tw/rwd/zh/FTSE/TAI50I?date=20240301&response=json", "https://www.twse.com.tw/rwd/zh/indicesReport/TAI50I?date=20240301&response=json",
    "https://www.twse.com.tw/rwd/zh/indicesReport/FRMSA?date=20240301&response=json", "https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=20240301&type=IND&response=json"]) {
    try { const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(30000) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
      console.log(`\n### ${u} ${r.status} ${t.length} bytes`); if (!j) { console.log(cut(t, 200)); continue; }
      console.log("stat", j.stat, "fields", JSON.stringify(j.fields), "data", j.data?.length, cut(JSON.stringify(j.data?.slice(0, 2))), "tables", j.tables?.length);
      for (const T of j.tables || []) console.log("  table", T.title, JSON.stringify(T.fields), T.data?.length, cut(JSON.stringify(T.data?.slice(0, 3)), 400)); } catch (e) { console.log(u, "錯誤", e.message); } }
  try { const r = await fetch("https://openapi.twse.com.tw/v1/exchangeReport/MI_INDEX", { headers: H, signal: AbortSignal.timeout(60000) }); const L = await r.json(); console.log("\n### openapi MI_INDEX", L.length, "筆"); console.log(L.map(x => x["指數"]).join("、")); } catch (e) { console.log("MI_INDEX 錯誤", e.message); }
  for (const u of ["https://mopsov.twse.com.tw/nas/t21/sii/t21sc03_115_8_0.html", "https://mopsov.twse.com.tw/nas/t21/sii/t21sc03_112_1_0.html"]) {
    try { const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(30000) }); const t = new TextDecoder("big5").decode(await r.arrayBuffer()), i = t.indexOf("公司代號");
      console.log(`\n### ${u} ${r.status} ${t.length}\n${cut(t.slice(Math.max(0, i - 400), i + 1500), 1900)}`); } catch (e) { console.log(u, "錯誤", e.message); } }
  process.exit(0);
}
if (process.argv[2] === "twsedry") {
  // 上市圖表排程用真實資料跑一次（寫到暫存檔，不動 repo），印筆數與最新幾天
  const os = await import("node:os"), { main } = await import("./twse-daily.mjs"), t0 = Date.now();
  const o = await main({ out: os.tmpdir() + "/twse.json", rev: os.tmpdir() + "/twse-rev.json" });
  const C = o.ix.cols, last = o.ix.rows.at(-1), first = o.ix.rows[0];
  console.log("秒", Math.round((Date.now() - t0) / 1000), "指數", o.ix.rows.length, "天", first?.[0], "～", last?.[0]); console.log(C.map((c, i) => `${c}=${last?.[i]}`).join(" "));
  console.log("有值天數", C.slice(1).map((c, i) => `${c}:${o.ix.rows.filter(r => r[i + 1] != null).length}`).join(" "));
  console.log("量值", o.vol.length, "天", JSON.stringify(o.vol.slice(0, 1)), JSON.stringify(o.vol.slice(-2)));
  console.log("類股", o.sec.cols.length, "類", o.sec.rows.length, "天", o.sec.cols.join("、")); console.log(JSON.stringify(o.sec.rows.at(-1)));
  console.log("月營收", o.revm.length, "個月", o.revm.at(-1)?.ym, "家數", o.revm.at(-1)?.n, "創新高", o.revm.at(-1)?.hi.length, JSON.stringify(Object.entries(o.revm.at(-1)?.ind || {}).slice(0, 4)));
  for (const k of ["pledge", "short", "fc", "sus", "sss", "wtu"]) console.log("snap", k, JSON.stringify(o.snap[k])?.slice(0, 400));
  process.exit(0);
}
if (process.argv[2] === "earnprobe") {
  // 財報新功能要用的資料：觀測站營益分析彙總表（各季三率）、Finnhub 財報行事曆（營收實際／預估、歷史公布日）
  const cut = (s, n = 900) => String(s).replace(/\s+/g, " ").slice(0, n);
  for (const [typ, y, s] of [["sii", 115, "02"], ["otc", 115, "02"], ["sii", 114, "04"]]) {
    for (const u of ["https://mopsov.twse.com.tw/mops/web/ajax_t163sb06", "https://mopsov.twse.com.tw/mops/web/ajax_t163sb04"]) {
      try { const r = await fetch(u, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0" }, body: `encodeURIComponent=1&step=1&firstin=1&off=1&isQuery=Y&TYPEK=${typ}&year=${y}&season=${s}`, signal: AbortSignal.timeout(30000) });
        const t = await r.text(), i = t.indexOf("公司代號"); console.log(`\n### ${u.split("/").pop()} ${typ} ${y}Q${s} ${r.status} ${t.length} bytes 表格 ${(t.match(/<table/g) || []).length}\n${cut(t.slice(Math.max(0, i - 300), i + 1500), 1800)}`); } catch (e) { console.log(u, "錯誤", e.message); } } }
  const K = process.env.FINNHUB_API_KEY; if (!K) { console.log("沒有 FINNHUB_API_KEY"); process.exit(0); }
  const fh = async p => { const r = await fetch("https://finnhub.io/api/v1" + p + (p.includes("?") ? "&" : "?") + "token=" + K, { signal: AbortSignal.timeout(20000) }); return [r.status, await r.json().catch(() => null)]; };
  const d0 = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10), d1 = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  let [st, j] = await fh(`/calendar/earnings?from=${d0}&to=${d1}`); const L = j?.earningsCalendar || []; console.log("\n### finnhub calendar 4 週", st, L.length, "筆", JSON.stringify(L.filter(x => x.revenueActual).slice(0, 2)), JSON.stringify(L.filter(x => !x.revenueActual).slice(0, 1)));
  for (const sym of ["NVDA", "AAPL"]) { [st, j] = await fh(`/calendar/earnings?symbol=${sym}&from=2023-01-01&to=${d1}`); const E = j?.earningsCalendar || []; console.log(`### finnhub ${sym} 歷史`, st, E.length, "筆", JSON.stringify(E.slice(0, 2)), "…", JSON.stringify(E.slice(-1))); }
  [st, j] = await fh(`/stock/earnings?symbol=NVDA&limit=12`); console.log("### stock/earnings NVDA", st, Array.isArray(j) ? j.length : j, JSON.stringify(Array.isArray(j) ? j.slice(-1) : ""));
  process.exit(0);
}
if (process.argv[2] === "earndry") {
  // 財報進階排程用真實資料跑一次（寫到暫存資料夾，不動 repo）
  const os = await import("node:os"), fs = await import("node:fs/promises"), path = await import("node:path"), { main } = await import("./earn-hist.mjs"), dir = await fs.mkdtemp(os.tmpdir() + "/eh-");
  for (const f of ["twse-rev.json", "tpex-rev.json"]) await fs.copyFile(new URL(`../learner/data/${f}`, import.meta.url), path.join(dir, f));
  const o = await main({ dir: f => path.join(dir, f) }), P = o.pm;
  console.log("連續成長", o.streak?.ym, o.streak?.rows.length, JSON.stringify(o.streak?.rows.slice(0, 3)));
  console.log("公布進度", o.pub?.ym, o.pub?.n, "/", o.pub?.total);
  console.log("三率", P?.q, P?.qp, P?.qy, P?.rows.length, "家；三率三升", P?.rows.filter(r => r[7] > 0 && r[8] > 0 && r[9] > 0).length, JSON.stringify(P?.rows.find(r => r[0] === "2330")), JSON.stringify(P?.rows.find(r => r[0] === "1101")));
  process.exit(0);
}
if (process.argv[2] === "tpexcharts") {
  // 情報局「櫃買」圖表用到的資料集：印筆數、欄位、前兩筆與最後一筆（截短），好對欄位名稱
  const P = process.argv[3] === "2" ? ["/mopsfin_t187ap15_O", "/mopsfin_t187ap16_O", "/mopsfin_t187ap08_O", "/tpex_gold_market_highlight", "/tpex_warrant_daily_quts", "/tpex_warrant_statistics", "/tpex_warrant_issue"] : ["/tpex_index", "/tpex_reward_index", "/tpex50_index", "/tpex200_change", "/tphd_index", "/tpcgi_reward_index", "/tpci_reward_index", "/tpex_emp88_reward_index", "/tpex_daily_trading_index", "/mopsfin_t187ap05_OA", "/mopsfin_t187ap05_OB", "/mopsfin_t187ap15_O", "/mopsfin_t187ap16_O", "/mopsfin_t187ap09_O", "/mopsfin_t187ap08_O", "/tpex_warrant_statistics", "/tpex_intraday_trading_pre", "/tpex_margin_trading_term", "/tpex_esb_eps_rank", "/tpex_gold_latest", "/tpex_gold_market_highlight", "/bond_cb_daily"];
  const cut = r => JSON.stringify(r && Object.fromEntries(Object.entries(r).map(([a, b]) => [a, String(b).slice(0, 24)]))).slice(0, 700);
  for (const p of P) { try { const r = await fetch("https://www.tpex.org.tw/openapi/v1" + p, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" }, signal: AbortSignal.timeout(90000) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} const L = Array.isArray(j) ? j : [];
    if (!L.length) { console.log(`\n### ${p} ${r.status} 0 筆 ${t.length} bytes ${t.slice(0, 200)}`); continue; }
    console.log(`\n### ${p} ${r.status} ${L.length} 筆\n${cut(L[0])}\n${cut(L[1])}\n…${cut(L[L.length - 1])}`); } catch (e) { console.log(`\n### ${p} 錯誤 ${e.message}`); } }
  process.exit(0);
}
if (process.argv[2] === "keys") {
  // 金鑰檢查（GitHub secrets 有沒有設定、能不能用）：只印「有沒有」「狀態碼」「用量」，絕不印金鑰或帶金鑰的網址
  const has = k => !!(process.env[k] && process.env[k].trim()), tk = k => process.env[k].trim();
  console.log("secrets：", ["FRED_API_KEY", "FUGLE_API_KEY", "FINMIND_TOKEN"].map(k => `${k}=${has(k) ? "有（" + tk(k).length + " 字元）" : "沒有"}`).join("、"));
  const call = async (label, url, headers = {}) => { const t0 = Date.now(); try { const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json", ...headers }, signal: AbortSignal.timeout(20000) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} console.log(`${label} → HTTP ${r.status} ${Date.now() - t0}ms ${t.length} bytes`); return { r, j, t }; } catch (e) { console.log(`${label} → 錯誤 ${e.name === "TimeoutError" ? "逾時" : "網路錯誤"}`); return {}; } };
  if (has("FRED_API_KEY")) { const { j } = await call("FRED 官方介面 DGS10", `https://api.stlouisfed.org/fred/series/observations?series_id=DGS10&api_key=${encodeURIComponent(tk("FRED_API_KEY"))}&file_type=json&sort_order=desc&limit=3`); console.log("  最近 3 筆：", JSON.stringify((j?.observations || []).map(o => [o.date, o.value])), j?.error_message ? "訊息：" + String(j.error_message).replace(/[0-9a-f]{20,}/gi, "***") : ""); }
  if (has("FINMIND_TOKEN")) { const { j } = await call("FinMind 使用量", "https://api.web.finmindtrade.com/v2/user_info", { Authorization: `Bearer ${tk("FINMIND_TOKEN")}` }); console.log("  已用／上限：", j?.user_count, "/", j?.api_request_limit, "（等級欄位：", Object.keys(j || {}).filter(k => !/token|key|email|password/i.test(k)).join(","), "）"); }
  if (has("FUGLE_API_KEY")) {
    const h = { "X-API-KEY": tk("FUGLE_API_KEY") }, base = "https://api.fugle.tw/marketdata/v1.0";
    await call("富果 股票報價 2330", `${base}/stock/intraday/quote/2330`, h);
    const sym = (await import("../api/_lib/futures.js")).nearMonth().code;
    for (const q of ["timeframe=D&from=2026-09-01&to=2026-10-16", "timeframe=1&from=2026-10-12&to=2026-10-16", "timeframe=5&from=2026-10-12&to=2026-10-16"]) { const { j, t } = await call(`富果 期貨歷史 ${sym} ${q.split("&")[0]}`, `${base}/futopt/historical/candles/${sym}?${q}`, h); console.log("  根數", Array.isArray(j?.data) ? j.data.length : "—", "第一筆", JSON.stringify(j?.data?.[0] || null).slice(0, 160), j?.message ? "訊息 " + String(j.message).slice(0, 120) : ""); }
    await call(`富果 期貨盤中分 K ${sym} timeframe=1`, `${base}/futopt/intraday/candles/${sym}?timeframe=1`, h);
  }
  // 網站（Vercel）那邊：/api/status 只回「有沒有設定」與連線測試結果（部署新版之後才有 FRED、Finnhub 這兩項）
  const st = await hit("/api/status"), J = st.j || {};
  console.log("網站 /api/status →", st.status ?? st.err, "已設定：", JSON.stringify(J.set || null), "連線測試：", JSON.stringify({ fugle: J.fugle?.ok ?? null, fred: J.fred ? J.fred.ok : null, finnhub: J.finnhub ? J.finnhub.ok : null }), J.fred && !J.fred.ok ? "FRED：" + J.fred.hint : "", J.finnhub && !J.finnhub.ok ? "Finnhub：" + J.finnhub.hint : "");
  const mc = await hit("/api/macro"); console.log("網站 /api/macro →", mc.status ?? mc.err, "來源", mc.j?.via ?? "（舊版沒有 via）", "數列", mc.j?.series?.length, "拿不到", mc.j?.notes?.length ?? "—");
  const qu = await hit("/api/quote?codes=AAPL,NVDA"); console.log("網站 /api/quote 美股 →", qu.status ?? qu.err, qu.j?.source, (qu.j?.quotes || []).map(x => `${x.code}=${x.price}`).join(" "));
  process.exit(0);
}
if (process.argv[2] === "tpexdump") { process.argv.push("--dump"); const m = await import("./tpex-ic.mjs"); await m.main(); process.exit(0); } // 產業價值鏈抓取（只印數量，不寫檔）
if (process.argv[2] === "tpexic2") {
  const UA = { "User-Agent": "Mozilla/5.0 (compatible; kline-school research)" };
  const get = async u => { try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(30000) }); return await r.text(); } catch (e) { return "ERR " + e.message; } };
  const home = await get("https://ic.tpex.org.tw/index.php"), H = home.replace(/\s+/g, " ");
  console.log("首頁產業名稱：", [...H.matchAll(/introduce\.php\?ic=(\w+)["'][^>]*>([\s\S]{0,200}?)<\/a>/g)].map(m => m[1] + "=" + m[2].replace(/<[^>]+>/g, "").trim()).join("｜"));
  const t = (await get("https://ic.tpex.org.tw/introduce.php?ic=D000")).replace(/\s+/g, " ");
  const i = t.indexOf("company_basic.php?stk_code=2401"); console.log("\n公司清單前後：\n" + t.slice(i - 2500, i + 600));
  const j = t.indexOf("company_basic.php?stk_code=2337"); console.log("\n記憶體附近：\n" + t.slice(j - 1200, j + 300));
  console.log("\nic_link：", [...t.matchAll(/id="ic_link_(\w+)"[^>]*>([\s\S]{0,80}?)<\/div>/g)].map(m => m[1] + "=" + m[2].replace(/<br\/?>/g, "").replace(/<[^>]+>/g, "")).join("｜"));
  const js = await get("https://ic.tpex.org.tw/js/D000.js"); console.log("\nD000.js", js.length, js.slice(0, 1500));
  process.exit(0);
}
if (process.argv[2] === "tpexic") {
  // 櫃買中心「產業價值鏈資訊平台」：看首頁的產業清單連結、一個產業頁（半導體）的結構、子產業的公司清單怎麼放
  const UA = { "User-Agent": "Mozilla/5.0 (compatible; kline-school research)", Accept: "text/html,application/json" };
  const get = async u => { const t0 = Date.now(); try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) }); const t = await r.text(); console.log(`\n### ${u} → ${r.status} ${r.headers.get("content-type")} ${t.length} bytes ${Date.now() - t0}ms`); return t; } catch (e) { console.log(`\n### ${u} → 錯誤 ${e.message}`); return ""; } };
  const links = (t, re) => [...new Set([...t.matchAll(/href=["']([^"']+)["'][^>]*>([^<]{0,40})/g)].filter(m => re.test(m[1])).map(m => `${m[1]} ｜ ${m[2].trim()}`))];
  const home = await get("https://ic.tpex.org.tw/index.php");
  const L = links(home, /introduce|ic=|chain|list/i); console.log("首頁產業連結", L.length); console.log(L.slice(0, 60).join("\n"));
  for (const u of ["https://ic.tpex.org.tw/introduce.php?ic=D000", "https://ic.tpex.org.tw/introduce.php?ic=D000&stk_code=2330"]) {
    const t = await get(u); const K = links(t, /\.php/); console.log("連結", K.length); console.log(K.slice(0, 80).join("\n"));
    const sc = [...t.matchAll(/<script[^>]*src=["']([^"']+)["']/g)].map(m => m[1]); console.log("scripts", sc.join(" "));
    const aj = [...new Set([...t.matchAll(/["']([\w/.-]*\.php[^"']*)["']/g)].map(m => m[1]))]; console.log("php 字串", aj.slice(0, 40).join(" "));
    const codes = [...new Set([...t.matchAll(/\b(\d{4})\b/g)].map(m => m[1]))]; console.log("4 碼數字", codes.length, codes.slice(0, 40).join(","));
    console.log("片段", t.replace(/\s+/g, " ").slice(t.replace(/\s+/g, " ").indexOf("上游") - 200, t.replace(/\s+/g, " ").indexOf("上游") + 1500));
  }
  process.exit(0);
}
if (process.argv[2] === "us") {
  // 美股：Yahoo 與 Finnhub 報價速度（網站 /api/status?bench=1），以及新的 /api/usinfo 公司資料、指標、財報
  const b = await hit("/api/status?bench=1"); console.log("bench", b.status ?? b.err, JSON.stringify(b.j?.bench || null));
  for (const c of ["AAPL", "NVDA", "TSM"]) { const u = await hit(`/api/usinfo?code=${c}`), J = u.j || {};
    console.log(`usinfo ${c}`, u.status ?? u.err, `${u.ms}ms`, J.ok, J.error || "", "來源", J.source, "公司", J.profile?.name, J.profile?.industry, "指標", Object.keys(J.metric || {}).length, JSON.stringify(J.metric || {}).slice(0, 200),
      "評等", JSON.stringify(J.rec?.[0] || null), "EPS", J.earn?.length, JSON.stringify(J.earn?.at(-1) || null), "SEC 季", J.fin?.q?.length, JSON.stringify(J.fin?.q?.at(-1) || null), "年", J.fin?.y?.length, "errors", JSON.stringify(J.errors)); }
  const ix = await hit("/api/intraday?code=o00&spark=1"); console.log("櫃買 spark", ix.status ?? ix.err, ix.j?.ok, ix.j?.source, ix.j?.spark?.length, JSON.stringify(ix.j?.spark?.slice(-2)), ix.j?.error || "");
  const fs = await hit("/api/futures?cid=TXF&bars=spark"); console.log("台指 spark", fs.status ?? fs.err, fs.j?.spark?.length, JSON.stringify(fs.j?.spark?.slice(-2)), "prev", fs.j?.quote?.prev);
  process.exit(0);
}
if (process.argv[2] === "futoi") {
  // 期貨三大法人未平倉（#393 FIN-01）：網站 /api/mktstats 的 futures／futuresError，再直接看期交所 OpenAPI 與 CSV 的狀態碼、欄位、各日期列數，以及 parseFutRows 的結果
  const m = await import("../api/_lib/mktstats.js");
  const s = await hit("/api/mktstats"); console.log("site /api/mktstats", s.status ?? s.err, `${s.ms}ms`, "cache", s.cache, "futures", JSON.stringify(s.j?.futures)?.slice(0, 400), "futuresError", s.j?.futuresError);
  const byDate = rows => { const o = {}; for (const r of rows) { const k = Object.entries(r).find(([k]) => /日期|Date/i.test(k))?.[1]; o[k] = (o[k] || 0) + 1; } return JSON.stringify(o); };
  let t0 = Date.now(); try { const r = await fetch(m.FUT_OAPI, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) }); const t = await r.text(); console.log(`\n### OpenAPI ${r.status} ${Date.now() - t0}ms ${t.length} bytes ${r.headers.get("content-type")}`);
    const j = m.oapiRows(t); console.log("格式", /^\s*[\[{]/.test(t.replace(/^\uFEFF/, "")) ? "JSON" : "CSV", "列數", j.length, "欄位", JSON.stringify(Object.keys(j[0] || {})), "\n前 2 列", JSON.stringify(j.slice(0, 2)), "\n日期分佈", byDate(j), "\n商品／身份", JSON.stringify([...new Set(j.map(r => Object.values(r).slice(1, 3).join("|")))].slice(0, 20)));
    const a = m.parseFutRows(j); console.log("parseFutRows →", JSON.stringify(a)); } catch (e) { console.log(`OpenAPI 錯誤 ${e.message} ${Date.now() - t0}ms`); }
  const now = new Date(Date.now() + 8 * 3600e3), end = now.toISOString().slice(0, 10).replace(/-/g, "/"), start = new Date(now.getTime() - 10 * 864e5).toISOString().slice(0, 10).replace(/-/g, "/");
  t0 = Date.now(); try { const r = await fetch(m.FUT_CSV, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0" }, body: `queryStartDate=${encodeURIComponent(start)}&queryEndDate=${encodeURIComponent(end)}`, signal: AbortSignal.timeout(20000) });
    const t = new TextDecoder("big5").decode(await r.arrayBuffer()); console.log(`\n### CSV ${r.status} ${Date.now() - t0}ms ${t.length} chars ${r.headers.get("content-type")}\n${t.split(/\r?\n/).slice(0, 3).join("\n")}`);
    const rows = m.csvRows(t); console.log("列數", rows.length, "日期分佈", byDate(rows)); console.log("parseFutRows →", JSON.stringify(m.parseFutRows(rows))); } catch (e) { console.log(`CSV 錯誤 ${e.message} ${Date.now() - t0}ms`); }
  // CSV 回「DateTime error」時：試不同的結束日期（懷疑結束日不能超過期交所已公布的最後一天）與日期寫法
  const fmt = d => d.toISOString().slice(0, 10).replace(/-/g, "/"), back = k => new Date(now.getTime() - k * 864e5);
  for (const [name, s0, e0, raw] of [["今天", back(10), back(0)], ["昨天", back(10), back(1)], ["前天", back(10), back(2)], ["3 天前", back(10), back(3)], ["昨天（不編碼斜線）", back(10), back(1), 1], ["起訖同為 3 天前", back(3), back(3)]]) {
    const enc = raw ? x => x : encodeURIComponent, body = `queryStartDate=${enc(fmt(s0))}&queryEndDate=${enc(fmt(e0))}`;
    t0 = Date.now(); try { const r = await fetch(m.FUT_CSV, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0" }, body, signal: AbortSignal.timeout(20000) });
      const t = new TextDecoder("big5").decode(await r.arrayBuffer()); const f = /^\s*</.test(t) ? null : m.parseFutRows(m.csvRows(t));
      console.log(`--- CSV「${name}」${body} → ${r.status} ${Date.now() - t0}ms ${r.headers.get("content-type")} ${t.length} chars 解析 ${f ? f.date + " 增減 " + f.rows[0].txChg : "null"} ${/^\s*</.test(t) ? (t.match(/alert\("([^"]*)"/) || [])[1] : t.split(/\r?\n/)[0]}`); } catch (e) { console.log(`CSV「${name}」錯誤 ${e.message}`); }
  }
  console.log("\nfutures() →", JSON.stringify(await m.futures()));
  process.exit(0);
}
if (process.argv[2] === "tpexinsti") {
  // 上櫃三大法人買賣金額彙總（任務 C）：查證櫃買中心新版、舊版端點與 OpenAPI 的實際格式（欄位、單位、日期），以及 tpexinsti.js 的解析結果
  const m = await import("../api/_lib/tpexinsti.js").catch(() => null);
  const show = (u, t, r, ms) => { let j = null; try { j = JSON.parse(t); } catch {} console.log(`\n### ${u}\n${r.status} ${ms}ms ${r.headers.get("content-type")} ${t.length} chars`);
    if (!j) { console.log("非 JSON 前 300 字", t.slice(0, 300)); return null; }
    if (Array.isArray(j)) { console.log("陣列", j.length, "欄位", JSON.stringify(Object.keys(j[0] || {})), "前 3 列", JSON.stringify(j.slice(0, 3))); return j; }
    const { tables, aaData, data, ...rest } = j; console.log("頂層", JSON.stringify(rest).slice(0, 600));
    for (const T of tables || []) console.log("表", JSON.stringify({ title: T.title, date: T.date, fields: T.fields, totalCount: T.totalCount, notes: T.notes, summary: T.summary }).slice(0, 800), "\n資料", JSON.stringify(T.data).slice(0, 1500));
    if (aaData) console.log("aaData", JSON.stringify(aaData).slice(0, 1500)); if (data) console.log("data", JSON.stringify(data).slice(0, 1500));
    return j; };
  const get = async u => { const t0 = Date.now(); try { const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" }, signal: AbortSignal.timeout(20000) }); const t = await r.text(); return show(u, t, r, Date.now() - t0); } catch (e) { console.log(`\n### ${u}\n錯誤 ${e.message}`); return null; } };
  const tp = new Date(Date.now() + 8 * 3600e3), days = []; for (let k = 0; days.length < 3 && k < 8; k++) { const d = new Date(tp.getTime() - k * 864e5); if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10).replace(/-/g, "")); }
  const slash = d => `${d.slice(0, 4)}/${d.slice(4, 6)}/${d.slice(6)}`, roc = d => `${+d.slice(0, 4) - 1911}/${d.slice(4, 6)}/${d.slice(6)}`;
  for (const d of days) {
    for (const u of [`https://www.tpex.org.tw/www/zh-tw/insti/summary?type=Daily&date=${slash(d)}&response=json`, `https://www.tpex.org.tw/web/stock/3insti/3insti_summary/3itrdsum_result.php?l=zh-tw&t=D&p=0&d=${roc(d)}&o=json`]) {
      const j = await get(u); if (j && m?.parseTpexInsti) console.log("parseTpexInsti →", JSON.stringify(m.parseTpexInsti(j, d)));
    }
  }
  await get(`https://www.tpex.org.tw/www/zh-tw/insti/summary?type=Daily&date=${slash("20991231")}&response=json`); // 沒資料的日子長什麼樣
  try { const sw = await (await fetch("https://www.tpex.org.tw/openapi/swagger.json", { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(30000) })).json();
    const P = Object.entries(sw.paths || {}).filter(([p, v]) => /insti|3insti|institution|法人/i.test(p + JSON.stringify(v).slice(0, 400))); console.log("\nOpenAPI 相關路徑", JSON.stringify(P.map(([p, v]) => [p, v.get?.summary || v.get?.description])));
    for (const [p] of P.slice(0, 6)) await get("https://www.tpex.org.tw/openapi/v1" + p);
  } catch (e) { console.log("swagger 錯誤", e.message); }
  if (m?.tpexStats) console.log("\ntpexStats() →", JSON.stringify(await m.tpexStats()));
  const s = await hit("/api/tpexinsti"); console.log("site /api/tpexinsti", s.status ?? s.err, JSON.stringify(s.j)?.slice(0, 600));
  process.exit(0);
}
if (process.argv[2] === "health") { // 手動跑一次正式站資料健檢（和 health-check.yml 同一支腳本；有問題只印出，不以失敗結束）
  const { main } = await import("./health-check.mjs"); await main(); process.exit(0);
}
if (process.argv[2] === "fut") {
  // 台指期分 K：網站 /api/futures 回傳幾根、note、錯誤；再直接看期交所 1 分 K（日盤 -F、夜盤 -M）原始回應
  const f = await hit("/api/futures"); const j = f.j || {}, B = j.bars || [];
  console.log("site /api/futures", f.status ?? f.err, `${f.ms}ms`, "session", j.session, "source", j.source, "bars", B.length, "first", JSON.stringify(B[0]), "last", JSON.stringify(B.at(-1)), "note", j.note, "errors", JSON.stringify(j.errors), "symbol", j.symbol);
  console.log("quote", JSON.stringify(j.quote), "\nday", JSON.stringify(j.day), "\nnight", JSON.stringify(j.night));
  const sym = j.symbol || "TXFJ6";
  for (const sid of [sym + "-F", sym + "-M"]) { const t0 = Date.now(); try { const r = await fetch("https://mis.taifex.com.tw/futures/api/getChartData1M", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" }, body: JSON.stringify({ SymbolID: sid }), signal: AbortSignal.timeout(20000) }); const t = await r.text(); console.log(`\n### taifex 1M ${sid} ${r.status} ${Date.now() - t0}ms ${t.length} bytes`);
      const j = JSON.parse(t), walk = (o, path, d = 0) => { if (d > 4 || !o || typeof o !== "object") return; if (Array.isArray(o)) { console.log(path, "陣列", o.length, "第一筆", JSON.stringify(o[0]).slice(0, 300), "最後", JSON.stringify(o.at(-1)).slice(0, 200)); return; } console.log(path, "物件 keys", Object.keys(o).join(",").slice(0, 300)); for (const [k, v] of Object.entries(o)) if (v && typeof v === "object") walk(v, path + "." + k, d + 1); };
      walk(j, "$"); const { parseTaifexChart } = await import("../api/_lib/futures.js"); const b = parseTaifexChart(j, sid.endsWith("-M") ? "night" : "day", "2026-10-16"); console.log("parseTaifexChart →", b.length, JSON.stringify(b[0]), JSON.stringify(b.at(-1))); } catch (e) { console.log(`taifex 1M ${sid} 錯誤 ${e.message}`); } }
  const d = await hit("/api/futures?daily=1"); console.log("\nsite daily", d.status ?? d.err, "rows", d.j?.rows?.length ?? d.j?.data?.length, JSON.stringify((d.j?.rows || d.j?.data || []).slice(-2)));
  process.exit(0);
}
if (process.argv[2] === "ext") {
  // 多因子的價值因子：上市 BWIBBU_ALL、上櫃本益比分析（確認欄位名稱）＋解析後的筆數
  for (const u of ["https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL", "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis"]) await raw(u, 600);
  try { const { valuation } = await import("../api/_lib/screen.js"), v = await valuation(); console.log("valuation 筆數", v.n, "2330", v.rows["2330"], "6488", v.rows["6488"], "8299", v.rows["8299"]); } catch (e) { console.log("valuation 失敗", e.message); }
  process.exit(0);
}
for (let i = 0; i < N; i++) {
  const now = Date.now(), [q, m, f] = await Promise.all([hit("/api/quote?codes=T00,O00,2330&src=mis"), hit("/api/market"), hit("/api/futures?bars=0")]);
  const T = q.j?.quotes?.find(x => x.code === "T00"), S = q.j?.quotes?.find(x => x.code === "2330");
  console.log(`[${tpe(now)}] quote ${q.status ?? q.err} ${q.ms}ms cache=${q.cache} age=${q.age} source=${q.j?.source} session=${q.j?.session} T00=${T?.price} 時間=${T?.time} 2330=${S?.price} ${S?.time}${q.j?.backup ? " 備援原因=" + q.j.backup : ""}${q.j?.ok === false ? " 錯誤=" + q.j.error : ""}`);
  console.log(`           market ${m.status ?? m.err} ${m.ms}ms cache=${m.cache} age=${m.age} live=${m.j?.live} time=${m.j?.time} date=${m.j?.date} source=${m.j?.source}${m.j?.ok === false ? " 錯誤=" + m.j.error : ""}`);
  console.log(`           futures ${f.status ?? f.err} ${f.ms}ms session=${f.j?.session} price=${f.j?.quote?.price} time=${f.j?.quote?.time} source=${f.j?.source}`);
  if (i < N - 1) await sleep(GAP);
}
