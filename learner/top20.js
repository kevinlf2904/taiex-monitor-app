/* 前 20 大公司分類快速檢索（台股／美股，依市值排序與產業分組）
   資料來源全數重用站內既有管線：
   - 台股市值前 20 大：learner/data/market/after.json（ranks[id=mcap]），產業別取自 /api/stocks（W.stocks）與內建對照表。
   - 美股市值前 20 大：內建參考市值清單（標明資料日期），報價優先套用 /api/usmarket（W.usm）與 /api/quote（W.quotes）。
   純描述性資料整理，不構成任何買賣建議。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.KLTop20 = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function () {
  "use strict";

  const US_TOP20_DATE = "2026-12-17";

  // 美股市值前 20 大參考清單（capB 單位：十億美元，依參考日期市值由大到小排序）
  const US_TOP20 = Object.freeze([
    { code: "NVDA", name: "輝達", industry: "半導體", capB: 3450 },
    { code: "AAPL", name: "蘋果", industry: "資訊科技", capB: 3380 },
    { code: "MSFT", name: "微軟", industry: "資訊科技", capB: 3120 },
    { code: "AMZN", name: "亞馬遜", industry: "非必需消費", capB: 2350 },
    { code: "GOOGL", name: "Alphabet", industry: "通訊服務", capB: 2240 },
    { code: "META", name: "Meta", industry: "通訊服務", capB: 1580 },
    { code: "AVGO", name: "博通", industry: "半導體", capB: 1120 },
    { code: "TSM", name: "台積電 ADR", industry: "半導體", capB: 1080 },
    { code: "TSLA", name: "特斯拉", industry: "非必需消費", capB: 1050 },
    { code: "BRK-B", name: "波克夏", industry: "金融", capB: 990 },
    { code: "LLY", name: "禮來", industry: "醫療保健", capB: 790 },
    { code: "WMT", name: "沃爾瑪", industry: "必需消費", capB: 740 },
    { code: "JPM", name: "摩根大通", industry: "金融", capB: 690 },
    { code: "V", name: "Visa", industry: "金融", capB: 610 },
    { code: "ORCL", name: "甲骨文", industry: "資訊科技", capB: 520 },
    { code: "XOM", name: "埃克森美孚", industry: "能源", capB: 510 },
    { code: "MA", name: "萬事達卡", industry: "金融", capB: 485 },
    { code: "COST", name: "好市多", industry: "必需消費", capB: 430 },
    { code: "JNJ", name: "嬌生", industry: "醫療保健", capB: 390 },
    { code: "HD", name: "家得寶", industry: "非必需消費", capB: 385 },
  ]);

  // 台股常見權值股產業備援對照表（/api/stocks 尚未載入或離線時使用）
  const TW_IND_FALLBACK = Object.freeze({
    "2330": "半導體", "2454": "半導體", "3711": "半導體", "2408": "半導體",
    "2303": "半導體", "3443": "半導體", "5274": "半導體", "2344": "半導體",
    "2379": "半導體", "3034": "半導體",
    "2317": "其他電子", "2308": "電子零組件", "2383": "電子零組件", "3037": "電子零組件",
    "3017": "電腦及週邊", "2382": "電腦及週邊", "6669": "電腦及週邊", "3653": "電子零組件",
    "2327": "電子零組件", "2059": "電子零組件", "2357": "電腦及週邊", "2395": "電腦及週邊",
    "3231": "電腦及週邊", "2301": "電腦及週邊", "2345": "通信網路", "2412": "通信網路",
    "3045": "通信網路", "4904": "通信網路", "3008": "光電",
    "2881": "金融保險", "2882": "金融保險", "2891": "金融保險", "2885": "金融保險",
    "2887": "金融保險", "2886": "金融保險", "2884": "金融保險", "2890": "金融保險",
    "2880": "金融保險", "2892": "金融保險", "5880": "金融保險",
    "1303": "塑膠工業", "1301": "塑膠工業", "1326": "塑膠工業", "6505": "油電燃氣",
    "2603": "航運", "2609": "航運", "2615": "航運", "1216": "食品工業",
    "2002": "鋼鐵工業", "6446": "生技醫療", "7769": "其他電子",
  });

  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  })[ch]);

  function normalizeTwIndustry(raw) {
    if (!raw || typeof raw !== "string") return "";
    let s = raw.trim();
    s = s.replace(/（[^）]*）/g, "").replace(/\([^)]*\)/g, "").trim();
    s = s.replace(/設備業$/, "").replace(/業$/, "");
    return s || "";
  }

  function toNum(v) {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function fmtTwCap(capYi) {
    const v = toNum(capYi);
    if (v == null) return "—";
    if (v >= 10000) return `${(v / 10000).toFixed(2)} 兆`;
    return `${Math.round(v).toLocaleString("zh-TW")} 億`;
  }

  function fmtUsCap(capB) {
    const v = toNum(capB);
    if (v == null) return "—";
    if (v >= 1000) return `$${(v / 1000).toFixed(2)}T`;
    return `$${Math.round(v).toLocaleString("en-US")}B`;
  }

  function fmtPrice(p, market) {
    const v = toNum(p);
    if (v == null) return "—";
    if (market === "us") return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return v.toLocaleString("zh-TW", { maximumFractionDigits: 2 });
  }

  function fmtPct(pct) {
    const v = toNum(pct);
    if (v == null) return "—";
    return `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
  }

  function pctClass(pct) {
    const v = toNum(pct);
    if (v == null || v === 0) return "";
    return v > 0 ? "up" : "down";
  }

  function groupByIndustry(items) {
    const map = new Map();
    for (const item of items) {
      const ind = item.industry || "其他";
      if (!map.has(ind)) map.set(ind, { industry: ind, count: 0, totalCap: 0, items: [] });
      const g = map.get(ind);
      g.items.push(item);
      g.count += 1;
      const cap = toNum(item.capVal);
      if (cap != null) g.totalCap += cap;
    }
    return [...map.values()].sort((a, b) => b.totalCap - a.totalCap);
  }

  const US_STALE_DAYS = 30;

  function isUsListStale(dateStr, nowMs = Date.now()) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || "").trim());
    if (!m) return false;
    const baseMs = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    if (!Number.isFinite(baseMs) || !Number.isFinite(nowMs)) return false;
    return (nowMs - baseMs) / 86400000 > US_STALE_DAYS;
  }

  function buildTwTop20({ after, stocks, quotes } = {}) {
    const rank = Array.isArray(after?.ranks) ? after.ranks.find(r => r.id === "mcap") : null;
    const rawRows = Array.isArray(rank?.tabs?.[0]?.rows) ? rank.tabs[0].rows : [];
    const indMap = new Map();
    if (Array.isArray(stocks)) {
      for (const s of stocks) {
        if (Array.isArray(s) && s[0] && s[3]) indMap.set(String(s[0]), normalizeTwIndustry(s[3]));
      }
    }
    const dedup = new Map();
    for (const r of rawRows) {
      const code = String(r?.c ?? "").trim().toUpperCase();
      if (!/^[A-Z0-9]{4,6}$/.test(code)) continue;
      const capVal = toNum(r?.cap);
      if (!(capVal > 0)) continue;
      const prev = dedup.get(code);
      if (!prev || capVal > prev.capVal) {
        dedup.set(code, { r, code, capVal });
      }
    }
    const sorted = [...dedup.values()]
      .sort((a, b) => b.capVal - a.capVal)
      .slice(0, 20);
    const items = sorted.map(({ r, code, capVal }, idx) => {
      const q = quotes && typeof quotes.get === "function" ? quotes.get(code) : null;
      const price = toNum(q?.price) ?? toNum(r.p);
      const pct = toNum(q?.chgPct) ?? toNum(r.pct);
      const industry = indMap.get(code) || TW_IND_FALLBACK[code] || "其他";
      return {
        rank: idx + 1,
        code,
        name: r.n || code,
        market: "tw",
        board: r.m || "",
        industry,
        capVal,
        capText: fmtTwCap(capVal),
        price,
        pct,
      };
    });
    return {
      market: "tw",
      date: after?.date || null,
      items,
      groups: groupByIndustry(items),
    };
  }

  function buildUsTop20({ usm, quotes } = {}) {
    const megaMap = new Map();
    if (Array.isArray(usm?.megas)) {
      for (const m of usm.megas) {
        if (m && m.code) megaMap.set(String(m.code).toUpperCase(), m);
      }
    }
    const items = US_TOP20.map((r, idx) => {
      const q = quotes && typeof quotes.get === "function" ? quotes.get(r.code) : null;
      const m = megaMap.get(r.code);
      const price = toNum(q?.price) ?? toNum(m?.price);
      const pct = toNum(q?.chgPct) ?? toNum(m?.chgPct);
      return {
        rank: idx + 1,
        code: r.code,
        name: r.name,
        market: "us",
        board: "美股",
        industry: r.industry,
        capVal: r.capB,
        capText: fmtUsCap(r.capB),
        price,
        pct,
      };
    });
    return {
      market: "us",
      date: US_TOP20_DATE,
      quoteDate: usm?.date || null,
      items,
      groups: groupByIndustry(items),
    };
  }

  function renderTop20Html({ market = "tw", industry = "all", loading = false, err = null, nowMs = Date.now() } = {}, data) {
    const mkTabs = `<div class="t20-mkt" role="tablist" aria-label="市場切換">
      <button type="button" role="tab" data-t20-mk="tw" aria-selected="${market === "tw"}">台股前 20 大</button>
      <button type="button" role="tab" data-t20-mk="us" aria-selected="${market === "us"}">美股前 20 大</button>
    </div>`;

    if (loading && (!data || !data.items.length)) {
      return `${mkTabs}<p class="note t20-msg">載入前 20 大市值資料中…</p>`;
    }
    if (err && (!data || !data.items.length)) {
      return `${mkTabs}<p class="note err t20-msg">⚠︎ ${esc(err)}</p>`;
    }
    if (!data || !data.items.length) {
      return `${mkTabs}<p class="note t20-msg">目前尚無市值排行資料。</p>`;
    }

    const groups = data.groups || [];
    const activeInd = industry !== "all" && groups.some(g => g.industry === industry) ? industry : "all";
    const visibleGroups = activeInd === "all" ? groups : groups.filter(g => g.industry === activeInd);

    const safeDate = data.date ? String(data.date).replace(/-/g, "/") : "—";
    const safeQuoteDate = data.quoteDate ? String(data.quoteDate).replace(/-/g, "/") : "";
    const dateText = market === "tw"
      ? `市值排序資料日期：${esc(safeDate)}（證交所／櫃買中心盤後資料）`
      : `靜態參考名單與約略市值，非即時市值（參考日期：${esc(safeDate)}）；報價來源：Yahoo Finance${safeQuoteDate ? `（${esc(safeQuoteDate)}）` : ""}`;
    const staleWarn = market === "us" && isUsListStale(data.date, nowMs)
      ? `<p class="note err t20-stale">⚠︎ 美股靜態參考名單已超過 ${US_STALE_DAYS} 天未更新（參考日期：${esc(safeDate)}），市值排名可能已變動。</p>`
      : "";

    const chips = `<div class="t20-chips" role="group" aria-label="產業篩選">
      <button type="button" data-t20-ind="all" aria-pressed="${activeInd === "all"}">全部 (${data.items.length})</button>
      ${groups.map(g => `<button type="button" data-t20-ind="${esc(g.industry)}" aria-pressed="${activeInd === g.industry}">${esc(g.industry)} (${g.count})</button>`).join("")}
    </div>`;

    const body = visibleGroups.map(g => `<section class="t20-grp">
      <h4 class="t20-gh"><span>${esc(g.industry)}</span><small>${g.count} 家</small></h4>
      <div class="t20-grid">
        ${g.items.map(it => `<button type="button" class="t20-item" data-t20-sel="${esc(it.code)}">
          <div class="t20-top">
            <span class="t20-rk">#${it.rank}</span>
            <span class="t20-nm"><b>${esc(it.name)}</b><small>${esc(it.code)}</small></span>
          </div>
          <div class="t20-bot">
            <span class="t20-cap">市值 ${esc(it.capText)}</span>
            <span class="t20-px"><b>${esc(fmtPrice(it.price, it.market))}</b><em class="${pctClass(it.pct)}">${esc(fmtPct(it.pct))}</em></span>
          </div>
        </button>`).join("")}
      </div>
    </section>`).join("");

    return `${mkTabs}
      <p class="note t20-meta">${dateText}</p>
      ${staleWarn}
      ${chips}
      <div class="t20-list">${body}</div>
      <p class="note t20-disc">依市值排序與產業分類整理，點選個股直接開啟走勢與資訊頁；僅供快速檢索參考，不構成買賣建議。</p>`;
  }

  return {
    US_TOP20_DATE,
    US_TOP20,
    US_STALE_DAYS,
    TW_IND_FALLBACK,
    isUsListStale,
    normalizeTwIndustry,
    fmtTwCap,
    fmtUsCap,
    fmtPrice,
    fmtPct,
    groupByIndustry,
    buildTwTop20,
    buildUsTop20,
    renderTop20Html,
  };
});
