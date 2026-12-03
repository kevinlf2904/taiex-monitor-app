/* ETF 配息組成的公告比例（FIN-07）：讀 data/etf-divmix.json（scripts/etf-divmix.mjs 每個交易日從公開資訊觀測站整理），
   給帳本「現金股息」的「依投信公告比例帶入」用。瀏覽器裡是 window.KLDivMix；測試用 node 的 vm 載入（傳 data 進 hint／split 就不用連網）。
   · hint(代號, 入帳日)：找這次配息對應的公告。入帳日通常是發放日：先找發放日前後 20 天內的；沒有發放日的，找除息日在入帳日前 120 天內最近的一則。
   · split(金額, 比例)：依占比拆成 { d54, i5a, eq, cap }（台幣取整數）；「其他所得」不填，留給帳本算成「其他」。合計不會超過金額。
   比例是投信事先估算、以稅後淨額計算的，實際以收益分配通知書為準。 */
(function (root) {
  "use strict";
  const KEYS = ["d54", "i5a", "eq", "cap"], LABEL = { d54: "股利", i5a: "利息", eq: "平準金", cap: "資本利得", oth: "其他" }, DAY = 864e5;
  let DATA = null, P = null;
  const days = (a, b) => (Date.parse(a) - Date.parse(b)) / DAY;

  // 排程還沒產生資料檔（404）時當作沒有公告，不算錯誤
  function load() {
    if (DATA) return Promise.resolve(DATA);
    return (P ||= fetch("data/etf-divmix.json", { cache: "no-cache" }).then(r => { if (r.status === 404) return { items: {} }; if (!r.ok) throw new Error(`公告比例讀取失敗（${r.status}）`); return r.json(); }).then(j => (DATA = j)).catch(e => { P = null; throw e; }));
  }

  function hint(symbol, date, data = DATA) {
    const L = data && data.items && data.items[String(symbol || "").toUpperCase()];
    if (!L || !L.length || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return null;
    let best = null, bd = Infinity;
    for (const e of L) if (e.pay) { const d = Math.abs(days(date, e.pay)); if (d <= 20 && d < bd) { best = e; bd = d; } }
    if (!best) for (const e of L) if (e.ex) { const d = days(date, e.ex); if (d >= 0 && d <= 120 && d < bd) { best = e; bd = d; } }
    if (!best) return null;
    const parts = Object.keys(LABEL).filter(k => best.r[k] > 0).map(k => `${LABEL[k]} ${best.r[k]}%`).join("、");
    return { ...best, ratios: best.r, label: `依 ${best.ann} 投信公告（除息 ${best.ex || "—"}、發放 ${best.pay || "—"}${best.per ? `、每單位 ${best.per} 元` : ""}）：${parts}` };
  }

  function split(amount, r) {
    const out = {}; let left = Math.round(+amount);
    if (!(left > 0) || !r) return out;
    for (const k of KEYS) { const v = Math.min(left, Math.round(amount * (+r[k] || 0) / 100)); if (v > 0) { out[k] = v; left -= v; } }
    return out;
  }

  root.KLDivMix = Object.freeze({ load, hint, split, KEYS });
})(typeof window !== "undefined" ? window : globalThis);
