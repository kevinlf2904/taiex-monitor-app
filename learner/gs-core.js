/* 全域搜尋比對核心（純函式模組，供 learner/index.html 與 learner/watch.html 共用）
   處理查詢正規化（空白、全形轉半形、大寫）、台美股／指數代號判斷、個股比對與排序、
   以及五區功能與課程索引比對與排序。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.KLGsCore = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function () {
  "use strict";

  const US_HINT = Object.freeze([
    ["NVDA", "輝達"], ["AAPL", "蘋果"], ["MSFT", "微軟"], ["TSLA", "特斯拉"],
    ["AMZN", "亞馬遜"], ["GOOGL", "Alphabet"], ["META", "Meta"], ["TSM", "台積電 ADR"],
    ["AMD", "超微"], ["AVGO", "博通"], ["SPY", "S&P 500 ETF"], ["QQQ", "那斯達克 100 ETF"],
  ]);

  const IDX_NAMES = Object.freeze({ T00: "加權指數", O00: "櫃買指數", TXF: "台指期近月" });

  const isTW = c => /^\d{4,6}[A-Z]?$/.test(String(c || ""));
  const isIdx = c => c === "T00" || c === "O00" || c === "TXF";
  const isJK = c => /^(\d{4}[A-Z0-9]?\.T|\d{6}\.K[SQ])$/.test(String(c || ""));
  const isUS = c => {
    const s = String(c || "");
    return (/^\^?[A-Z][A-Z0-9]{0,5}([.-][A-Z]{1,3}|=[FX])?$/.test(s) || s === "DX-Y.NYB" || isJK(s)) && !isIdx(s);
  };
  const okCode = c => isTW(c) || isIdx(c) || isUS(c);

  function normalizeQuery(raw) {
    const s = String(raw == null ? "" : raw)
      .replace(/\u3000/g, " ")
      .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .trim();
    return { q: s, Q: s.toUpperCase() };
  }

  function stockName(code, opts = {}) {
    const c = String(code || "").toUpperCase();
    if (!c) return "";
    if (isIdx(c)) return IDX_NAMES[c] || c;
    const names = opts.names || {};
    if (names[c]) return String(names[c]);
    const stocks = Array.isArray(opts.stocks) ? opts.stocks : null;
    if (stocks) {
      const hit = stocks.find(s => Array.isArray(s) && String(s[0] || "").toUpperCase() === c);
      if (hit && hit[1]) return String(hit[1]);
    }
    const usHint = Array.isArray(opts.usHint) ? opts.usHint : US_HINT;
    const uh = usHint.find(s => Array.isArray(s) && String(s[0] || "").toUpperCase() === c);
    if (uh && uh[1]) return String(uh[1]);
    return c;
  }

  function gsHits(rawQ, opts = {}) {
    const { q, Q } = normalizeQuery(rawQ);
    if (!q) return [];
    const names = opts.names || {};
    const stocks = Array.isArray(opts.stocks) ? opts.stocks : null;
    const usHint = Array.isArray(opts.usHint) ? opts.usHint : US_HINT;
    const limit = Number.isInteger(opts.limit) && opts.limit > 0 ? opts.limit : 30;

    const baseTw = stocks
      ? stocks
      : Object.entries(names).filter(([c]) => isTW(c)).map(([c, n]) => [c, n, ""]);
    const L = [
      ...baseTw,
      ...usHint.map(([c, n]) => [c, n, "美股"]),
      ["T00", "加權指數", "指數"],
      ["O00", "櫃買指數", "指數"],
    ];

    const hits = L
      .filter(item => {
        if (!Array.isArray(item) || !item[0]) return false;
        const c = String(item[0]).toUpperCase();
        const n = String(item[1] || "");
        return c.startsWith(Q) || n.includes(q) || n.toUpperCase().includes(Q);
      })
      .sort((a, b) => {
        const ac = String(a[0]).toUpperCase(), bc = String(b[0]).toUpperCase();
        return (ac.startsWith(Q) ? 0 : 1) - (bc.startsWith(Q) ? 0 : 1)
          || ac.length - bc.length
          || ac.localeCompare(bc);
      })
      .slice(0, limit);

    if (okCode(Q) && !hits.some(h => String(h[0]).toUpperCase() === Q)) {
      hits.unshift([Q, names[Q] || (isUS(Q) ? "（美股代號）" : "（代號）"), isUS(Q) ? "美股" : ""]);
    }
    return hits;
  }

  function gsNavHits(rawQ, items, opts = {}) {
    if (opts.enabled === false || !Array.isArray(items)) return [];
    const { Q } = normalizeQuery(rawQ);
    if (!Q) return [];
    const maxFn = Number.isInteger(opts.maxFn) && opts.maxFn >= 0 ? opts.maxFn : 6;
    const maxLesson = Number.isInteger(opts.maxLesson) && opts.maxLesson >= 0 ? opts.maxLesson : 5;

    const m = items.filter(x => x && (String(x.t || "") + " " + String(x.k || "")).toUpperCase().includes(Q));
    const score = x => {
      const t = String(x.t || "").toUpperCase();
      return t.startsWith(Q) ? 0 : t.includes(Q) ? 1 : 2;
    };
    const by = a => a.sort((x, y) => score(x) - score(y));
    return [...by(m.filter(x => !x.l)).slice(0, maxFn), ...by(m.filter(x => x.l)).slice(0, maxLesson)];
  }

  return Object.freeze({
    US_HINT,
    IDX_NAMES,
    isTW,
    isIdx,
    isJK,
    isUS,
    okCode,
    normalizeQuery,
    stockName,
    gsHits,
    gsNavHits,
  });
});
