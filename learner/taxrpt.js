/* 年度報稅彙整：從交易紀錄整理某一年的現金股利、已扣稅款、已實現損益、手續費與證交稅，給申報綜合所得稅、最低稅負制時對帳用。
   純函式，不讀寫存檔、不連網、不輸出 console、不用 AI。瀏覽器裡是 window.KLTaxRpt；測試用 node 的 vm 載入。說明：docs/portfolio/TAX_REPORT.md
   輸入：KLLedger.buildReconciledLedger（或 buildLedger）的結果 L（用 positions[].history 的已實現與股息，和投資組合同一口徑）、
        交易清單 txs（股息的總額與扣繳要從交易本身讀）、年份 year、美元兌台幣 fx（只用來估海外所得有沒有到 100 萬，沒有就不換算）。
   口徑：
   · 台股現金股利：總額＝交易金額，扣款＝交易的「稅」欄（通常是二代健保補充保費）；單筆 2 萬元以上、帳本沒記扣款的列出來提醒（可能被扣了 2.11% 沒記）。
   · 配息組成（FIN-07，交易的選填欄位 mix，依投信收益分配通知書）：有填的那筆，股利所得（54C）、利息所得（5A）各自單次滿 2 萬元才扣 2.11%，
     收益平準金、已實現資本利得免稅也不扣補充保費；沒填的照總額判斷。台股 ETF（代號 00 開頭）的股息沒填組成的，列出來提醒。
   · 台股已實現：證券交易所得目前停徵所得稅，只列出來對帳。
   · 美股：股息總額與預扣稅（通常 30%）；已實現損益是海外財產交易所得，同一年度盈虧可以互抵，虧損不能抵股息。
   · 海外所得＝美股股息總額＋max(0, 美股已實現)，換算台幣後未達 100 萬元不用計入基本所得額；到了要不要繳稅還要看扣除額，以國稅局當年公告為準。
   · 只整理帳本有記的交易，不是報稅建議；扣繳憑單、券商對帳單才是申報依據。 */
