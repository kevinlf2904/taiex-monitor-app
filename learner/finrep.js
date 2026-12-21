/* 財報分析與財報下載：個股「財務 → 財報分析」（台股、美股）和情報局「財報」展開的公司都用這裡。
   台股用 /api/company（W.co：單季損益、資產負債、現金流、股利）＋/api/stockinfo（W.info：月營收、季 EPS）；美股用 /api/usinfo（W.usi：SEC 季報、Finnhub 指標、EPS 驚喜）。
   分析只用財報上的數字照公式算（成長、獲利能力、ROE、財務體質、現金流、配息），每一項標「優／中／弱」並寫出怎麼算、怎麼看；不是投資建議。
   下載：整理好的 CSV（Excel 直接開，中文不會亂碼）、官方財報 PDF（公開資訊觀測站電子書）或 SEC EDGAR 申報。
   用到 watch.html 的 W、esc、getJ、dlBlob、renderList，stockx.js 的 SX、sxC、sxI、sxLoad、sxH、usWait。 */
const frSum = (a, k, n, from = 0) => { const L = a.slice(a.length - from - n, a.length - from); return L.length === n && L.every(x => x[k] != null) ? L.reduce((s, x) => s + x[k], 0) : null; };
const frChg = (a, b) => (a != null && b != null && b !== 0 ? ((a - b) / Math.abs(b)) * 100 : null);
const frPctTxt = (v, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
const frGrade = (v, good, ok, inv = false) => (v == null ? null : (inv ? v <= good : v >= good) ? "優" : (inv ? v <= ok : v >= ok) ? "中" : "弱");
// 單季比率（%）和一年前同季比
function frMargin(Q, k) {
  const r = (x) => (x && x.rev && x[k] != null ? (x[k] / x.rev) * 100 : null), now = r(Q.at(-1)), ago = r(Q.at(-5));
  return { now, ago, d: now != null && ago != null ? now - ago : null };
}
function frMarginItem(name, M, what) {
  if (M.now == null) return null;
  return [name, `${M.now.toFixed(1)}%${M.ago != null ? `（一年前 ${M.ago.toFixed(1)}%）` : ""}`, M.d == null ? "中" : M.d >= 1 ? "優" : M.d > -1 ? "中" : "弱",
    `最新一季${what} ÷ 營收。和一年前同一季比${M.d == null ? "（資料不夠一年，無法比）" : M.d >= 1 ? "變好，產品組合或定價能力提升" : M.d > -1 ? "差不多" : "變差，要留意成本上升或價格競爭"}。`];
}
// 逐季趨勢資料（三率、EPS、ROE）、杜邦分析、應收與存貨週轉天數
const frNum = v => (v === null || v === undefined || v === "" || typeof v === "boolean" ? null : Number.isFinite(+v) ? +v : null);
function frQIdx(q) {
  const m = /^(\d{4})Q([1-4])$/.exec(String(q || "").trim());
  return m ? (+m[1]) * 4 + (+m[2] - 1) : null;
}
function frQShift(q, delta) {
  const idx = frQIdx(q);
  if (idx == null) return null;
  const n = idx + delta;
  return `${Math.floor(n / 4)}Q${(n % 4) + 1}`;
}
function frIsConsecutive4(win) {
  if (!Array.isArray(win) || win.length !== 4) return false;
  const ids = win.map(x => frQIdx(x?.q ?? x?.p));
  if (ids.some(id => id == null)) return false;
  return ids[1] - ids[0] === 1 && ids[2] - ids[1] === 1 && ids[3] - ids[2] === 1;
}
function frWindow4(map, qEnd) {
  if (!qEnd) return null;
  const qs = [frQShift(qEnd, -3), frQShift(qEnd, -2), frQShift(qEnd, -1), qEnd];
  const out = qs.map(q => (q ? map.get(q) : null));
  return out.every(Boolean) ? out : null;
}
function frSumWin(win, k) {
  return win && win.length === 4 && win.every(x => x[k] != null) ? win.reduce((s, x) => s + x[k], 0) : null;
}
function frMarginSeries(rows, labelKey) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const isRateRow = rows.some(r => frNum(r?.gross) != null || frNum(r?.net) != null)
    && !rows.some(r => frNum(r?.gp) != null || frNum(r?.ni) != null);
  const pts = rows.map(r => {
    const rev = frNum(r?.rev);
    const pct = v => {
      const n = frNum(v);
      return rev != null && rev > 0 && n != null ? +((n / rev) * 100).toFixed(1) : null;
    };
    const round1 = v => {
      const n = frNum(v);
      return n != null ? +n.toFixed(1) : null;
    };
    const gm = isRateRow ? round1(r?.gross) : pct(r?.gp);
    const om = isRateRow ? round1(r?.op) : pct(r?.op);
    const nm = isRateRow ? round1(r?.net) : pct(r?.ni);
    return { label: String(r?.[labelKey] || "").slice(2), gm, om, nm };
  }).filter(x => x.label && (x.gm != null || x.om != null || x.nm != null));
  return pts.length >= 2 ? pts : [];
}
function frNiEqPair(win, bNow) {
  if (win.every(x => frNum(x?.nip) != null) && frNum(bNow?.parentEq) > 0) return { niK: "nip", eqK: "parentEq" };
  if (win.every(x => frNum(x?.ni) != null) && frNum(bNow?.equity) > 0) return { niK: "ni", eqK: "equity" };
  return null;
}
function frRoeSeriesTW(Q, B, maxN = 12) {
  if (!Array.isArray(Q) || Q.length < 4 || !Array.isArray(B) || !B.length) return [];
  const bMap = new Map(B.map(x => [x.q, x]));
  const out = [];
  for (let i = 3; i < Q.length; i++) {
    const win = Q.slice(i - 3, i + 1);
    if (!frIsConsecutive4(win)) continue;
    const q = win[3].q;
    const bNow = bMap.get(q); if (!bNow) continue;
    const pair = frNiEqPair(win, bNow); if (!pair) continue;
    const eqA = frNum(bNow[pair.eqK]);
    const qAgo = frQShift(q, -4);
    const bAgo = qAgo ? bMap.get(qAgo) : null, eqB = frNum(bAgo?.[pair.eqK]);
    if (!(eqB > 0)) continue;
    const avgEq = (eqA + eqB) / 2;
    const ni4 = win.reduce((s, x) => s + frNum(x[pair.niK]), 0);
    out.push({ label: String(q).slice(2), v: +((ni4 / avgEq) * 100).toFixed(1) });
  }
  return out.length >= 2 ? out.slice(-maxN) : [];
}
function frDupontTW(Q, B) {
  if (!Array.isArray(Q) || Q.length < 4 || !Array.isArray(B) || !B.length) return null;
  const win = Q.slice(-4);
  if (!frIsConsecutive4(win)) return null;
  const qNow = win[3].q;
  if (B.at(-1)?.q !== qNow) return null;
  const bMap = new Map(B.map(x => [x.q, x]));
  const bNow = bMap.get(qNow);
  if (!bNow) return null;
  const pair = frNiEqPair(win, bNow);
  if (!pair) return null;
  const bAgo = bMap.get(frQShift(qNow, -4));
  const rev4 = win.every(x => frNum(x?.rev) != null) ? win.reduce((s, x) => s + frNum(x.rev), 0) : null;
  const ni4 = win.reduce((s, x) => s + frNum(x[pair.niK]), 0);
  const aA = frNum(bNow.assets), aB = frNum(bAgo?.assets);
  const eqA = frNum(bNow[pair.eqK]), eqB = frNum(bAgo?.[pair.eqK]);
  if (!(rev4 > 0) || !(aA > 0) || !(eqA > 0)) return null;
  const estA = !(aB > 0), estEq = !(eqB > 0), estimated = estA || estEq;
  const avgA = estA ? aA : (aA + aB) / 2, avgEq = estEq ? eqA : (eqA + eqB) / 2;
  const npm = (ni4 / rev4) * 100, at = rev4 / avgA, em = avgA / avgEq, roe = (ni4 / avgEq) * 100;
  return { roe, npm, at, em, q: qNow, estimated, ...(estimated ? { source: "缺一年前期初餘額，以期末餘額估算" } : {}) };
}
function frDupontUS(M) {
  const npm = frNum(M?.nm), roa = frNum(M?.roa), roe = frNum(M?.roe);
  if (npm == null || roa == null || roe == null) return null;
  if (Math.abs(npm) < 0.5 || Math.abs(roa) < 0.5) return null;
  const at = roa / npm, em = roe / roa;
  if (!(at > 0 && at <= 50) || !(em > 0 && em <= 100) || !Number.isFinite(at) || !Number.isFinite(em)) return null;
  return { roe, npm, at, em, q: "近四季", source: "由 Finnhub 近四季指標（ROE／ROA／淨利率）反推" };
}
function frTurnoverAt(Q, B, idx, bMap) {
  if (idx < 3) return null;
  const q4 = Q.slice(idx - 3, idx + 1);
  if (!frIsConsecutive4(q4)) return null;
  const qNow = q4[3].q;
  const map = bMap || new Map(B.map(x => [x.q, x]));
  const bNow = map.get(qNow);
  if (!bNow) return null;
  const bAgo = map.get(frQShift(qNow, -4));
  const rev4 = q4.every(x => frNum(x?.rev) != null) ? q4.reduce((s, x) => s + frNum(x.rev), 0) : null;
  const cogs4 = q4.every(x => frNum(x?.rev) != null && frNum(x?.gp) != null)
    ? q4.reduce((s, x) => s + (frNum(x.rev) - frNum(x.gp)), 0)
    : null;
  let dso = null, dio = null, dpo = null, dsoEst = false, dioEst = false, dpoEst = false;
  const arNow = frNum(bNow.ar), arAgo = frNum(bAgo?.ar);
  if (rev4 > 0 && arNow != null && arNow >= 0) {
    dsoEst = !(arAgo != null && arAgo >= 0);
    const avgAr = dsoEst ? arNow : (arNow + arAgo) / 2;
    dso = (avgAr / rev4) * 365;
  }
  const invNow = frNum(bNow.inv), invAgo = frNum(bAgo?.inv);
  if (cogs4 > 0 && invNow != null && invNow >= 0) {
    dioEst = !(invAgo != null && invAgo >= 0);
    const avgInv = dioEst ? invNow : (invNow + invAgo) / 2;
    dio = (avgInv / cogs4) * 365;
  }
  const apNow = frNum(bNow.ap), apAgo = frNum(bAgo?.ap);
  if (cogs4 > 0 && apNow != null && apNow >= 0) {
    dpoEst = !(apAgo != null && apAgo >= 0);
    const avgAp = dpoEst ? apNow : (apNow + apAgo) / 2;
    dpo = (avgAp / cogs4) * 365;
  }
  const ccc = dso != null && dio != null && dpo != null ? dso + dio - dpo : null;
  const estimated = (dso != null && dsoEst) || (dio != null && dioEst) || (dpo != null && dpoEst);
  return dso != null || dio != null || dpo != null ? { dso, dio, dpo, ccc, dsoEst, dioEst, dpoEst, estimated, q: qNow } : null;
}
function frTurnoverTW(Q, B) {
  if (!Array.isArray(Q) || Q.length < 4 || !Array.isArray(B) || !B.length) return null;
  if (B.at(-1)?.q !== Q.at(-1)?.q) return null;
  const bMap = new Map(B.map(x => [x.q, x]));
  const cur = frTurnoverAt(Q, B, Q.length - 1, bMap);
  if (!cur) return null;
  const hist = [];
  for (let i = Math.max(3, Q.length - 8); i < Q.length; i++) {
    const r = frTurnoverAt(Q, B, i, bMap);
    if (r?.ccc != null) hist.push(r.ccc);
  }
  const cccAvg = hist.length >= 2 ? hist.reduce((s, v) => s + v, 0) / hist.length : null;
  const cccDiff = cur.ccc != null && cccAvg != null ? cur.ccc - cccAvg : null;
  return { ...cur, cccAvg, cccDiff, cccN: hist.length };
}
// 本業純度：業外損益佔稅前淨利比（近四季）
function frCorePurity(Q) {
  const q4 = Q.slice(-4);
  if (!frIsConsecutive4(q4)) return null;
  const op4 = frSumWin(q4, "op");
  let ebt4 = frSumWin(q4, "ebt");
  let nonOp4 = frSumWin(q4, "nonOp");
  if (nonOp4 == null && ebt4 != null && op4 != null) nonOp4 = ebt4 - op4;
  if (ebt4 == null && op4 != null && nonOp4 != null) ebt4 = op4 + nonOp4;
  if (ebt4 == null || nonOp4 == null) return null;
  const q = q4.at(-1)?.q || q4.at(-1)?.p;
  if (ebt4 <= 0) return { loss: true, nearZero: false, nonOpRatio: null, coreRatio: null, op4, nonOp4, ebt4, q };
  const rev4 = frSumWin(q4, "rev");
  const nonOpRatio = (nonOp4 / ebt4) * 100;
  const coreRatio = op4 != null ? (op4 / ebt4) * 100 : null;
  const nearZero = (rev4 > 0 && ebt4 < rev4 * 0.005) || Math.abs(nonOpRatio) > 500 || (coreRatio != null && Math.abs(coreRatio) > 500);
  if (nearZero) return { loss: false, nearZero: true, nonOpRatio: null, coreRatio: null, op4, nonOp4, ebt4, q };
  return { loss: false, nearZero: false, nonOpRatio, coreRatio, op4, nonOp4, ebt4, q };
}
// 9 項歷史財報條件檢核（Piotroski F-Score 9 項，僅陳述歷史財報條件符合數）
function frFScoreTW(Q, B, Cs, opts = {}) {
  if (!Array.isArray(Q) || Q.length < 4 || !Array.isArray(B) || !B.length) return null;
  const winNow = Q.slice(-4);
  if (!frIsConsecutive4(winNow)) return null;
  const qNow = winNow[3].q, qAgo = frQShift(qNow, -4), qAgo2 = frQShift(qNow, -8);
  const qMap = new Map(Q.map(x => [x.q, x]));
  const bMap = new Map(B.map(x => [x.q, x]));
  const cMap = new Map((Cs || []).map(x => [x.q, x]));
  const winAgo = frWindow4(qMap, qAgo);
  const cWinNow = frWindow4(cMap, qNow);
  const hasNi = winNow.every(x => x.ni != null) && (!winAgo || winAgo.every(x => x.ni != null));
  const hasNip = winNow.every(x => x.nip != null) && (!winAgo || winAgo.every(x => x.nip != null));
  const niK = hasNi ? "ni" : hasNip ? "nip" : "ni";
  const niFallback = !hasNi && hasNip;
  const bNow = bMap.get(qNow), bAgo = qAgo ? bMap.get(qAgo) : null, bAgo2 = qAgo2 ? bMap.get(qAgo2) : null;
  const avgA = (a, b) => (a?.assets > 0 && b?.assets > 0 ? (a.assets + b.assets) / 2 : null);
  const aNow = avgA(bNow, bAgo), aAgo = avgA(bAgo, bAgo2);
  const niNow = frSumWin(winNow, niK), niAgo = frSumWin(winAgo, niK);
  const roaNow = niNow != null && aNow > 0 ? (niNow / aNow) * 100 : null;
  const roaAgo = niAgo != null && aAgo > 0 ? (niAgo / aAgo) * 100 : null;
  const ocfNow = frSumWin(cWinNow, "ocf");
  const levNow = bNow?.ncl != null && bNow.assets > 0 ? (bNow.ncl / bNow.assets) * 100 : null;
  const levAgo = bAgo?.ncl != null && bAgo.assets > 0 ? (bAgo.ncl / bAgo.assets) * 100 : null;
  const crNow = bNow?.ca != null && bNow?.cl > 0 ? bNow.ca / bNow.cl : null;
  const crAgo = bAgo?.ca != null && bAgo?.cl > 0 ? bAgo.ca / bAgo.cl : null;
  const capNow = bNow?.capital > 0 ? bNow.capital : null;
  const capAgo = bAgo?.capital > 0 ? bAgo.capital : null;
  const revNow = frSumWin(winNow, "rev"), revAgo = frSumWin(winAgo, "rev");
  const gpNow = frSumWin(winNow, "gp"), gpAgo = frSumWin(winAgo, "gp");
  const gmNow = revNow > 0 && gpNow != null ? (gpNow / revNow) * 100 : null;
  const gmAgo = revAgo > 0 && gpAgo != null ? (gpAgo / revAgo) * 100 : null;
  const atNow = revNow > 0 && aNow > 0 ? revNow / aNow : null;
  const atAgo = revAgo > 0 && aAgo > 0 ? revAgo / aAgo : null;
  const allChecks = [
    { name: "ROA 為正", ok: roaNow != null ? roaNow > 0 : null, detail: roaNow != null ? `近四季 ROA ${roaNow.toFixed(1)}%` : "資料不足" },
    { name: "營業現金流為正", ok: ocfNow != null ? ocfNow > 0 : null, detail: ocfNow != null ? `近四季 ${frYi(ocfNow)}` : "資料不足" },
    { name: "ROA 較去年同期提升", ok: roaNow != null && roaAgo != null ? roaNow > roaAgo : null, detail: roaNow != null && roaAgo != null ? `${roaNow.toFixed(1)}% vs ${roaAgo.toFixed(1)}%` : "資料不足" },
    { name: "營業現金流高於淨利", ok: ocfNow != null && niNow != null ? ocfNow > niNow : null, detail: ocfNow != null && niNow != null ? `${frYi(ocfNow)} vs ${frYi(niNow)}` : "資料不足" },
    { name: "非流動負債比率未上升（以非流動負債計）", finSkip: true, ok: levNow != null && levAgo != null ? levNow <= levAgo : null, detail: levNow != null && levAgo != null ? `${levNow.toFixed(1)}% vs ${levAgo.toFixed(1)}%` : "資料不足" },
    { name: "流動比率較去年同期提升", finSkip: true, ok: crNow != null && crAgo != null ? crNow > crAgo : null, detail: crNow != null && crAgo != null ? `${(crNow * 100).toFixed(0)}% vs ${(crAgo * 100).toFixed(0)}%` : "資料不足" },
    { name: "普通股股本未增加（以股本金額計）", ok: capNow != null && capAgo != null ? capNow <= capAgo : null, detail: capNow != null && capAgo != null ? (capNow <= capAgo ? "股本未稀釋" : `增加 ${frChg(capNow, capAgo).toFixed(1)}%`) : "資料不足" },
    { name: "毛利率較去年同期提升", finSkip: true, ok: gmNow != null && gmAgo != null ? gmNow > gmAgo : null, detail: gmNow != null && gmAgo != null ? `${gmNow.toFixed(1)}% vs ${gmAgo.toFixed(1)}%` : "資料不足" },
    { name: "資產周轉率較去年同期提升", finSkip: true, ok: atNow != null && atAgo != null ? atNow > atAgo : null, detail: atNow != null && atAgo != null ? `${atNow.toFixed(2)} 次 vs ${atAgo.toFixed(2)} 次` : "資料不足" },
  ];
  const checks = opts.isFinancial ? allChecks.filter(x => !x.finSkip) : allChecks;
  const valid = checks.filter(x => x.ok != null);
  const minValid = opts.isFinancial ? 3 : 4;
  if (valid.length < minValid) return null;
  return { passed: valid.filter(x => x.ok).length, total: valid.length, checks, q: qNow, finFiltered: !!opts.isFinancial, niK, ...(niFallback ? { niNote: "合併淨利缺值，改以母公司業主淨利估算" } : {}) };
}
// 財報異常偵測（中性措辭：值得留意／出現背離，不推斷造假）
function frAnomaly(Q, B, Cs, us, opts = {}) {
  const alerts = [];
  let checked = 0;
  const winNow = Array.isArray(Q) && Q.length >= 4 ? Q.slice(-4) : null;
  const hasConsec4 = frIsConsecutive4(winNow);
  const qNow = hasConsec4 ? (winNow[3].q ?? winNow[3].p) : null;
  const qAgo = qNow ? frQShift(qNow, -4) : null;
  const qMap = !us && hasConsec4 ? new Map(Q.map(x => [x.q, x])) : null;
  const winAgo = qMap && qAgo ? frWindow4(qMap, qAgo) : null;
  // 1. 營收 vs 應收帳款／存貨增幅背離（台股，金融股不適用）
  if (!us && !opts.isFinancial && hasConsec4 && winAgo && Array.isArray(B) && B.length) {
    const rev4 = frSumWin(winNow, "rev"), rev4p = frSumWin(winAgo, "rev"), revG = frChg(rev4, rev4p);
    const bMap = new Map(B.map(x => [x.q, x]));
    const bNow = bMap.get(qNow), bAgo = bMap.get(qAgo);
    if (revG != null && bNow && bAgo) {
      if (bNow.ar != null && bAgo.ar > 0) {
        checked++;
        const arG = frChg(bNow.ar, bAgo.ar);
        if (arG != null && arG > 0 && arG - revG >= 15) {
          alerts.push({ title: "應收帳款與營收增幅出現背離", detail: `應收帳款年增 ${frPctTxt(arG)}，高於近四季營收年增 ${frPctTxt(revG)}，值得留意收款天數與帳款回收狀況。` });
        }
      }
      if (bNow.inv != null && bAgo.inv > 0) {
        checked++;
        const invG = frChg(bNow.inv, bAgo.inv);
        if (invG != null && invG > 0 && invG - revG >= 15) {
          alerts.push({ title: "存貨與營收增幅出現背離", detail: `存貨年增 ${frPctTxt(invG)}，高於近四季營收年增 ${frPctTxt(revG)}，值得留意庫存去化與備貨節奏。` });
        }
      }
    }
  }
  // 2. EPS／淨利與營業現金流背離（台股）
  if (!us && hasConsec4 && Array.isArray(Cs) && Cs.length >= 4) {
    const cMap = new Map(Cs.map(x => [x.q, x]));
    const cWinNow = frWindow4(cMap, qNow);
    const cWinAgo = qAgo ? frWindow4(cMap, qAgo) : null;
    const ni4 = frSumWin(winNow, "ni"), ocf4 = frSumWin(cWinNow, "ocf");
    const eps4 = frSumWin(winNow, "eps"), eps4p = frSumWin(winAgo, "eps"), epsG = eps4p > 0 ? frChg(eps4, eps4p) : null;
    const ocf4p = frSumWin(cWinAgo, "ocf"), ocfG = ocf4p > 0 ? frChg(ocf4, ocf4p) : null;
    if (ni4 != null && ocf4 != null) {
      checked++;
      if ((ni4 > 0 && ocf4 < 0) || (ni4 > 0 && ocf4 / ni4 < 0.7 && (epsG == null || epsG >= 0)) || (epsG != null && epsG >= 10 && ocfG != null && ocfG <= -20)) {
        alerts.push({ title: "獲利與營業現金流出現背離", detail: `近四季淨利 ${frYi(ni4)}，但營業現金流為 ${frYi(ocf4)}${ocfG != null ? `（年變動 ${frPctTxt(ocfG)}）` : ""}，值得留意帳面獲利與實際現金流入的落差。` });
      }
    }
  }
  // 3. 三率連續下降（連續 3 季逐季走低，台美股皆適用；金融股略過毛利率）
  if (hasConsec4) {
    const marginPairs = opts.isFinancial ? [["營業利益率", "op"], ["淨利率", "ni"]] : [["毛利率", "gp"], ["營業利益率", "op"], ["淨利率", "ni"]];
    const falling = [];
    for (const [label, k] of marginPairs) {
      const vals = winNow.map(x => (x.rev > 0 && x[k] != null ? (x[k] / x.rev) * 100 : null));
      if (vals.every(v => v != null)) {
        checked++;
        if (vals[0] > vals[1] && vals[1] > vals[2] && vals[2] > vals[3]) {
          falling.push(`${label}（${vals[0].toFixed(1)}% → ${vals[3].toFixed(1)}%）`);
        }
      }
    }
    if (falling.length) {
      alerts.push({ title: "獲利比率連續 3 季走低", detail: `${falling.join("、")}近 4 季呈現連續下降，值得留意成本結構或產品定價變化。` });
    }
  }
  return checked > 0 ? { alerts, checked } : null;
}
// 歷史分位帶：主要指標在自身近 5 年（最多 20 季）中的百分位
function frCalcPct(pts) {
  if (!Array.isArray(pts) || !pts.length) return null;
  const last = pts.at(-1);
  if (last?.v == null || !Number.isFinite(last.v)) return null;
  const clean = pts.slice(-20).filter(x => x && x.v != null && Number.isFinite(x.v));
  if (clean.length < 4) return null;
  const vals = clean.map(x => x.v);
  const cur = clean.at(-1).v, min = Math.min(...vals), max = Math.max(...vals);
  const rank = vals.filter(v => v <= cur).length;
  const pct = Math.round((rank / vals.length) * 100);
  return { cur, min, max, pct, n: clean.length, from: clean[0].label, to: clean.at(-1).label };
}
function frPercentiles(Q, B, F, us, U) {
  const rows = [];
  const add = (name, pts, fmt) => {
    const r = frCalcPct(pts);
    if (r) rows.push({ name, ...r, fmt });
  };
  const ratio = (arr, k) => arr.map(x => ({ label: String(x.q || x.p || ""), v: x.rev > 0 && x[k] != null ? (x[k] / x.rev) * 100 : null }));
  add("毛利率", ratio(Q, "gp"), v => `${v.toFixed(1)}%`);
  add("營業利益率", ratio(Q, "op"), v => `${v.toFixed(1)}%`);
  add("淨利率", ratio(Q, "ni"), v => `${v.toFixed(1)}%`);
  if (!us) {
    const roeSeq = frRoeSeriesTW(Q, B, 20).map(x => ({ label: x.label.length === 4 ? `20${x.label}` : x.label, v: x.v }));
    add("ROE（近四季）", roeSeq, v => `${v.toFixed(1)}%`);
    const epsSrc = Q.filter(x => x.eps != null).length >= 4 ? Q : F;
    add("單季 EPS", epsSrc.map(x => ({ label: String(x.q || ""), v: x.eps })), v => `${v.toFixed(2)} 元`);
  } else if (U?.earn?.length) {
    add("單季 EPS", U.earn.map(x => ({ label: x.y && x.q ? `${x.y}Q${x.q}` : "", v: x.actual })), v => `${v.toFixed(2)} 美元`);
  }
  return rows.length ? rows : null;
}
// 金融股判斷（銀行／保險／金控／證券／期貨：隱藏負債比、流動比率、營運週轉天數、F-Score 不適用項）
function frIsFinancial(C, U, us) {
  if (us) return /bank|insur|financial|broker|capital market|securities|futures/i.test(String(U?.profile?.industry || ""));
  const ind = String(C?.profile?.industry || "").trim(), nm = String(C?.profile?.name || "") + String(C?.profile?.short || "");
  if (/^17$/.test(ind) || /金融|保險|銀行|證券|期貨|票券/.test(ind) || /金控|銀行|商銀|人壽|產險|保險|保經|證券|期貨|票券/.test(nm)) return true;
  return /^(28\d{2}|5876|5880|60\d{2})$/.test(String(C?.code || ""));
}
// 股利歷史與 FCF 覆蓋（台股）
function frDividendTW(C, I) {
  const divs = (C?.dividend || []).filter(x => x && x.y != null && ((x.cash || 0) > 0 || (x.stock || 0) > 0)).sort((a, b) => a.y - b.y);
  const latest = divs.at(-1) || null;
  const incY = C?.income?.length ? +String(C.income.at(-1)?.q || "").slice(0, 4) : 0;
  const perY = I?.per?.length ? +String(I.per.at(-1)?.d || "").slice(0, 4) : 0;
  const refY = Math.max(incY || 0, perY || 0) || new Date(Date.now() + 8 * 3600e3).getUTCFullYear();
  const minY = incY ? Math.min(incY - 1, refY - 2) : refY - 2;
  let streak = 0;
  if (latest && latest.y >= minY) {
    for (let i = divs.length - 1; i >= 0; i--) {
      if (i === divs.length - 1 || divs[i + 1].y - divs[i].y === 1) streak++;
      else break;
    }
  }
  const per = (I?.per || []).filter(x => x && x.d && x.dy != null && x.dy > 0);
  const byYr = new Map();
  for (const x of per) byYr.set(String(x.d).slice(0, 4), x.dy);
  const dySeries = [...byYr.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-6).map(([y, v]) => ({ label: y, v: +v.toFixed(2) }));
  const cs = C?.cash || [];
  const cWin = cs.length >= 4 && frIsConsecutive4(cs.slice(-4)) ? cs.slice(-4) : null;
  const fcf4 = frSumWin(cWin, "fcf");
  const bal = C?.balance || [];
  const bMatch = latest ? [...bal].reverse().find(b => String(b.q || "").startsWith(String(latest.y)) && b.capital > 0) : null;
  const bLast = bal.at(-1);
  const capRef = C?.profile?.capital > 0 ? C.profile.capital : (bLast?.capital > 0 ? bLast.capital : null);
  const par = capRef > 0 && C?.profile?.shares > 0 ? capRef / C.profile.shares : (C?.profile?.par > 0 ? C.profile.par : null);
  const nonPar10 = par != null && Math.abs(par - 10) >= 0.5;
  let shares = null, sharesNote = "";
  if (C?.profile?.shares > 0) {
    shares = C.profile.shares;
    sharesNote = nonPar10 ? `依已發行普通股數（推算面額約 ${par.toFixed(1)} 元）` : "依已發行普通股數估算";
  } else if (!nonPar10) {
    if (bMatch) { shares = bMatch.capital / 10; sharesNote = `依 ${bMatch.q} 股本估算`; }
    else if (bLast?.capital > 0) { shares = bLast.capital / 10; sharesNote = "依最新股本估算"; }
  }
  const totalCashDiv = latest?.cash > 0 && shares > 0 ? latest.cash * shares : null;
  const fcfCover = fcf4 != null && totalCashDiv > 0 ? fcf4 / totalCashDiv : null;
  if (!divs.length && dySeries.length < 2) return null;
  return { streak, rows: divs.slice(-8).reverse(), latest, dySeries: dySeries.length >= 2 ? dySeries : [], fcfCover, fcf4, totalCashDiv, sharesNote };
}
// 股本稀釋（台股近 5 年股本增幅）
function frDilutionTW(B) {
  const caps = (B || []).filter(x => x && x.capital > 0).slice(-20);
  if (caps.length < 2) return null;
  const first = caps[0], last = caps.at(-1);
  const chgPct = frChg(last.capital, first.capital);
  if (chgPct == null) return null;
  return { fromQ: first.q, toQ: last.q, fromCap: first.capital, toCap: last.capital, chgPct, n: caps.length };
}
// 美股 SBC 佔營收比、扣 SBC 調整 FCF、總股東回饋率（鎖定同一期間：同組連續 4 季或最新 10-K 年度，不跨期混算、SBC 缺失不當 0）
function frSbcUS(U) {
  const Q = U?.fin?.q || [], Y = U?.fin?.y || [];
  const q4 = Q.length >= 4 && frIsConsecutive4(Q.slice(-4)) ? Q.slice(-4) : null;
  const yLast = Y.length ? Y.at(-1) : null;
  const pickSamePeriod = keys => {
    if (q4 && keys.every(k => q4.every(x => x[k] != null))) {
      const o = { span: "近四季" };
      for (const k of keys) o[k] = q4.reduce((s, x) => s + x[k], 0);
      return o;
    }
    if (yLast && keys.every(k => yLast[k] != null)) {
      const o = { span: `${yLast.p} 年度` };
      for (const k of keys) o[k] = yLast[k];
      return o;
    }
    return null;
  };
  const sbcP = pickSamePeriod(["sbc", "rev"]);
  const sbcRatio = sbcP && sbcP.rev > 0 ? (sbcP.sbc / sbcP.rev) * 100 : null;
  const fcfP = pickSamePeriod(["ocf", "capex", "sbc"]);
  const fcf = fcfP ? fcfP.ocf - Math.abs(fcfP.capex) : null;
  const adjFcf = fcf != null ? fcf - fcfP.sbc : null;
  const cap = U?.profile?.cap > 0 ? U.profile.cap : null;
  let tsy = null, divYield = null, buybackYield = null, tsySpan = "";
  if (cap) {
    const tsyP = pickSamePeriod(["divPaid", "buyback"]);
    if (tsyP) {
      const divAmt = Math.abs(tsyP.divPaid), bbAmt = Math.abs(tsyP.buyback);
      tsySpan = tsyP.span;
      tsy = ((divAmt + bbAmt) / cap) * 100;
      divYield = (divAmt / cap) * 100;
      buybackYield = (bbAmt / cap) * 100;
    }
  }
  if (sbcRatio == null && adjFcf == null && tsy == null) return null;
  return {
    sbcRatio, sbcVal: sbcP?.sbc ?? null, sbcSpan: sbcP?.span || "",
    fcf, adjFcf, fcfSpan: fcfP?.span || "",
    tsy, tsySpan, divYield, buybackYield,
  };
}
// 歷史估值河流圖（PE／PB 依實際跨度分位帶；虧損、EPS 缺失或最新日無正 PE 切換為 PB；中性措辭）
function frValuationRiver(I, Q, F) {
  const per = (I?.per || []).filter(x => x && x.d);
  if (per.length < 4) return null;
  const eq = (Q || []).filter(x => x.eps != null).length >= 4 ? Q : (F || []);
  const eqWin = eq.length >= 4 && frIsConsecutive4(eq.slice(-4)) ? eq.slice(-4) : null;
  const eps4 = frSumWin(eqWin, "eps");
  const pePts = per.filter(x => x.pe != null && x.pe > 0 && Number.isFinite(x.pe)).map(x => ({ d: x.d, v: x.pe }));
  const pbPts = per.filter(x => x.pb != null && x.pb > 0 && Number.isFinite(x.pb)).map(x => ({ d: x.d, v: x.pb }));
  const lastPer = per.at(-1);
  const lastPeValid = !!(lastPer && lastPer.pe != null && lastPer.pe > 0 && Number.isFinite(lastPer.pe));
  const epsMissing = eps4 == null;
  const loss = epsMissing || eps4 <= 0 || !lastPeValid || pePts.length < 4;
  const mode = loss ? "PB" : "PE";
  const pts = loss ? pbPts : pePts;
  if (pts.length < 4) return null;
  const sorted = pts.map(x => x.v).sort((a, b) => a - b);
  const qtl = p => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))];
  const cur = pts.at(-1).v;
  const rank = sorted.filter(v => v <= cur).length;
  const pct = Math.round((rank / sorted.length) * 100);
  const step = Math.max(1, Math.floor(pts.length / 28));
  const sampled = pts.filter((_, i) => i % step === 0);
  if (sampled.at(-1)?.d !== pts.at(-1).d) sampled.push(pts.at(-1));
  const t0 = Date.parse(pts[0].d), t1 = Date.parse(pts.at(-1).d);
  const spanYears = Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0 ? (t1 - t0) / (365.25 * 86400e3) : 0;
  const spanLabel = spanYears >= 4.5 ? "近 5 年" : spanYears >= 1 ? `近 ${spanYears.toFixed(1)} 年` : `近 ${Math.max(1, Math.round(spanYears * 12))} 個月`;
  const switchReason = !loss ? "" : epsMissing ? "缺近四季 EPS 資料，已切換為股價淨值比 PB" : "近四季虧損或無正本益比，已切換為股價淨值比 PB";
  return {
    mode, switched: loss, switchReason, cur, pct, n: pts.length, spanLabel,
    bands: { p10: qtl(0.1), p25: qtl(0.25), p50: qtl(0.5), p75: qtl(0.75), p90: qtl(0.9) },
    min: sorted[0], max: sorted.at(-1), pts: sampled,
    from: pts[0].d.slice(0, 7), to: pts.at(-1).d.slice(0, 7),
  };
}
// 財報變化白話摘要（規則模板產生，不用 LLM，中性措辭；依季度對齊）
function frPlainSummary(Q, B, Cs, us, U) {
  const lines = [];
  const winNow = Array.isArray(Q) && Q.length >= 4 && frIsConsecutive4(Q.slice(-4)) ? Q.slice(-4) : null;
  const qNow = winNow ? (winNow[3].q ?? winNow[3].p) : (Q?.at(-1)?.q ?? Q?.at(-1)?.p ?? null);
  const qAgo = qNow ? frQShift(qNow, -4) : null;
  const qMap = Array.isArray(Q) ? new Map(Q.map(x => [x.q ?? x.p, x])) : null;
  const winAgo = qMap && qAgo ? frWindow4(qMap, qAgo) : null;
  const rev4 = frSumWin(winNow, "rev"), rev4p = frSumWin(winAgo, "rev"), rg = frChg(rev4, rev4p) ?? (us ? U?.metric?.revG ?? null : null);
  if (rg != null) lines.push(`近四季營收較前一年同期${rg >= 0 ? "成長" : "減少"} ${Math.abs(rg).toFixed(1)}%。`);
  const qNowRow = qNow && qMap ? qMap.get(qNow) : null, qAgoRow = qAgo && qMap ? qMap.get(qAgo) : null;
  const addM = (label, k) => {
    const r = x => (x && x.rev > 0 && x[k] != null ? (x[k] / x.rev) * 100 : null);
    const now = r(qNowRow), ago = r(qAgoRow), d = now != null && ago != null ? now - ago : null;
    if (now == null || d == null) return;
    lines.push(`本季${label}為 ${now.toFixed(1)}%，較去年同期${Math.abs(d) < 0.1 ? "大致持平" : `${d > 0 ? "上升" : "下降"} ${Math.abs(d).toFixed(1)} 個百分點`}。`);
  };
  addM("毛利率", "gp");
  addM("營業利益率", "op");
  addM("淨利率", "ni");
  if (!us) {
    const eps4 = frSumWin(winNow, "eps"), eps4p = frSumWin(winAgo, "eps");
    if (eps4 != null && eps4p != null && eps4p > 0) {
      const eg = frChg(eps4, eps4p);
      if (eg != null) lines.push(`近四季 EPS 合計 ${eps4.toFixed(2)} 元，較前一年同期${eg >= 0 ? "增加" : "減少"} ${Math.abs(eg).toFixed(1)}%。`);
    }
    const cWin = Array.isArray(Cs) && Cs.length >= 4 && frIsConsecutive4(Cs.slice(-4)) ? Cs.slice(-4) : null;
    const fcf4 = frSumWin(cWin, "fcf");
    if (fcf4 != null) lines.push(`近四季自由現金流為 ${frYi(fcf4)}（${fcf4 >= 0 ? "呈淨流入" : "呈淨流出"}）。`);
  } else if (U?.metric?.epsG != null) {
    const eg = +U.metric.epsG;
    lines.push(`近四季 EPS 較前一年同期${eg >= 0 ? "增加" : "減少"} ${Math.abs(eg).toFixed(1)}%。`);
  }
  return lines.length ? lines : null;
}
function frMultiLineSvg(pts, series) {
  const vals = pts.flatMap(p => series.map(s => p[s.k])).filter(v => v != null);
  if (pts.length < 2 || !vals.length) return "";
  const Wv = 600, Hv = 156, Pl = 38, Pr = 16, Pt = 16, Pb = 24;
  const rawMx = Math.max(...vals), rawMn = Math.min(...vals), pad = (rawMx - rawMn) * 0.12 || 2;
  const mx = rawMx + pad, mn = rawMn - pad;
  const X = i => Pl + (i / (pts.length - 1)) * (Wv - Pl - Pr);
  const Y = v => Pt + ((mx - v) / ((mx - mn) || 1)) * (Hv - Pt - Pb);
  const grid = [mx, (mx + mn) / 2, mn].map(v => `<line x1="${Pl}" x2="${Wv - Pr}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line)" stroke-dasharray="3 3"/><text x="${Pl - 4}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end">${v.toFixed(0)}%</text>`).join("");
  const lines = series.map(s => {
    const segs = [];
    let cur = [];
    for (let i = 0; i < pts.length; i++) {
      const v = pts[i][s.k];
      if (v == null) {
        if (cur.length >= 2) segs.push(cur.join(" "));
        cur = [];
      } else {
        cur.push(`${X(i).toFixed(1)},${Y(v).toFixed(1)}`);
      }
    }
    if (cur.length >= 2) segs.push(cur.join(" "));
    const polys = segs.map(seg => `<polyline points="${seg}" fill="none" stroke="${s.c}" stroke-width="1.6"/>`).join("");
    const dots = pts.map((p, i) => (p[s.k] == null ? "" : `<circle cx="${X(i).toFixed(1)}" cy="${Y(p[s.k]).toFixed(1)}" r="2.6" fill="${s.c}"/>`)).join("");
    return polys + dots;
  }).join("");
  const labs = pts.map((p, i) => (pts.length <= 8 || i === pts.length - 1 || i % 2 === (pts.length - 1) % 2 ? `<text x="${X(i).toFixed(1)}" y="${Hv - 6}" text-anchor="middle">${esc(p.label)}</text>` : "")).join("");
  const svg = `<svg class="blsvg" viewBox="0 0 ${Wv} ${Hv}" role="img" aria-label="三率逐季走勢">${grid}${lines}${labs}</svg>`;
  if (typeof xhWrap !== "function") return svg;
  return xhWrap(svg, pts.map((_, i) => X(i)), i => {
    const p = pts[i];
    return `<b>${esc(p.label)}</b>` + series.map(s => (p[s.k] == null ? "" : `<span><i style="background:${s.c}"></i>${esc(s.n)} ${p[s.k].toFixed(1)}%</span>`)).join("");
  });
}
// 財報指標 → 學堂課程（計畫 2a）：只連現有課（tests/unit 核對 LESSONS）；不在表上的指標不出連結。連結文字一律中性，只說明「怎麼看」，不對個股下結論
const FR_LESSON = { "營收成長": "fund-rev", "月營收動能": "fund-rev", "EPS 成長": "fund-rev", "毛利率": "fund-rev", "營業利益率": "fund-rev", "三率趨勢": "fund-rev",
  "配息率": "fund-val", "股利歷史": "fund-val", "估值河流圖": "fund-val", "歷史分位帶": "fund-val" };