(function (root) {
  "use strict";
  const VERSION = 2, OVERSEAS_MIN = 1000000, NHI_MIN = 20000, NHI_RATE = 0.0211;
  const r2 = v => Math.round(v * 100) / 100, num = v => typeof v === "number" && Number.isFinite(v);
  const yearOf = d => (typeof d === "string" && /^\d{4}-/.test(d) ? d.slice(0, 4) : null);

  // 帳本裡出現過的年份（新的在前）
  function years(txs) { return [...new Set((txs || []).map(t => yearOf(t && t.date)).filter(Boolean))].sort().reverse(); }

  function build({ L, txs = [], year, fx = null } = {}) {
    const Y = String(year || ""), byId = new Map((txs || []).filter(t => t && t.id).map(t => [t.id, t]));
    const mk = () => ({ divGross: 0, divTax: 0, divNet: 0, divN: 0, realized: 0, gain: 0, loss: 0, fees: 0, tradeTax: 0, sold: 0, d54: 0, i5a: 0, exempt: 0, mixOther: 0, mixN: 0 });
    const M = { tw: mk(), us: mk() }, rows = new Map(), nhiMiss = [], unknown = [], noMix = new Set();
    const mixOf = t => { const m = t && t.mix; if (!m || typeof m !== "object") return null; const o = {}; let any = false; for (const k of ["d54", "i5a", "eq", "cap"]) { const v = Number(m[k]); o[k] = Number.isFinite(v) && v > 0 ? v : 0; if (m[k] != null && m[k] !== "") any = true; } return any ? o : null; };
    const row = p => { const k = p.symbol; if (!rows.has(k)) rows.set(k, { symbol: k, market: p.market, currency: p.currency, divGross: 0, divTax: 0, realized: 0 }); return rows.get(k); };
    for (const p of (L && L.positions) || []) {
      const m = M[p.market]; if (!m) { unknown.push(p.symbol); continue; }
      for (const h of p.history || []) {
        if (yearOf(h.date) !== Y) continue;
        if (num(h.realized)) { const r = row(p); r.realized += h.realized; m.realized += h.realized; if (h.realized >= 0) m.gain += h.realized; else m.loss += h.realized; }
        if (num(h.dividend)) {
          const t = byId.get(h.id), gross = t && num(t.amount) ? t.amount : h.dividend, tax = t && num(t.tax) ? t.tax : 0, r = row(p);
          r.divGross += gross; r.divTax += tax; m.divGross += gross; m.divTax += tax; m.divNet += gross - tax; m.divN++;
          const mx = p.market === "tw" ? mixOf(t) : null;
          if (mx) { m.d54 += mx.d54; m.i5a += mx.i5a; m.exempt += mx.eq + mx.cap; m.mixOther += Math.max(0, gross - mx.d54 - mx.i5a - mx.eq - mx.cap); m.mixN++; }
          else if (p.market === "tw" && /^00\d/.test(p.symbol)) noMix.add(p.symbol);
          // 有填組成：只看 54C、5A 各自有沒有滿 2 萬；沒填：照總額
          const est = mx ? [mx.d54, mx.i5a].reduce((a, v) => a + (v >= NHI_MIN ? Math.round(v * NHI_RATE) : 0), 0) : gross >= NHI_MIN ? Math.round(gross * NHI_RATE) : 0;
          if (p.market === "tw" && est > 0 && !(tax > 0)) nhiMiss.push({ symbol: p.symbol, date: h.date, amount: r2(gross), est, ...(mx ? { mix: true } : {}) });
        }
      }
    }
    // 手續費、證交稅（買賣與零股結算）：只統計帳本已套用且無錯誤的交易（與 positions[].history／績效同口徑；Codex 審查 PR #453 P2）
    const feeSrc = Array.isArray(L && L.txs)
      ? L.txs.filter(x => x && x.applied && !(x.errors && x.errors.length) && x.tx).map(x => x.tx)
      : (txs || []);
    for (const t of feeSrc) {
      if (!t || yearOf(t.date) !== Y || !["buy", "sell", "fraction_cash"].includes(t.type)) continue; const m = M[t.market]; if (!m) continue;
      if (num(t.fee)) m.fees += t.fee; if (t.type !== "buy" && num(t.tax)) m.tradeTax += t.tax;
      if (t.type === "sell" && num(t.shares) && num(t.price)) m.sold += t.shares * t.price;
    }
    for (const m of Object.values(M)) for (const k of Object.keys(m)) m[k] = k === "divN" || k === "mixN" ? m[k] : r2(m[k]);
    // 資料完整度（Codex 審查 #371 P1）：這一年有錯誤或沒套用的交易、有待對帳的持股、市場不明的持股時，上面的數字只是部分彙整，要明確標出來
    const bad = ((L && L.txs) || []).filter(x => x && (!x.applied || (x.errors && x.errors.length)) && (yearOf(x.tx && x.tx.date) === Y || !yearOf(x.tx && x.tx.date)));
    const pending = num(L && L.pendingCount) ? L.pendingCount : 0, recon = (L && L.reconcile && L.reconcile.pendingSymbols && L.reconcile.pendingSymbols.length) || 0;
    const incomplete = { errors: bad.filter(x => x.errors && x.errors.length).length, notApplied: bad.filter(x => !(x.errors && x.errors.length)).length, pending: Math.max(pending, recon), unknown: unknown.length };
    incomplete.any = !!(incomplete.errors || incomplete.notApplied || incomplete.pending || incomplete.unknown);
    const usOverseas = M.us.divGross + Math.max(0, M.us.realized), rate = num(fx) && fx > 0 ? fx : null;
    const overseasTWD = rate ? Math.round(usOverseas * rate) : null;
    return {
      v: VERSION, year: Y, tw: M.tw, us: M.us,
      rows: [...rows.values()].map(r => ({ ...r, divGross: r2(r.divGross), divTax: r2(r.divTax), realized: r2(r.realized) })).sort((a, b) => a.market.localeCompare(b.market) || (b.divGross + Math.abs(b.realized)) - (a.divGross + Math.abs(a.realized)) || a.symbol.localeCompare(b.symbol)),
      overseas: { usd: r2(usOverseas), twd: overseasTWD, fx: rate, over: overseasTWD == null ? null : overseasTWD >= OVERSEAS_MIN, min: OVERSEAS_MIN },
      nhiMiss, unknown, incomplete, noMix: [...noMix].sort(),
      empty: !rows.size && !M.tw.fees && !M.us.fees,
    };
  }

  // 匯出 CSV（有 BOM，Excel 打得開）：每檔一列＋小計；開頭是 = + - @ 的文字前面加 ' 防止被當成公式
  function toCSV(R, name = c => c) {
    const q = v => { let s = v == null ? "" : String(v); if (/^[=+\-@]/.test(s) && !/^-?\d/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const L = [["年度", "市場", "代號", "名稱", "幣別", "現金股利總額", "已扣稅款／保費", "已實現損益"].join(",")];
    if (R.incomplete && R.incomplete.any) L.push([R.year, "資料不完整", "", "", "", "帳本有錯誤、未套用或待對帳的交易，以下只是部分彙整", "", ""].map(q).join(","));
    for (const r of R.rows) L.push([R.year, r.market === "tw" ? "台股" : "美股", r.symbol, name(r.symbol), r.currency, r.divGross, r.divTax, r.realized].map(q).join(","));
    for (const [k, m, c] of [["台股小計", R.tw, "TWD"], ["美股小計", R.us, "USD"]]) L.push([R.year, k, "", "", c, m.divGross, m.divTax, m.realized].map(q).join(","));
    L.push([R.year, "手續費", "", "", "TWD／USD", R.tw.fees, R.us.fees, ""].map(q).join(","));
    if (R.tw.mixN) for (const [k, v] of [["股利所得 54C（有填組成的）", R.tw.d54], ["利息所得 5A（有填組成的）", R.tw.i5a], ["免稅：收益平準金＋資本利得", R.tw.exempt], ["組成未分類", R.tw.mixOther]]) L.push([R.year, k, "", "", "TWD", v, "", ""].map(q).join(","));
    if (R.overseas.twd != null) L.push([R.year, "海外所得（估）", "", "", "TWD", R.overseas.twd, "", ""].map(q).join(","));
    return "﻿" + L.join("\n") + "\n";
  }

  root.KLTaxRpt = Object.freeze({ VERSION, OVERSEAS_MIN, NHI_MIN, NHI_RATE, years, build, toCSV });
})(typeof window !== "undefined" ? window : globalThis);