// 嵌在主站時外層會送來搜尋索引（含課程 id）；有索引就再核對一次課程存在，沒有索引（獨立頁或尚未送達）只靠上面的靜態表
function frLessonId(name) {
  const id = Object.prototype.hasOwnProperty.call(FR_LESSON, name) ? FR_LESSON[name] : null; if (!id) return null;
  const ls = Array.isArray(W?.iaIdx) ? W.iaIdx.filter(x => x && x.l) : [];
  return !ls.length || ls.some(x => x.l === id) ? id : null;
}
const frLessonLink = name => { const id = frLessonId(name); return id ? `<button type="button" class="frles" data-frles="${esc(id)}">了解「${esc(name)}」怎麼看 ›</button>` : ""; };
// 點連結：主站沿用搜尋面板 gsNav 的做法（先記返回點，再請外層 goLesson），另帶 ret＋目前個股／子分頁，外層按返回鍵一次就重開原個股財報分析；
// 獨立 watch.html 沒有外層，記下要看的課再前往學堂課程頁（返回鍵由瀏覽器回到原本的 watch.html#代號）
function frGoLesson(id) {
  if (typeof EMBED !== "undefined" && EMBED && parent !== window) {
    if (typeof navPush === "function") navPush("replace");
    const c = W.sel && document.getElementById("main")?.classList.contains("show-detail") ? W.sel : null;
    post({ type: "watch-go", lesson: id, ret: true, ...(c ? { stock: { code: c, ...(W.dtab ? { dtab: W.dtab } : {}), ...(W.dtab && typeof dSub === "function" ? { dsub: dSub(W.dtab) } : {}) } } : {}) }); return;
  }
  store.set("lessonId", id); location.href = "index.html#school/learn";
}
function frTrendHtml(T, us) {
  if (!T) return "";
  const parts = [];
  if (T.margins?.length) {
    const ser = [{ k: "gm", n: "毛利率", c: "var(--s1)" }, { k: "om", n: "營益率", c: "var(--s2)" }, { k: "nm", n: "淨利率", c: "var(--s3)" }].filter(s => T.margins.some(p => p[s.k] != null));
    if (ser.length) parts.push(`<div class="frbox"><h5>三率逐季走勢<span class="frleg">${ser.map(s => `<span><i style="background:${s.c}"></i>${s.n}</span>`).join("")}</span></h5>${frMultiLineSvg(T.margins, ser)}</div>`);
  }
  if (T.eps?.length && typeof barLineSvg === "function") {
    parts.push(`<div class="frbox"><h5>逐季 EPS<span class="note">單位：${us ? "美元" : "元"}</span></h5>${barLineSvg(T.eps, { bar: "var(--s2)", fmtV: v => (+v).toFixed(2) })}</div>`);
  }
  if (T.roe?.length && typeof barLineSvg === "function") {
    parts.push(`<div class="frbox"><h5>逐季 ROE（近四季滾動）<span class="note">單位：%</span></h5>${barLineSvg(T.roe, { bar: "var(--s3)", fmtV: v => (+v).toFixed(1) + "%" })}</div>`);
  }
  return parts.length ? `<div class="frsec"><h4>財報趨勢圖${frLessonLink("三率趨勢")}</h4>${parts.join("")}</div>` : "";
}
function frDupontHtml(D) {
  if (!D) return "";
  return `<div class="frsec"><h4>杜邦分析<span class="note">ROE ＝ 淨利率 × 資產周轉率 × 權益乘數</span></h4>
    <div class="frdp">
      <div><span>ROE</span><b>${D.roe.toFixed(1)}%</b><small class="note">近四季淨利 ÷ 平均股東權益</small></div>
      <div><span>淨利率</span><b>${D.npm.toFixed(1)}%</b><small class="note">每百元營收留下的淨利，反映獲利能力</small></div>
      <div><span>資產周轉率</span><b>${D.at.toFixed(2)} 次</b><small class="note">近四季營收 ÷ 平均總資產，反映資產運用效率</small></div>
      <div><span>權益乘數</span><b>${D.em.toFixed(2)} 倍</b><small class="note">平均總資產 ÷ 平均股東權益，反映財務槓桿程度</small></div>
    </div>
    <p class="note">依${D.q ? ` ${esc(D.q)} ` : ""}資料拆解${D.source ? `（${esc(D.source)}）` : ""}：${D.npm.toFixed(1)}% × ${D.at.toFixed(2)} × ${D.em.toFixed(2)} ≈ ${D.roe.toFixed(1)}%。數字呈現獲利能力、資產效率與財務槓桿的組合，不同產業結構差異大，僅供閱讀財報參考。</p></div>`;
}
function frTurnoverHtml(X) {
  if (!X) return "";
  const cccCmp = X.ccc != null && X.cccAvg != null
    ? `近 ${X.cccN} 季均值 ${X.cccAvg.toFixed(1)} 天（${Math.abs(X.cccDiff) < 2 ? "接近自身均值" : X.cccDiff > 0 ? `較均值多 ${X.cccDiff.toFixed(1)} 天，資金週轉較慢` : `較均值少 ${Math.abs(X.cccDiff).toFixed(1)} 天，資金回收較快`}）。`
    : "";
  return `<div class="frsec"><h4>營運週轉天數與現金轉換循環（CCC）<span class="note">${X.q ? `截至 ${esc(X.q)}` : ""}${X.estimated ? "（估算：缺期初餘額，以期末餘額代計）" : ""}</span></h4>
    <div class="frdp">
      ${X.dso != null ? `<div><span>應收帳款週轉天數（DSO）${X.dsoEst ? "（估算）" : ""}</span><b>${X.dso.toFixed(1)} 天</b><small class="note">貨賣出後平均幾天收到現金</small></div>` : ""}
      ${X.dio != null ? `<div><span>存貨週轉天數（DIO）${X.dioEst ? "（估算）" : ""}</span><b>${X.dio.toFixed(1)} 天</b><small class="note">存貨平均放幾天賣出</small></div>` : ""}
      ${X.dpo != null ? `<div><span>應付帳款週轉天數（DPO）${X.dpoEst ? "（估算）" : ""}</span><b>${X.dpo.toFixed(1)} 天</b><small class="note">進貨後平均幾天付款給供應商</small></div>` : ""}
      ${X.ccc != null ? `<div><span>現金轉換循環（CCC）</span><b>${X.ccc.toFixed(1)} 天</b><small class="note">DSO ＋ DIO － DPO</small></div>` : ""}
    </div>
    ${X.ccc != null ? `<p class="note">CCC 表示從付錢買料到賣貨收現平均佔用資金的天數，天數越短代表資金回收越快（負值表示先收現後付款）。${cccCmp}</p>` : ""}</div>`;
}
function frCorePurityHtml(P, us) {
  if (!P) return "";
  const fmtAmt = v => (us ? (Math.abs(v) >= 1e9 ? `${(v / 1e9).toFixed(2)}B 美元` : `${(v / 1e6).toFixed(1)}M 美元`) : frYi(v));
  if (P.loss || P.nearZero) {
    const opDir = P.op4 == null ? "" : P.op4 > 0 ? "盈餘" : P.op4 < 0 ? "虧損" : "打平";
    const nonOpDir = P.nonOp4 > 0 ? "收益" : P.nonOp4 < 0 ? "損失" : "打平";
    const reason = P.loss ? "近四季稅前為虧損，不計算占比解讀" : "近四季稅前淨利接近 0，不以百分比占比解讀";
    return `<div class="frsec"><h4>本業純度<span class="note">${P.q ? `截至 ${esc(P.q)}（近四季）` : "近四季"}</span></h4>
      <div class="frdp">
        ${P.op4 != null ? `<div><span>近四季營業利益（本業）</span><b>${esc(fmtAmt(P.op4))}</b><small class="note">方向：本業${opDir}</small></div>` : ""}
        <div><span>近四季業外損益</span><b>${esc(fmtAmt(P.nonOp4))}</b><small class="note">方向：業外${nonOpDir}</small></div>
        <div><span>近四季稅前損益</span><b>${esc(fmtAmt(P.ebt4))}</b><small class="note">${P.loss ? "稅前虧損" : "稅前淨利近 0"}</small></div>
      </div>
      <p class="note">${reason}，改以金額與方向呈現本業及業外表現。</p></div>`;
  }
  const absNonOp = Math.abs(P.nonOpRatio);
  const desc = absNonOp <= 10 ? "近四季稅前淨利主要來自營業本業，業外損益佔比低。"
    : absNonOp <= 30 ? "近四季獲利包含一定比例的業外損益，閱讀時可留意匯兌、利息或轉投資影響。"
    : "近四季業外損益佔稅前淨利比例較高，獲利受非本業項目影響較明顯。";
  return `<div class="frsec"><h4>本業純度<span class="note">${P.q ? `截至 ${esc(P.q)}（近四季）` : "近四季"}</span></h4>
    <div class="frdp frdp2">
      <div><span>業外損益佔稅前淨利比</span><b>${P.nonOpRatio > 0 ? "+" : ""}${P.nonOpRatio.toFixed(1)}%</b><small class="note">近四季業外損益 ÷ 稅前淨利</small></div>
      ${P.coreRatio != null ? `<div><span>本業營業利益佔比</span><b>${P.coreRatio.toFixed(1)}%</b><small class="note">近四季營業利益 ÷ 稅前淨利</small></div>` : ""}
    </div>
    <p class="note">${desc}</p></div>`;
}
function frFScoreHtml(F) {
  if (!F) return "";
  const maxN = F.finFiltered ? 5 : 9;
  const title = F.finFiltered
    ? `金融股 5 項歷史財報條件檢核 符合 ${F.passed}/${F.total}（共 5 項）`
    : (F.total === 9 ? `9 項歷史財報條件檢核 符合 ${F.passed}/9` : `歷史財報條件檢核 符合 ${F.passed}/${F.total}（共 9 項）`);
  return `<div class="frsec"><h4>${esc(title)}<span class="note">${F.q ? `截至 ${esc(F.q)}` : ""}</span></h4>
    <ul class="frchk">${F.checks.map(x => `<li><span class="frci ${x.ok === true ? "up" : x.ok === false ? "down" : "muted"}">${x.ok === true ? "✓" : x.ok === false ? "✕" : "—"}</span><b>${esc(x.name)}</b><small class="note">${esc(x.detail)}</small></li>`).join("")}</ul>
    <p class="note">${F.niNote ? `${esc(F.niNote)}。` : ""}依公開歷史財報數字逐項核對 Piotroski ${maxN} 項條件${F.finFiltered ? "（金融業已省略 4 項不適用條件）" : ""}，僅反映歷史財務變化，非投資建議。</p></div>`;
}
function frAnomalyHtml(An) {
  if (!An) return "";
  return `<div class="frsec"><h4>財報異常偵測<span class="note">已檢查 ${An.checked} 項</span></h4>
    ${An.alerts.length
      ? `<ul class="fralrt">${An.alerts.map(a => `<li><b>值得留意：${esc(a.title)}</b><small class="note">${esc(a.detail)}</small></li>`).join("")}</ul>`
      : `<p class="note">近期未偵測到明顯背離或三率連續走低（僅依已公開財報數字比對）。</p>`}
    <p class="note">偵測結果僅提示數據出現背離或連續變化，可能來自產業季節性、擴張備貨或產品組合調整，須搭配公司說明判讀。</p></div>`;
}
function frPercentilesHtml(P) {
  if (!P || !P.length) return "";
  return `<div class="frsec"><h4>歷史分位帶<span class="note">對照自身近 5 年（最多 20 季）</span>${frLessonLink("歷史分位帶")}</h4>
    <div class="frpct">${P.map(r => `<div class="frpct-row">
      <div class="frpct-hd"><b>${esc(r.name)}</b><span class="frv">${esc(r.fmt(r.cur))}</span><small class="note">第 ${r.pct} 百分位（${r.from && r.to ? `${esc(r.from)}～${esc(r.to)}，` : ""}${r.n >= 20 ? "近 5 年 20 季" : `近 ${r.n} 季樣本`}）</small></div>
      <div class="frpct-bar"><span class="frpct-track"><i style="left:${Math.max(0, Math.min(100, r.pct))}%"></i></span><div class="frpct-mm note"><span>低 ${esc(r.fmt(r.min))}</span><span>高 ${esc(r.fmt(r.max))}</span></div></div>
    </div>`).join("")}</div></div>`;
}
const frUsd = v => {
  const a = Math.abs(v), s = v < 0 ? "-" : "";
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(1)}M`;
  return `${s}$${Math.round(a).toLocaleString()}`;
};
function frSummaryHtml(S) {
  if (!S || !S.length) return "";
  return `<div class="frsec"><h4>財報變化白話摘要<span class="note">規則模板整理</span></h4>
    <ul class="frsum-list">${S.map(line => `<li>${esc(line)}</li>`).join("")}</ul></div>`;
}
function frDividendHtml(D) {
  if (!D) return "";
  const cards = [];
  if (D.streak > 0) cards.push(`<div><span>連續配發年數</span><b>${D.streak} 年</b><small class="note">依近 8 年公開股利紀錄</small></div>`);
  if (D.latest) cards.push(`<div><span>最新年度股利（${D.latest.y}）</span><b>現金 ${D.latest.cash.toFixed(2)} 元</b><small class="note">${D.latest.stock > 0 ? `股票 ${D.latest.stock.toFixed(2)} 元` : "無股票股利"}</small></div>`);
  if (D.fcfCover != null) cards.push(`<div><span>配息對 FCF 覆蓋倍數（估算）</span><b>${D.fcfCover.toFixed(2)} 倍</b><small class="note">近四季 FCF ${frYi(D.fcf4)} ÷ 估算現金股利總額 ${frYi(D.totalCashDiv)}（${esc(D.sharesNote || "估算")}）</small></div>`);
  const tbl = D.rows.length ? `<div class="cotbl-wrap"><table class="tbl frdiv-tbl"><thead><tr><th>年度</th><th>現金股利（元）</th><th>股票股利（元）</th><th>合計（元）</th></tr></thead><tbody>${D.rows.map(r => `<tr><td>${r.y}</td><td>${r.cash.toFixed(2)}</td><td>${r.stock.toFixed(2)}</td><td>${(r.cash + r.stock).toFixed(2)}</td></tr>`).join("")}</tbody></table></div>` : "";
  const chart = D.dySeries.length >= 2 && typeof barLineSvg === "function"
    ? `<div class="frbox"><h5>歷年殖利率走勢<span class="note">單位：%</span></h5>${barLineSvg(D.dySeries, { bar: "var(--s1)", fmtV: v => (+v).toFixed(2) + "%" })}</div>` : "";
  return `<div class="frsec"><h4>股利歷史與 FCF 覆蓋${frLessonLink("股利歷史")}</h4>${cards.length ? `<div class="frdp${cards.length <= 2 ? " frdp2" : ""}">${cards.join("")}</div>` : ""}${tbl}${chart}</div>`;
}
function frDilutionHtml(D, us) {
  if (!D) return "";
  if (!us) {
    return `<div class="frsec"><h4>股本稀釋觀察<span class="note">${esc(D.fromQ)} → ${esc(D.toQ)}（近 ${D.n} 季）</span></h4>
      <div class="frdp frdp2">
        <div><span>近 5 年股本增幅</span><b>${frPctTxt(D.chgPct)}</b><small class="note">比較最早與最新季底普通股股本</small></div>
        <div><span>股本變化</span><b>${frYi(D.fromCap)} → ${frYi(D.toCap)}</b><small class="note">單位：新台幣元</small></div>
      </div></div>`;
  }
  const cards = [];
  if (D.sbcRatio != null) cards.push(`<div><span>SBC 佔營收比</span><b>${D.sbcRatio.toFixed(1)}%</b><small class="note">${esc(D.sbcSpan)}股權獎酬 ${frUsd(D.sbcVal)}</small></div>`);
  if (D.adjFcf != null) cards.push(`<div><span>扣 SBC 調整後 FCF</span><b>${frUsd(D.adjFcf)}</b><small class="note">${esc(D.fcfSpan)}原 FCF ${frUsd(D.fcf)} 扣除 SBC</small></div>`);
  if (D.tsy != null) {
    const parts = [D.divYield != null ? `股利 ${D.divYield.toFixed(2)}%` : "", D.buybackYield != null ? `回購 ${D.buybackYield.toFixed(2)}%` : ""].filter(Boolean).join("＋");
    cards.push(`<div><span>總股東回饋率</span><b>${D.tsy.toFixed(2)}%</b><small class="note">${D.tsySpan ? `${esc(D.tsySpan)}：` : ""}${parts || "（股利＋回購）÷ 市值"}</small></div>`);
  }
  return cards.length ? `<div class="frsec"><h4>股本稀釋、SBC 與股東回饋</h4><div class="frdp${cards.length <= 2 ? " frdp2" : ""}">${cards.join("")}</div></div>` : "";
}
function frValuationRiverSvg(V) {
  const pts = V.pts;
  if (pts.length < 2) return "";
  const Wv = 600, Hv = 160, Pl = 42, Pr = 16, Pt = 16, Pb = 24;
  const all = [...pts.map(p => p.v), V.bands.p10, V.bands.p90];
  const rawMx = Math.max(...all), rawMn = Math.min(...all), pad = (rawMx - rawMn) * 0.12 || 1;
  const mx = rawMx + pad, mn = Math.max(0, rawMn - pad);
  const X = i => Pl + (i / (pts.length - 1)) * (Wv - Pl - Pr);
  const Y = v => Pt + ((mx - v) / ((mx - mn) || 1)) * (Hv - Pt - Pb);
  const band = (hi, lo, op) => `<rect x="${Pl}" y="${Y(hi).toFixed(1)}" width="${Wv - Pl - Pr}" height="${Math.max(1, Y(lo) - Y(hi)).toFixed(1)}" fill="var(--s2)" opacity="${op}"/>`;
  const bandsSvg = band(V.bands.p90, V.bands.p10, "0.08") + band(V.bands.p75, V.bands.p25, "0.12");
  const midLine = `<line x1="${Pl}" x2="${Wv - Pr}" y1="${Y(V.bands.p50).toFixed(1)}" y2="${Y(V.bands.p50).toFixed(1)}" stroke="var(--line)" stroke-dasharray="4 3"/>`;
  const ticks = [V.bands.p90, V.bands.p50, V.bands.p10].map(v => `<text x="${Pl - 4}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end">${v.toFixed(1)}</text>`).join("");
  const poly = pts.map((p, i) => `${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).join(" ");
  const lastX = X(pts.length - 1).toFixed(1), lastY = Y(pts.at(-1).v).toFixed(1);
  const labs = [0, Math.floor((pts.length - 1) / 2), pts.length - 1].map(i => `<text x="${X(i).toFixed(1)}" y="${Hv - 6}" text-anchor="middle">${esc(pts[i].d.slice(0, 7))}</text>`).join("");
  return `<svg class="blsvg" viewBox="0 0 ${Wv} ${Hv}" role="img" aria-label="歷史估值河流圖">${bandsSvg}${midLine}${ticks}<polyline points="${poly}" fill="none" stroke="var(--s1)" stroke-width="1.8"/><circle cx="${lastX}" cy="${lastY}" r="3.2" fill="var(--s1)"/>${labs}</svg>`;
}
function frValuationHtml(V) {
  if (!V) return "";
  const note = V.switched ? `（${V.switchReason || "近四季虧損或無正本益比，已切換為股價淨值比 PB"}）` : "";
  return `<div class="frsec"><h4>歷史估值河流圖（${esc(V.mode)}）<span class="note">${esc(V.from)}～${esc(V.to)}</span>${frLessonLink("估值河流圖")}</h4>
    <p class="frval-txt">目前 ${esc(V.mode)} <b>${V.cur.toFixed(2)} 倍</b>，位於${esc(V.spanLabel || "歷史區間")}第 <b>${V.pct}</b> 百分位。${esc(note)}</p>
    ${frValuationRiverSvg(V)}
    <p class="note">分位帶參考：P10 ${V.bands.p10.toFixed(1)} ／ P25 ${V.bands.p25.toFixed(1)} ／ 中位數 ${V.bands.p50.toFixed(1)} ／ P75 ${V.bands.p75.toFixed(1)} ／ P90 ${V.bands.p90.toFixed(1)} 倍（共 ${V.n} 筆歷史資料，僅呈現歷史區間分布）。</p></div>`;
}
function frCredibilityHtml(A, c, us) {
  const upd = A.fetchedAt ? `本次資料取得時間：${String(A.fetchedAt).slice(0, 16).replace("T", " ")} UTC` : (A.q ? `財報截至 ${A.q}` : "—");
  const unit = us ? "美元（USD）" : "新台幣（元／億）";
  const singleNote = us
    ? (A.hasDerivedQ ? "部分 Q4 數據為年報（10-K）扣除前三季推算之單季化計算值" : "損益表為 SEC 申報單季數據")
    : "現金流量表原始申報為當年累計，本頁已換算為單季化計算值";
  const srcUrl = us
    ? `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&${A.cik ? `CIK=${encodeURIComponent(A.cik)}` : `ticker=${encodeURIComponent(c)}`}&type=10-&dateb=&owner=include&count=40`
    : `https://mops.twse.com.tw/mops/web/t164sb03?encodeURIComponent=1&step=1&firstin=1&off=1&keyword4=&code1=&TYPEK2=&checkbtn=&queryName=co_id&inpuType=co_id&TYPEK=all&co_id=${encodeURIComponent(c)}`;
  const srcLabel = us ? "SEC EDGAR 原始申報 ↗" : "公開資訊觀測站（MOPS）↗";
  return `<div class="frsec frmeta"><h4>資料可信度與來源</h4>
    <div class="frmeta-grid">
      <div><span>最新財報／取得時間</span><b>${esc(A.q || "—")}</b><small class="note">${esc(upd)}</small></div>
      <div><span>金額單位</span><b>${esc(unit)}</b><small class="note">${esc(A.source || (us ? "SEC EDGAR、Finnhub" : "公開資訊觀測站、證交所"))}</small></div>
      <div><span>單季化計算標示</span><b>${us && !A.hasDerivedQ ? "原始單季" : "含單季化計算值"}</b><small class="note">${esc(singleNote)}</small></div>
    </div>
    <p class="note">原始申報查詢：<a target="_blank" rel="noopener" href="${srcUrl}">${srcLabel}</a></p></div>`;
}
// 台股：損益（單季、元）、資產負債（季底）、現金流（單季）、股利、月營收
function frTW(C, I) {
  const Q = (C?.income || []).filter(x => x.rev != null), B = C?.balance || [], Cs = C?.cash || [], R = I?.revenue || [], F = I?.fin || [], out = [];
  const rev4 = frSum(Q, "rev", 4), rev4p = frSum(Q, "rev", 4, 4), rg = frChg(rev4, rev4p);
  if (rg != null) out.push(["營收成長", frPctTxt(rg), frGrade(rg, 10, 0), "近四季營收合計和前四季比。10% 以上算成長快，負的代表生意在縮小。"]);
  const R3 = R.slice(-3).filter(r => r.yoy != null), ry = R3.length === 3 ? R3.reduce((s, r) => s + r.yoy, 0) / 3 : null;
  if (ry != null) out.push(["月營收動能", frPctTxt(ry), frGrade(ry, 10, -5), `最近三個月（${R3[0].ym.replace("-", "/")}～${R3[2].ym.replace("-", "/")}）營收年增率平均，比季報早反映生意變化。`]);
  const EQ = Q.filter(x => x.eps != null).length >= 8 ? Q : F, eps4 = frSum(EQ, "eps", 4), eps4p = frSum(EQ, "eps", 4, 4), eg = eps4p != null && eps4p > 0 ? frChg(eps4, eps4p) : null;
  if (eps4 != null) out.push(["EPS 成長", `近四季 ${eps4.toFixed(2)} 元${eg != null ? `（${frPctTxt(eg)}）` : ""}`, eps4 <= 0 ? "弱" : eg == null ? "中" : frGrade(eg, 10, 0), "近四季每股盈餘合計和前四季比；虧損或衰退要先弄清楚原因（一次性損失還是本業變差）。"]);
  out.push(frMarginItem("毛利率", frMargin(Q, "gp"), "毛利"), frMarginItem("營業利益率", frMargin(Q, "op"), "營業利益"));
  const ni4 = frSum(Q, Q.every(x => x.nip != null) ? "nip" : "ni", 4), eqK = B.at(-1)?.parentEq != null ? "parentEq" : "equity", eqA = B.at(-1)?.[eqK], eqB = B.at(-5)?.[eqK] ?? B[0]?.[eqK];
  const roe = ni4 != null && eqA > 0 ? (ni4 / ((eqA + (eqB > 0 ? eqB : eqA)) / 2)) * 100 : null;
  if (roe != null) out.push(["ROE 股東權益報酬率", `${roe.toFixed(1)}%`, frGrade(roe, 15, 8), "近四季淨利 ÷ 平均股東權益：公司拿股東的錢一年賺幾 %。15% 以上很好，8% 以下偏低。"]);
  const fin = frIsFinancial(C, null, false);
  const b = B.at(-1), debt = b?.assets ? (b.liab / b.assets) * 100 : null, cr = b?.ca != null && b?.cl ? (b.ca / b.cl) * 100 : null;
  if (!fin && debt != null) out.push(["負債比", `${debt.toFixed(1)}%`, frGrade(debt, 50, 70, true), `總負債 ÷ 總資產（${b.q}）。50% 以下穩健；銀行、保險本來就靠負債營運，負債比 90% 以上是正常的。`]);
  if (!fin && cr != null) out.push(["流動比率", `${cr.toFixed(0)}%`, frGrade(cr, 150, 100), "流動資產 ÷ 流動負債：一年內能變現的資產夠不夠還一年內到期的債。100% 以下短期資金比較緊。"]);
  const ocf4 = frSum(Cs, "ocf", 4), q4 = frSum(Q, "ni", 4), fcf4 = frSum(Cs, "fcf", 4), cq = ocf4 != null && q4 > 0 ? ocf4 / q4 : null;
  if (cq != null) out.push(["獲利含金量", `${cq.toFixed(2)} 倍`, frGrade(cq, 1, 0.7), "近四季營業現金流 ÷ 淨利。大於 1 代表賺的是真的收到的現金；長期小於 1 要留意應收帳款、存貨堆積。"]);
  if (fcf4 != null) out.push(["自由現金流", frYi(fcf4), fcf4 > 0 ? "優" : "弱", "近四季營業現金流扣掉資本支出。正的才有餘力配息、還債；擴廠期間短暫為負不一定是壞事。"]);
  const dv = (C?.dividend || []).at(-1), payout = dv && eps4 > 0 ? (dv.cash / eps4) * 100 : null;
  if (payout != null) out.push(["配息率", `${payout.toFixed(0)}%`, payout > 100 ? "弱" : payout >= 30 ? "優" : "中", `最近一次現金股利 ${dv.cash} 元（${dv.y} 年度）÷ 近四季 EPS。超過 100% 代表配的比賺的多，難以持續。`]);
  const mSrc = Q.some(x => x.gp != null || x.op != null || x.ni != null) ? Q.slice(-12) : F.slice(-12);
  const epsSrc = (Q.filter(x => x.eps != null).length >= 2 ? Q : F).filter(x => x.eps != null).slice(-12);
  const trend = {
    margins: frMarginSeries(mSrc, "q"),
    eps: epsSrc.length >= 2 ? epsSrc.map(x => ({ label: String(x.q).slice(2), v: x.eps })) : [],
    roe: frRoeSeriesTW(Q, B),
  };
  return frWrap(out.filter(Boolean), Q.at(-1)?.q, {
    trend, dupont: frDupontTW(Q, B), turnover: fin ? null : frTurnoverTW(Q, B),
    purity: frCorePurity(Q), fscore: frFScoreTW(Q, B, Cs, { isFinancial: fin }), anomaly: frAnomaly(Q, B, Cs, false, { isFinancial: fin }),
    percentiles: frPercentiles(Q, B, F, false),
    summary: frPlainSummary(Q, B, Cs, false),
    dividend: frDividendTW(C, I),
    dilution: frDilutionTW(B),
    valuation: frValuationRiver(I, Q, F),
    finHidden: fin ? ["負債比", "流動比率", "營運週轉天數／CCC", "F-Score 不適用項（負債／流動比率／毛利率／資產周轉率）"] : null,
    fetchedAt: C?.fetchedAt || null, source: C?.source || null,
  });
}
// 美股：SEC 季報（美元）＋Finnhub 指標（已是 %）
function frUS(U) {
  const Q = (U?.fin?.q || []).filter(x => x.rev != null), M = U?.metric || {}, E = (U?.earn || []).filter(x => x.surp != null), out = [];
  const rg = frChg(frSum(Q, "rev", 4), frSum(Q, "rev", 4, 4)) ?? M.revG ?? null;
  if (rg != null) out.push(["營收成長", frPctTxt(rg), frGrade(rg, 10, 0), "近四季營收和前四季比（季報不夠時用 Finnhub 的近四季年增）。"]);
  if (M.epsG != null) out.push(["EPS 成長", frPctTxt(M.epsG), frGrade(M.epsG, 10, 0), "近四季每股盈餘年增（Finnhub）。"]);
  const gm = frMargin(Q, "gp"), om = frMargin(Q, "op");
  out.push(gm.now != null ? frMarginItem("毛利率", gm, "毛利") : M.gm != null ? ["毛利率", `${(+M.gm).toFixed(1)}%`, "中", "近四季毛利 ÷ 營收（Finnhub）。"] : null);
  out.push(om.now != null ? frMarginItem("營業利益率", om, "營業利益") : M.om != null ? ["營業利益率", `${(+M.om).toFixed(1)}%`, "中", "近四季營業利益 ÷ 營收（Finnhub）。"] : null);
  const fin = frIsFinancial(null, U, true);
  if (M.roe != null) out.push(["ROE 股東權益報酬率", `${(+M.roe).toFixed(1)}%`, frGrade(M.roe, 15, 8), "近四季淨利 ÷ 股東權益。大量買回庫藏股的公司權益很小，ROE 會被放大。"]);
  if (!fin && M.de != null) out.push(["負債權益比", `${(+M.de).toFixed(2)} 倍`, frGrade(M.de, 1, 2, true), "總負債 ÷ 股東權益（Finnhub）。1 倍以下穩健；銀行、公用事業本來就高。"]);
  if (!fin && M.cr != null) out.push(["流動比率", `${(+M.cr).toFixed(2)} 倍`, frGrade(M.cr, 1.5, 1), "流動資產 ÷ 流動負債。1 倍以下短期資金比較緊（現金多的大公司例外）。"]);
  if (E.length) { const n = E.filter(x => x.surp > 0).length; out.push(["財報優於預期", `${n}／${E.length} 季`, n / E.length >= 0.75 ? "優" : n / E.length >= 0.5 ? "中" : "弱", "最近幾季 EPS 比分析師預估高的次數。常常優於預期代表公司財測保守、執行力好。"]); }
  const epsUS = (U?.earn || []).filter(x => x.actual != null).slice(-8);
  const trend = {
    margins: frMarginSeries(Q.slice(-8), "p"),
    eps: epsUS.length >= 2 ? epsUS.map(x => ({ label: `${String(x.y).slice(2)}Q${x.q}`, v: x.actual })) : [],
    roe: [],
  };
  return frWrap(out.filter(Boolean), Q.at(-1)?.p, {
    trend, dupont: frDupontUS(M), turnover: null,
    purity: frCorePurity(Q), fscore: null, anomaly: frAnomaly(Q, [], [], true, { isFinancial: fin }),
    percentiles: frPercentiles(Q, [], [], true, U),
    summary: frPlainSummary(Q, [], [], true, U),
    dividend: null,
    dilution: frSbcUS(U),
    valuation: null,
    finHidden: fin ? ["負債權益比", "流動比率"] : null,
    fetchedAt: U?.fetchedAt || null, source: U?.source || null,
    cik: U?.cik || null, hasDerivedQ: Q.some(x => x.derived),
  });
}
const frYi = v => (Math.abs(v) >= 1e8 ? `${(v / 1e8).toLocaleString(undefined, { maximumFractionDigits: 1 })} 億` : `${Math.round(v / 1e4).toLocaleString()} 萬`);
function frWrap(items, q, extra = {}) {
  const n = g => items.filter(x => x[2] === g).length, good = n("優"), bad = n("弱");
  const tone = !items.length ? "" : good - bad >= 3 ? "財務體質偏強" : bad - good >= 2 ? "財務體質偏弱" : "財務體質普通";
  const pick = g => items.filter(x => x[2] === g).slice(0, 3).map(x => x[0]).join("、");
  const sum = items.length ? `${tone}（優 ${good} 項、弱 ${bad} 項）。${good ? `強項：${pick("優")}。` : ""}${bad ? `要留意：${pick("弱")}。` : ""}` : "";
  return { items, q, sum, tone, ...extra };
}
// 畫面：總評＋每一項＋趨勢圖＋杜邦分析＋週轉天數／CCC＋本業純度＋9項檢核＋異常偵測＋歷史分位帶＋資料可信度＋下載按鈕
function frView(A, c, us) {
  const dl = `<div class="frdl"><button type="button" class="btn sm" data-frdl="${esc(c)}">⬇ 下載財報 CSV</button>${frLinks(c, us)}</div>`;
  const finNote = A.finHidden?.length ? `<p class="frfin-note note">已隱藏${esc(A.finHidden.join("、"))}（此指標不適用於金融業）。</p>` : "";
  const hasTrend = !!(A.trend && (A.trend.margins?.length || A.trend.eps?.length || A.trend.roe?.length));
  if (!A.items.length && !A.summary && !hasTrend && !A.valuation && !A.dividend && !A.dilution && !A.dupont && !A.turnover && !A.purity && !A.fscore && !A.anomaly && !A.percentiles) return `<p class="note">財報資料不夠，無法分析。</p>${dl}`;
  const extra = frSummaryHtml(A.summary) + frTrendHtml(A.trend, us) + frValuationHtml(A.valuation)
    + frDividendHtml(A.dividend) + frDilutionHtml(A.dilution, us)
    + frDupontHtml(A.dupont) + frTurnoverHtml(A.turnover)
    + frCorePurityHtml(A.purity, us) + frFScoreHtml(A.fscore) + frAnomalyHtml(A.anomaly)
    + frPercentilesHtml(A.percentiles) + frCredibilityHtml(A, c, us);
  return `${A.items.length ? `<p class="frsum ${A.tone.includes("強") ? "up" : A.tone.includes("弱") ? "down" : ""}">${esc(A.sum)}</p>
    ${finNote}<ul class="frlist">${A.items.map(([k, v, g, t]) => `<li><span class="frg ${g === "優" ? "up" : g === "弱" ? "down" : "muted"}">${g}</span><b>${esc(k)}</b><span class="frv">${esc(v)}</span><small class="note">${esc(t)}</small>${frLessonLink(k)}</li>`).join("")}</ul>` : finNote}${extra}${dl}
    <p class="note">依${A.q ? ` ${esc(A.q)} 為止的` : ""}財報數字照公式計算，「優／中／弱」是一般經驗值，不同產業標準不同；只是整理，不是投資建議。</p>`;
}
function frLinks(c, us) {
  if (us) { const cik = W.usi?.code === c ? W.usi.cik : FR.us[c]?.cik;
    return `<a class="btn sm" target="_blank" rel="noopener" href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&${cik ? `CIK=${encodeURIComponent(cik)}` : `ticker=${encodeURIComponent(c)}`}&type=10-&dateb=&owner=include&count=40">SEC 申報（10-Q／10-K）↗</a>`; }
  const y = new Date(Date.now() + 8 * 3600e3).getUTCFullYear() - 1911; // 台北的年份（#393 FIN-07：用瀏覽器時區，海外使用者跨年那幾小時會差一年）
  return `<a class="btn sm" target="_blank" rel="noopener" href="https://doc.twse.com.tw/server-java/t57sb01?step=1&colorchg=1&co_id=${encodeURIComponent(c)}&year=${y}&mtype=A">官方財報 PDF ↗</a><a class="btn sm" target="_blank" rel="noopener" href="https://doc.twse.com.tw/server-java/t57sb01?step=1&colorchg=1&co_id=${encodeURIComponent(c)}&year=${y - 1}&mtype=A">去年 ↗</a>`;
}
// CSV：一個檔案分段放各張表，數字不加千分位，Excel 打開就能算
const frCell = v => (v == null ? "" : typeof v === "number" ? String(Math.round(v * 100) / 100) : /[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const frRows = (title, head, rows) => (rows.length ? [[title], head, ...rows, []] : []);
const frR = (a, b) => (a != null && b ? (a / b) * 100 : null);
function frCsv(c, us) {
  let L;
  if (us) { const U = W.usi?.code === c ? W.usi : FR.us[c], Q = U?.fin?.q || [], Y = U?.fin?.y || [], H = ["期間", "營收", "毛利", "營業利益", "淨利", "毛利率%", "淨利率%"], row = r => [r.p, r.rev, r.gp, r.op, r.ni, frR(r.gp, r.rev), frR(r.ni, r.rev)];
    L = [[`${c} 財報（單位：美元；來源：SEC EDGAR、Finnhub）`], [], ...frRows("單季損益", H, Q.map(row)), ...frRows("年度損益", H, Y.map(row)),
      ...frRows("EPS 實際與預估", ["年", "季", "實際 EPS", "預估 EPS", "驚喜%"], (U?.earn || []).map(x => [x.y, x.q, x.actual, x.est, x.surp])),
      ...frRows("指標（近四季）", ["項目", "數值"], Object.entries(U?.metric || {}).map(([k, v]) => [k, v]))]; }
  else { const C = W.co?.code === c ? W.co : FR.co[c], I = W.info?.code === c ? W.info : ER().tr[c];
    L = [[`${c} 財報（單位：新台幣元；來源：公開資訊觀測站、證交所）`], [],
      ...frRows("單季損益", ["季度", "營收", "毛利", "營業利益", "稅後淨利", "歸屬母公司淨利", "EPS", "毛利率%", "營益率%", "淨利率%"], (C?.income || []).map(r => [r.q, r.rev, r.gp, r.op, r.ni, r.nip, r.eps, frR(r.gp, r.rev), frR(r.op, r.rev), frR(r.ni, r.rev)])),
      ...frRows("資產負債（季底）", ["季度", "總資產", "總負債", "權益", "流動資產", "流動負債", "負債比%", "流動比率%"], (C?.balance || []).map(r => [r.q, r.assets, r.liab, r.equity, r.ca, r.cl, frR(r.liab, r.assets), frR(r.ca, r.cl)])),
      ...frRows("現金流（單季）", ["季度", "營業現金流", "投資現金流", "籌資現金流", "資本支出", "自由現金流"], (C?.cash || []).map(r => [r.q, r.ocf, r.icf, r.fin, r.capex, r.fcf])),
      ...frRows("月營收", ["年月", "營收", "月增%", "年增%"], (I?.revenue || []).map(r => [r.ym, r.rev, r.mom, r.yoy])),
      ...frRows("股利", ["股利所屬年度", "現金股利（元）", "股票股利（元）"], (C?.dividend || []).map(r => [r.y, r.cash, r.stock]))]; }
  return L.map(r => r.map(frCell).join(",")).join("\r\n");
}
const FR = { co: {}, us: {} };
function frDownload(c, us) {
  const csv = frCsv(c, us); if (csv.split("\r\n").length < 6) { toast("這檔還沒有可以下載的財報資料"); return; }
  dlBlob(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }), `${c}-financials.csv`); toast("已下載財報 CSV（Excel 可以直接開）");
}
// 情報局「財報」展開的公司：美股直接用走勢圖已抓的 /api/usinfo；台股按了才抓 /api/company（次數有上限）
function frEarn(c, us, J) {
  if (us) { FR.us[c] = J; return `<h4>財報分析<span class="note">SEC 季報＋Finnhub 指標</span></h4>${frView(frUS(J), c, true)}`; }
  const C = FR.co[c];
  if (!C) return `<div class="frdl"><button type="button" class="btn sm" data-frco="${esc(c)}">財報分析與下載 ›</button></div>`;
  if (C.loading) return `<p class="note">載入損益表、資產負債表、現金流量表…</p>`;
  if (C.err || C.ok === false) return `<p class="note">⚠︎ ${esc(C.err || C.error || "拿不到財報")}</p>`;
  return `<h4>財報分析<span class="note">損益、資產負債、現金流</span></h4>${frView(frTW(C, J), c, false)}${typeof epTW === "function" ? epTW(c, C) : ""}`;
}
async function frLoadCo(c) {
  if (FR.co[c] && !FR.co[c].err) return; FR.co[c] = { loading: true }; if (W.lt === "earn") renderList();
  try { FR.co[c] = await getJ(`/api/company?code=${encodeURIComponent(c)}`); } catch (e) { FR.co[c] = { err: e.message }; }
  if (W.lt === "earn") renderList();
}
Object.assign(SX, {
  fana: () => {
    if (isUSStk(W.sel)) { const w = usWait(); if (w) return w; return `<div class="tw-p">${sxH("財報分析", "SEC 季報＋Finnhub 指標")}${frView(frUS(W.usi), W.sel, true)}</div>`; }
    const C = sxC(), I = sxI(); if (!C) return sxLoad(W.co?.err);
    return `<div class="tw-p">${sxH("財報分析", "損益、資產負債、現金流、月營收")}${frView(frTW(C, I), W.sel, false)}</div>`;
  },
});
// 本檔是分頁用到才載入（LAZY.earn）：重新整理、從學堂按返回或在載入前切到「財報分析」時，sxRender 可能先跑而 SX.fana 還沒定義（直接 return、不清掉舊內容），載入後補畫一次
if (typeof sxRender === "function" && typeof isSxSub === "function" && typeof dSub === "function" && W.sel && isSxSub() && dSub() === "fana") sxRender(); // #sxBox 可能還留著上一個子頁的內容，一律補畫
document.addEventListener("click", e => {
  const d = e.target.closest("[data-frdl]"); if (d) { e.stopPropagation(); return frDownload(d.dataset.frdl, !isTW(d.dataset.frdl)); }
  const b = e.target.closest("[data-frco]"); if (b) { e.stopPropagation(); frLoadCo(b.dataset.frco); }
  const l = e.target.closest("[data-frles]"); if (l) { e.stopPropagation(); frGoLesson(l.dataset.frles); }
}, true);
{ const css = document.createElement("style"); css.textContent = `.frsum { margin: 6px 0 8px; font-weight: 500; line-height: 1.5; }
.frlist { list-style: none; margin: 0; padding: 0; } .frlist li { display: grid; grid-template-columns: 2.2em minmax(0, 1fr) auto; gap: 2px 8px; align-items: baseline; padding: 7px 0; border-top: 1px solid var(--line); }
.frlist li:first-child { border-top: 0; } .frlist b { font-weight: 500; font-size: 14px; } .frlist .frv { font: 500 14px var(--font-num); text-align: right; white-space: nowrap; }
.frlist small { grid-column: 2 / -1; font-size: 12px; line-height: 1.45; } .frg { font-size: 12px; text-align: center; border-radius: 4px; padding: 1px 0; background: var(--surface-2); }
.frdl { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 4px; } .frdl .btn { text-decoration: none; }
.frles { grid-column: 2 / -1; justify-self: start; display: inline-flex; align-items: center; min-height: 32px; margin: 0; padding: 4px 0; border: 0; background: none; color: var(--muted); font: inherit; font-size: 12px; font-weight: 400; text-align: left; text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 3px; cursor: pointer; }
.frles:hover, .frles:focus-visible { color: var(--ink); } .frsec h4 .frles { margin-left: auto; min-height: 28px; padding: 2px 0; }
.frsec { margin: 14px 0 6px; padding-top: 10px; border-top: 1px solid var(--line); }
.frsec h4 { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; margin: 0 0 8px; font-size: 14px; }
.frbox { margin: 0 0 10px; } .frbox h5 { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; margin: 0 0 4px; font-size: 13px; font-weight: 500; }
.frleg { display: inline-flex; flex-wrap: wrap; gap: 8px; font-size: 12px; font-weight: 400; color: var(--muted); }
.frleg span { display: inline-flex; align-items: center; gap: 4px; } .frleg i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; }
.frdp { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 0 0 6px; }
.frdp.frdp2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.frdp > div { background: var(--surface-2); border-radius: 6px; padding: 8px 10px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.frdp span { font-size: 12px; color: var(--muted); } .frdp b { font: 600 15px var(--font-num); } .frdp small { font-size: 11px; line-height: 1.4; }
.frchk, .fralrt { list-style: none; margin: 0 0 6px; padding: 0; }
.frchk li { display: grid; grid-template-columns: 1.5em minmax(0, 1fr) auto; gap: 2px 8px; align-items: baseline; padding: 5px 0; border-top: 1px solid var(--line); }
.frchk li:first-child { border-top: 0; } .frchk .frci { font-weight: 600; text-align: center; } .frchk b { font-size: 13px; font-weight: 500; }
.fralrt li { background: var(--surface-2); border-radius: 6px; padding: 8px 10px; margin: 0 0 6px; display: flex; flex-direction: column; gap: 2px; }
.fralrt b { font-size: 13px; font-weight: 500; }
.frpct { display: flex; flex-direction: column; gap: 8px; margin: 0 0 6px; }
.frpct-hd { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; margin-bottom: 4px; } .frpct-hd b { font-size: 13px; font-weight: 500; } .frpct-hd .frv { font: 500 13px var(--font-num); }
.frpct-track { position: relative; display: block; height: 6px; border-radius: 3px; background: var(--surface-2); }
.frpct-track i { position: absolute; top: 50%; width: 10px; height: 10px; border-radius: 50%; background: var(--s2); transform: translate(-50%, -50%); }
.frpct-mm { display: flex; justify-content: space-between; font-size: 11px; margin-top: 2px; }
.frmeta-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 0 0 6px; }
.frmeta-grid > div { background: var(--surface-2); border-radius: 6px; padding: 8px 10px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.frmeta-grid span { font-size: 12px; color: var(--muted); } .frmeta-grid b { font-size: 13px; font-weight: 500; } .frmeta-grid small { font-size: 11px; line-height: 1.4; }
.frfin-note { margin: 4px 0 8px; padding: 6px 10px; border-radius: 6px; background: var(--surface-2); }
.frsum-list { margin: 0 0 6px; padding-left: 18px; font-size: 13px; line-height: 1.6; }
.frdiv-tbl { width: 100%; margin: 6px 0 10px; font-size: 12px; } .frdiv-tbl td, .frdiv-tbl th { text-align: right; } .frdiv-tbl td:first-child, .frdiv-tbl th:first-child { text-align: left; }
.frval-txt { margin: 0 0 8px; font-size: 13px; line-height: 1.5; }
@media (max-width: 640px) { .frdp, .frmeta-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 420px) { .frlist li { grid-template-columns: 2.2em minmax(0, 1fr); } .frlist .frv { grid-column: 2; text-align: left; } .frdp.frdp2, .frmeta-grid { grid-template-columns: 1fr; } .frchk li { grid-template-columns: 1.5em minmax(0, 1fr); } .frchk small { grid-column: 2; } }`; document.head.appendChild(css); }
