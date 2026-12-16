/* ================= 大盤「總經數據、總經消息、預測市場」的延伸分析 =================
   都是用已經載入的資料在瀏覽器裡算，不另外抓資料：
   - 總經數據（data/macro.json 的 FRED 數列）：景氣循環位置、衰退警訊清單、利率與政策立場、金融壓力、全部指標的歷史位置與方向
   - 總經消息（data/macro-news.json）：主題熱度、新聞語氣、升溫的關鍵字、可能牽動的台股族群
   - 預測市場（/api/poly）：聯準會利率路徑、市場最分歧與幾乎確定的事件、資金注意力分布、重大風險機率
   預測市場的事件可以點（P1a）：li 帶 watch.html 的 pmOpenAttr，展開時接 pmDetail（點擊、鍵盤由 watch.html 處理）。
   watch.html 的 renderMacro、renderMnews、renderPoly 把 mxMacroHtml、mxNewsHtml、mxPolyHtml 放在內容最上面（可收合，記住開合）。用到 watch.html 的 esc、cls、store。 */
const mxSec = (key, title, sub, body) => `<details class="mk mkfold mx" data-fold="mx-${key}" ${store.get("watch:fold:mx-" + key, true) ? "open" : ""}><summary><h3>${title}${sub ? `<span class="note">${sub}</span>` : ""}</h3></summary>${body}</details>`;
const mxF = (v, d = 2) => (v == null || !Number.isFinite(v) ? "—" : (+v.toFixed(d)).toLocaleString());
const mxSign = (v, eps = 0) => (v == null ? 0 : v > eps ? 1 : v < -eps ? -1 : 0);
const mxAvg = L => (L.length ? L.reduce((a, b) => a + b, 0) / L.length : null);

/* ---------- 總經數據 ---------- */
const mxSer = (J, id) => J.series?.find(s => s.id === id);
const mxVals = s => (s?.data || []).map(x => x[1]).filter(v => v != null && Number.isFinite(v));
// 「3 個月前」大約幾筆：月資料 3、週資料 13、日資料 63、季資料 1
const mxLag = s => ({ 月: 3, 週: 13, 日: 63, 季: 1 }[s?.freq] || 3);
const mxChg = s => { const v = mxVals(s), n = mxLag(s); return v.length > n ? v[v.length - 1] - v[v.length - 1 - n] : null; };
// 最新值在資料期間（約 5 年）裡的百分位
const mxPct = s => { const v = mxVals(s); if (v.length < 6) return null; const x = v[v.length - 1]; return Math.round(v.filter(y => y <= x).length / v.length * 100); };
// 景氣循環位置：成長動能 × 通膨動能（各項只看方向，平均成 -1～1）
function mxCycle(J) {
  const S = id => mxSer(J, id), v = id => mxVals(S(id));
  const pay = v("PAYEMS"), icsa = v("ICSA"), avg = (L, a, b) => mxAvg(L.slice(a, b));
  const G = [
    ["非農就業（近 3 月平均 vs 前 3 月）", pay.length >= 6 ? mxSign(avg(pay, -3) - avg(pay, -6, -3), 5) : null],
    ["失業率（3 個月變化，下降＝好）", S("UNRATE") ? -mxSign(mxChg(S("UNRATE")), 0.05) : null],
    ["消費者信心（3 個月變化）", S("UMCSENT") ? mxSign(mxChg(S("UMCSENT")), 1) : null],
    ["GDP 成長率（和上一季比）", v("A191RL1Q225SBEA").length >= 2 ? mxSign(v("A191RL1Q225SBEA").at(-1) - v("A191RL1Q225SBEA").at(-2), 0.1) : null],
    ["初領失業金（4 週平均 vs 3 個月前，下降＝好）", icsa.length >= 17 ? -mxSign(avg(icsa, -4) / avg(icsa, -17, -13) - 1, 0.03) : null],
  ].filter(x => x[1] != null);
  const I = [["核心 CPI（3 個月變化）", "CPILFESL"], ["核心 PCE（3 個月變化）", "PCEPILFE"], ["CPI（3 個月變化）", "CPIAUCSL"]].map(([t, id]) => [t, S(id) ? mxSign(mxChg(S(id)), 0.05) : null]).filter(x => x[1] != null);
  if (!G.length || !I.length) return null;
  const g = mxAvg(G.map(x => x[1])), i = mxAvg(I.map(x => x[1]));
  const Q = g > 0 ? (i > 0 ? ["擴張過熱", "原物料、航運、金融、景氣循環股", "景氣好、物價也在漲，央行可能維持高利率；景氣循環股、金融股通常表現較好。"] : ["復甦", "電子、半導體、成長股", "景氣轉好、通膨降溫，是股市最舒服的階段；成長股、科技股通常領漲。"])
    : (i > 0 ? ["滯脹", "防禦股（電信、民生必需）、黃金、現金", "景氣轉弱但物價還在漲，央行難以降息；股市壓力最大，防禦型資產相對抗跌。"] : ["放緩", "公債、高股息、防禦股", "景氣和通膨都在降溫，市場等待降息；債券和高股息、防禦股通常較穩。"]);
  return { g, i, G, I, Q };
}
// 衰退警訊清單：每項 [名稱, 亮燈 0 正常／1 留意／2 警訊, 現況說明]
function mxRecession(J) {
  const S = id => mxSer(J, id), v = id => mxVals(S(id)), out = [];
  const cv = v("T10Y2Y"); if (cv.length) { const now = cv.at(-1), minPast = Math.min(...cv.slice(-500)); out.push(["殖利率曲線", now < 0 ? 2 : minPast < 0 ? 1 : 0, now < 0 ? `倒掛中（${mxF(now)}）` : minPast < 0 ? `近兩年倒掛過、現在轉正（${mxF(now)}），歷史上衰退常在轉正後出現` : `正常（${mxF(now)}）`]); }
  const ur = v("UNRATE"); if (ur.length >= 15) { const m3 = k => mxAvg(ur.slice(ur.length - 3 - k, ur.length - k)), cur = m3(0), lo = Math.min(...Array.from({ length: 12 }, (_, k) => m3(k + 1))), d = cur - lo;
    out.push(["薩姆規則", d >= 0.5 ? 2 : d >= 0.3 ? 1 : 0, `失業率 3 個月平均比過去一年低點高 ${mxF(d)} 個百分點（≥ 0.5 觸發）`]); }
  const ic = v("ICSA"); if (ic.length >= 30) { const a4 = k => mxAvg(ic.slice(ic.length - 4 - k, ic.length - k)), cur = a4(0), lo = Math.min(...Array.from({ length: Math.min(48, ic.length - 4) }, (_, k) => a4(k + 1))), r = cur / lo - 1;
    out.push(["初領失業金", r >= 0.2 ? 2 : r >= 0.1 ? 1 : 0, `4 週平均比一年內低點高 ${Math.round(r * 100)}%（≥ 20% 警訊）`]); }
  const pay = v("PAYEMS"); if (pay.length >= 3) { const a = mxAvg(pay.slice(-3)); out.push(["非農就業", a < 50 ? 2 : a < 100 ? 1 : 0, `近 3 個月平均每月新增 ${Math.round(a)} 千人`]); }
  const hy = v("BAMLH0A0HYM2"); if (hy.length) { const x = hy.at(-1); out.push(["高收益債利差", x > 5 ? 2 : x > 4 ? 1 : 0, `${mxF(x)} 個百分點（> 5 代表信用緊縮）`]); }
  const cs = v("UMCSENT"); if (cs.length) { const x = cs.at(-1); out.push(["消費者信心", x < 55 ? 2 : x < 65 ? 1 : 0, `${mxF(x, 1)} 點（長期平均約 85）`]); }
  const vx = v("VIXCLS"); if (vx.length) { const x = vx.at(-1); out.push(["VIX 恐慌指數", x > 30 ? 2 : x > 20 ? 1 : 0, `${mxF(x, 1)}（> 30 恐慌）`]); }
  return out;
}
function mxMacroHtml(J) {
  if (!J?.series?.length) return "";
  const S = id => mxSer(J, id), last = id => mxVals(S(id)).at(-1), lv = ["mx-fav", "mx-cau", "mx-adv"];
  let h = "";
  // 1. 景氣循環位置
  const C = mxCycle(J);
  if (C) { const X = 50 + C.g * 42, Y = 50 - C.i * 42;
    h += mxSec("cycle", "景氣循環位置", "成長動能 × 通膨動能", `<div class="mx-cyc"><div class="mx-q" role="img" aria-label="景氣循環象限：${C.Q[0]}"><span class="q1">擴張過熱</span><span class="q2">滯脹</span><span class="q3">放緩</span><span class="q4">復甦</span><i style="left:${X}%;top:${Y}%"></i><em class="ax-x">成長 →</em><em class="ax-y">通膨 ↑</em></div>
      <div><p class="mx-big">目前偏向「<b>${C.Q[0]}</b>」</p><p>${C.Q[2]}</p><p class="note">歷史上這個階段相對強勢：${C.Q[1]}。</p>
      <ul class="mx-chk">${[...C.G.map(x => ["成長", ...x]), ...C.I.map(x => ["通膨", ...x])].map(([k, t, s]) => `<li><span class="note">${k}</span>${esc(t)}${k === "通膨" ? `<b class="${s > 0 ? "mx-adv" : s < 0 ? "mx-fav" : ""}">${s > 0 ? "升溫" : s < 0 ? "降溫" : "持平"}</b>` : `<b class="${s > 0 ? "mx-fav" : s < 0 ? "mx-adv" : ""}">${s > 0 ? "好轉" : s < 0 ? "轉弱" : "持平"}</b>`}</li>`).join("")}</ul></div></div>
      <p class="note">每一項只看方向（上升、下降、持平）再平均，避免單一數字左右；循環階段是經驗法則，不同週期的領漲族群不一定一樣。</p>`); }
  // 2. 衰退警訊
  const R = mxRecession(J), lit = R.filter(x => x[1] === 2).length, watch = R.filter(x => x[1] === 1).length;
  if (R.length) h += mxSec("rec", "衰退警訊清單", `${lit} 項警訊・${watch} 項留意`, `<p class="mx-big">衰退風險：<b class="${lit >= 3 ? "mx-adv" : lit + watch >= 3 ? "mx-cau" : "mx-fav"}">${lit >= 3 ? "偏高" : lit + watch >= 3 ? "中等" : "偏低"}</b></p>
    <ul class="mx-chk">${R.map(([t, l, d]) => `<li><i class="mx-dot ${lv[l]}"></i><b>${t}</b><span class="note">${esc(d)}</span></li>`).join("")}</ul>
    <p class="note">這些是歷史上衰退前常出現的訊號，同時亮好幾項時才比較有參考價值；單一指標常有假警報。</p>`);
  // 3. 利率與政策立場
  const ff = last("DFEDTARU"), y2 = last("DGS2"), y10 = last("DGS10"), core = last("PCEPILFE") ?? last("CPILFESL"), rows = [];
  if (ff != null && y2 != null) { const d = y2 - ff, n = Math.round(Math.abs(d) / 0.25); rows.push(["市場預期的利率方向", d < -0.15 ? `2 年期公債比聯邦基金利率低 ${mxF(-d)} 個百分點，市場預期未來兩年<b class="mx-fav">降息</b>約 ${n} 碼` : d > 0.15 ? `2 年期公債比聯邦基金利率高 ${mxF(d)}，市場預期還會<b class="mx-adv">升息</b>約 ${n} 碼` : "2 年期公債和聯邦基金利率接近，市場預期利率大致持平"]); }
  if (ff != null && core != null) { const r = ff - core; rows.push(["實質政策利率", `聯邦基金利率 − 核心通膨 ＝ <b>${mxF(r)}%</b>，${r > 1.5 ? "明顯緊縮（壓抑景氣，降息空間大）" : r > 0.5 ? "偏緊縮" : r > -0.5 ? "大致中性" : "寬鬆（資金環境有利股市）"}`]); }
  if (y10 != null && core != null) rows.push(["實質 10 年期殖利率（估）", `10 年期 ${mxF(y10)}% − 核心通膨 ${mxF(core)}% ≈ <b>${mxF(y10 - core)}%</b>；越高對高本益比的成長股壓力越大`]);
  const cv = last("T10Y2Y"); if (cv != null) rows.push(["殖利率曲線", `10 年 − 2 年 ＝ <b class="${cv < 0 ? "mx-adv" : cv < 0.5 ? "mx-cau" : "mx-fav"}">${mxF(cv)}</b>，${cv < 0 ? "倒掛：市場認為未來利率會降、景氣轉弱" : cv < 0.5 ? "偏平：景氣擴張後段常見" : "正常：長天期利率較高"}`]);
  if (rows.length) h += mxSec("rate", "利率與政策立場", "", `<ul class="mx-kv">${rows.map(([k, v]) => `<li><span>${k}</span><p>${v}</p></li>`).join("")}</ul>`);
  // 4. 金融壓力（相對過去 5 年的 z 分數平均）
  const z = id => { const v = mxVals(S(id)); if (v.length < 20) return null; const m = mxAvg(v), sd = Math.sqrt(mxAvg(v.map(x => (x - m) ** 2))) || 1; return (v.at(-1) - m) / sd; };
  const Z = [["VIX 恐慌指數", z("VIXCLS")], ["高收益債利差", z("BAMLH0A0HYM2")], ["經濟政策不確定性", z("GEPUCURRENT")]].filter(x => x[1] != null);
  if (Z.length) { const m = mxAvg(Z.map(x => x[1])), pos = Math.max(0, Math.min(100, 50 + m * 20));
    h += mxSec("stress", "金融壓力", `${m > 0.75 ? "緊張" : m < -0.5 ? "寬鬆" : "中性"}`, `<div class="mx-gauge"><i style="left:${pos}%"></i><span>寬鬆</span><span>中性</span><span>緊張</span></div>
      <ul class="mx-chk">${Z.map(([t, v]) => `<li><b>${t}</b><span class="note">比 5 年平均 ${v >= 0 ? "高" : "低"} ${mxF(Math.abs(v), 1)} 個標準差</span></li>`).join("")}</ul>
      <p class="note">壓力越高，市場越容易出現急跌；壓力低不代表不會跌，只是資金環境比較平靜。</p>`); }
  // 5. 全部指標：5 年百分位、3 個月方向、這個方向的意思
  const T = J.series.filter(s => mxVals(s).length >= 6);
  if (T.length) h += mxSec("all", "全部指標的歷史位置與方向", `${T.length} 項`, `<div class="cotbl-wrap"><table class="tbl mx-tbl"><thead><tr><th>指標</th><th>最新</th><th>5 年位置</th><th>3 個月</th><th class="mx-mean">這個方向通常代表</th></tr></thead><tbody>
    ${T.map(s => { const p = mxPct(s), c = mxChg(s), t = c == null || Math.abs(c) < 1e-9 ? "" : c > 0 ? s.up : s.down; return `<tr><td>${esc(s.name)}${t ? `<small class="note mx-mean2">${esc(t)}</small>` : ""}</td><td>${mxF(mxVals(s).at(-1))}</td><td>${p == null ? "—" : `<span class="mx-pbar"><i style="width:${p}%"></i></span>${p}%`}</td><td class="${c == null ? "" : (s.dir || 1) * c > 0 ? "mx-fav" : (s.dir || 1) * c < 0 ? "mx-adv" : ""}">${c == null ? "—" : `${c > 0 ? "↑" : c < 0 ? "↓" : "→"} ${mxF(Math.abs(c))}`}</td><td class="note mx-mean">${esc(t || "")}</td></tr>`; }).join("")}</tbody></table></div>
    <p class="note">5 年位置＝最新值在資料期間裡的百分位（100% 是 5 年最高）；3 個月的顏色是對股市偏好（綠）或偏壞（紅），不是數字本身漲跌；這一區的紅綠都是好壞燈號（綠＝穩定、黃＝留意、紅＝警訊），和個股的漲紅跌綠不同。</p>`);
  return h ? `<div class="mxbox">${h}</div>` : "";
}

/* ---------- 總經消息 ---------- */
// 新聞語氣：先把方向相反的詞（降息偏多、升息偏空）換掉，再數正負面字詞
const MX_POS = /上漲|大漲|走揚|反彈|回升|增加|成長|擴張|回溫|暢旺|強勁|創高|新高|優於|上修|樂觀|利多|復甦|升溫|紅燈|超預期|穩健|改善/g;
const MX_NEG = /下跌|大跌|重挫|暴跌|下滑|減少|衰退|萎縮|放緩|疲軟|走弱|創低|新低|低於|下修|悲觀|利空|危機|違約|警訊|藍燈|裁員|失業|通膨升溫|貶值|崩/g;
function mxTone(title) {
  let t = String(title || ""), p = 0, n = 0;
  t = t.replace(/降息|寬鬆/g, () => { p++; return "　"; }).replace(/升息|緊縮|關稅/g, () => { n++; return "　"; });
  p += (t.match(MX_POS) || []).length; n += (t.match(MX_NEG) || []).length;
  return p > n ? 1 : n > p ? -1 : 0;
}
const MX_WORDS = ["降息", "升息", "聯準會", "央行", "通膨", "CPI", "非農", "失業", "關稅", "出口", "外銷訂單", "AI", "半導體", "台積電", "輝達", "台幣", "美元", "日圓", "人民幣", "殖利率", "美債", "油價", "黃金", "銅", "GDP", "PMI", "景氣", "衰退", "財政", "預算", "選舉", "川普", "中國", "日本", "歐洲", "地緣", "戰爭", "停火", "外資", "房市"];
// 主題 → 最可能牽動的台股族群
const MX_SECT = { 盤勢: "台積電、聯發科等電子權值股（跟著費半、那斯達克）", 利率: "金融股（利差）、高本益比成長股", 通膨: "原物料、民生消費、高股息", 就業: "消費、零售、整體大盤情緒", 景氣: "景氣循環股（塑化、鋼鐵、航運）", 貿易: "出口電子、半導體、傳產外銷", 匯率: "出口電子（匯損益）、外資買賣", 債市: "金融壽險、成長股評價", 原物料: "塑化、航空、油電、黃金相關", 市場: "大盤整體情緒" };
function mxNewsHtml(J) {
  const D = (J?.days || []).slice(0, 7).reverse(); if (!D.length) return "";
  const items = d => ["tw", "us", "world"].flatMap(r => (d[r]?.items || []).map(x => ({ ...x, r })));
  const topics = [...new Set(D.flatMap(d => items(d).map(x => x.topic || "市場")))];
  const cnt = (d, t) => items(d).filter(x => (x.topic || "市場") === t).length, mx = Math.max(1, ...D.flatMap(d => topics.map(t => cnt(d, t))));
  const today = D[D.length - 1], prev = D.slice(0, -1);
  // 1. 主題熱度
  let h = mxSec("heat", "主題熱度", `近 ${D.length} 天・則數`, `<div class="cotbl-wrap"><table class="tbl cxheat mx-heat"><thead><tr><th>主題</th>${D.map(d => `<th>${d.date.slice(5).replace("-", "/")}</th>`).join("")}</tr></thead><tbody>
    ${topics.sort((a, b) => cnt(today, b) - cnt(today, a)).map(t => `<tr><td>${esc(t)}</td>${D.map(d => { const n = cnt(d, t); return `<td style="background:color-mix(in srgb, var(--accent) ${Math.round(n / mx * 55)}%, transparent)">${n || ""}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="note">顏色越深代表那天這個主題的新聞越多；連續好幾天變深，代表市場正在關注。</p>`);
  // 2. 新聞語氣
  const tone = (d, r) => { const L = (d[r]?.items || []).map(x => mxTone(x.title)), p = L.filter(x => x > 0).length, n = L.filter(x => x < 0).length; return { p, n, s: p + n ? (p - n) / (p + n) : 0, all: L.length }; };
  const R = [["tw", "台灣"], ["us", "美國"], ["world", "世界"]].filter(([r]) => D.some(d => d[r]?.items?.length));
  const lab = s => (s > 0.2 ? ["偏多", "up"] : s < -0.2 ? ["偏空", "down"] : ["中性", ""]);
  h += mxSec("tone", "新聞語氣", "用標題字詞估算", `<div class="mx-tone">${R.map(([r, n]) => { const t = tone(today, r), [l, c] = lab(t.s);
    return `<div><b>${n}</b><span class="mx-big ${c}">${l}</span><small class="note">正面 ${t.p}・負面 ${t.n}・共 ${t.all} 則</small><div class="mx-spark">${D.map(d => { const s = tone(d, r).s; return `<i class="${s > 0 ? "up" : s < 0 ? "down" : ""}" style="height:${Math.round(Math.abs(s) * 100) || 4}%" title="${d.date} ${lab(s)[0]}"></i>`; }).join("")}</div></div>`; }).join("")}</div>
    <p class="note">依標題裡的正、負面字詞計算（例如「成長、暢旺、降息」算正面，「衰退、下修、升息」算負面），長條是近 ${D.length} 天的變化；只是粗略的語氣，不是 AI 判斷。</p>`);
  // 3. 升溫的關鍵字
  const wc = (d, w) => items(d).filter(x => String(x.title).includes(w)).length;
  const W2 = MX_WORDS.map(w => ({ w, n: wc(today, w), p: prev.length ? mxAvg(prev.map(d => wc(d, w))) : 0 })).filter(x => x.n).sort((a, b) => b.n - b.p - (a.n - a.p) || b.n - a.n).slice(0, 14);
  if (W2.length) h += mxSec("words", "今天的熱門關鍵字", "和前幾天平均比", `<div class="mx-words">${W2.map(x => `<span class="${x.n > x.p * 1.5 + 0.5 ? "hot" : ""}">${esc(x.w)}<b>${x.n}</b>${x.n > x.p + 0.5 ? `<small class="up">↑</small>` : ""}</span>`).join("")}</div><p class="note">標紅的是比前幾天明顯變多的字詞。</p>`);
  // 4. 可能牽動的台股族群
  const T = topics.map(t => ({ t, n: cnt(today, t), s: MX_SECT[t] })).filter(x => x.n && x.s).sort((a, b) => b.n - a.n).slice(0, 5);
  if (T.length) h += mxSec("sect", "今天的消息最可能牽動的台股族群", "", `<ul class="mx-kv">${T.map(x => `<li><span>${esc(x.t)} <small class="note">${x.n} 則</small></span><p>${esc(x.s)}</p></li>`).join("")}</ul><p class="note">依主題對應的經驗法則，實際影響要看消息內容是利多還是利空。</p>`);
  return `<div class="mxbox">${h}</div>`;
}

/* ---------- 預測市場 ---------- */
// 聯準會選項的利率變動（基點）：「25 bps decrease」→ -25、「No change」→ 0、「50+ bps increase」→ +50
// 分析裡的事件 li：可點、展開時在底下接站內詳情；標題是展開按鈕（鍵盤、螢幕閱讀器用）。watch.html 沒載到這些函式時照舊只顯示
const mxPmLi = (sec, e) => (typeof pmOpenAttr === "function" ? " " + pmOpenAttr(`a:${sec}:${e.id}`) : "");
const mxPmBtn = (sec, e, html) => (typeof pmBtn === "function" ? pmBtn(`a:${sec}:${e.id}`, html) : html);
const mxPmLow = e => (typeof pmLow === "function" ? pmLow(e) : ""); // 交易量低標記：收合時就看得到
const mxPmDet = (sec, e) => (typeof pmDetail === "function" ? pmDetail(e, `a:${sec}:${e.id}`) : "");
const mxBps = s => { const t = String(s || ""); if (/no change|hold|unchanged|pause/i.test(t)) return 0; const m = t.match(/(\d+)\+?\s*(?:bps?|basis)/i); if (!m) return null; return /increase|hike|raise/i.test(t) ? +m[1] : /decrease|cut|lower/i.test(t) ? -m[1] : null; };
// 預測市場小四項：台灣時間（Asia/Taipei, UTC+8）結算分組與機率白話說明
const MX_POLY_GROUPS = [["today", "今天結算"], ["week", "本週結算"], ["month", "本月結算"], ["later", "更晚結算"], ["expired", "已過期（未關閉）"]];
function mxPolyTwParts(ms) {
  const d = new Date(ms + 8 * 3600e3);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay(), hh: d.getUTCHours(), mm: d.getUTCMinutes() };
}
// 取得事件的台北結算日期物件；優先解析完整 ISO 時間 endAt（UTC+8 換算），缺 endAt 時退回純日期 end（YYYY-MM-DD）；無日期或無效回 null
function mxPolyEndTw(e) {
  const rawAt = e?.endAt != null ? String(e.endAt).trim() : "";
  if (rawAt) {
    const ms = Date.parse(rawAt);
    if (Number.isFinite(ms)) return { ...mxPolyTwParts(ms), hasTime: /T\d{2}:\d{2}/.test(rawAt) };
  }
  const rawEnd = e?.end != null ? String(e.end).trim() : "";
  const m = rawEnd.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = +m[1], mo = +m[2], da = +m[3];
  const check = new Date(Date.UTC(y, mo - 1, da));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() + 1 !== mo || check.getUTCDate() !== da) return null;
  return { y, m: mo, d: da, dow: check.getUTCDay(), hh: 0, mm: 0, hasTime: false };
}
// 依 Asia/Taipei 換算分組：today（今天）／week（本週，至週日止）／month（本月）／later（更晚；無結算日亦歸此組）／expired（早於今天）
function mxPolyEndGroup(e, now = Date.now()) {
  const ev = mxPolyEndTw(e);
  if (!ev) return "later";
  const nowMs = typeof now === "number" ? now : Date.parse(now);
  if (!Number.isFinite(nowMs)) return "later";
  const n = mxPolyTwParts(nowMs);
  const ymd = p => p.y * 10000 + p.m * 100 + p.d;
  const evYmd = ymd(ev), nowYmd = ymd(n);
  if (evYmd < nowYmd) return "expired";
  if (evYmd === nowYmd) return "today";
  const daysToSun = (7 - n.dow) % 7; // 週一為首、週日為末（dow=0 表示今天就是週日，daysToSun=0）
  const sun = mxPolyTwParts(nowMs + daysToSun * 86400e3);
  if (evYmd <= ymd(sun)) return "week";
  if (ev.y === n.y && ev.m === n.m) return "month";
  return "later";
}
// 顯示用結算時間：有 endAt 時轉台北日期＋時分；僅有 end 時維持 YYYY-MM-DD（相容舊資料與測試）
function mxPolyEndText(e, compact = false) {
  const pad = v => String(v).padStart(2, "0");
  const ev = mxPolyEndTw(e);
  if (!ev) return compact ? "" : "—";
  if (compact) return `${pad(ev.m)}/${pad(ev.d)}`;
  const dStr = `${ev.y}-${pad(ev.m)}-${pad(ev.d)}`;
  return ev.hasTime ? `${dStr} ${pad(ev.hh)}:${pad(ev.mm)}（台北）` : dStr;
}
// 事件展開區：白話機率說明（市場認為約 X 成機率發生、來自真錢交易價格、會變動、非保證；low 事件補成交量低提醒）
function mxPolyProbExplainHtml(e) {
  const ms = Array.isArray(e?.markets) ? e.markets.filter(m => Number.isFinite(m?.yes)) : [];
  if (!ms.length) return "";
  const top = ms.reduce((a, b) => (b.yes > a.yes ? b : a), ms[0]);
  const pct = typeof pmPct === "function" ? pmPct(top.yes) : `${Math.round(top.yes * 100)}%`;
  const y = top.yes;
  const cheng = y >= 0.95 ? "超過 9 成" : y < 0.05 ? "不到 1 成" : `約 ${Math.round(y * 10)} 成`;
  const lbl = String(top.label || top.q || "").trim();
  const lead = lbl ? `目前最高選項「${esc(lbl)}」為 <b>${esc(pct)}</b>，代表市場認為<b>${cheng}</b>機率發生。` : `目前為 <b>${esc(pct)}</b>，代表市場認為<b>${cheng}</b>機率發生。`;
  const lowNote = e?.low ? `<p class="pm-explain-low">此事件近 24 小時成交量低，少數資金就可能推動價格，機率參考性有限。</p>` : "";
  return `<div class="pm-explain"><p><b>怎麼讀機率：</b>${lead}這個數字來自真錢交易價格，會隨最新消息與買賣持續變動，並非結果保證。</p>${lowNote}</div>`;
}
// 預測市場 P1b：事件展開區的「台股關聯」段（後端 /api/poly 附的 impact；無命中為 null 不顯示）
function mxPolyImpactHtml(e) {
  const imp = e?.impact;
  if (!imp || !imp.dir || !imp.channel) return "";
  const dirCls = imp.dir === "正面" ? "pmi-pos" : imp.dir === "負面" ? "pmi-neg" : "pmi-neu";
  const sectors = Array.isArray(imp.sectors) ? imp.sectors.filter(s => s?.name && s?.dir) : [];
  const stocks = Array.isArray(imp.stocks) ? imp.stocks.filter(s => s?.code && s?.name) : [];
  return `<div class="pmi"><div class="pmi-hd"><span class="pmi-lbl">事件關聯分析（台股）</span><span class="pmi-tag ${dirCls}">${esc(imp.dir)}</span>${imp.level ? `<span class="pmi-lv">關聯${esc(imp.level)}</span>` : ""}</div><p class="pmi-ch">${esc(imp.channel)}</p>${sectors.length ? `<div class="pmi-sec">${sectors.map(s => `<span class="pmi-s ${s.dir === "受惠" ? "pmi-pos" : "pmi-neg"}">${esc(s.name)} ${esc(s.dir)}</span>`).join("")}</div>` : ""}${stocks.length ? `<div class="pmi-stks"><span class="note">概念股</span>${stocks.map(st => `<button type="button" class="pmi-stk" data-sel="${esc(st.code)}">${esc(st.name)} <small>${esc(st.code)}</small></button>`).join("")}</div>` : ""}<p class="note pmi-disc">關聯分析為規則對照，非投資建議</p></div>`;
}
// 預測市場標題翻譯（D+A）：從 data/poly-zh.json 查中文譯文，比對 source_title 一致才採用，無譯文或標題不符回空字串（前端 fallback 英文）
function mxPolyZh(e, zhMap) {
  const map = zhMap && typeof zhMap === "object" ? zhMap : (typeof W !== "undefined" ? W.pmZh : null);
  const sid = e?.id != null ? String(e.id) : "";
  const rec = map && sid && Object.hasOwn(map, sid) ? map[sid] : null;
  if (!rec || typeof rec.zh !== "string") return "";
  if (typeof rec.source_title !== "string" || rec.source_title !== e?.title) return "";
  return rec.zh.trim();
}
function mxPolyTitleInline(e, zhMap) {
  const zh = mxPolyZh(e, zhMap);
  if (!zh) return esc(e?.title || "");
  return `${esc(zh)}<span class="pm-mt" title="由 AI 排程預先翻譯，以英文原文為準">機器翻譯</span><small class="note pm-orig-in">${esc(e?.title || "")}</small>`;
}
// ---------- 預測市場 P2：機率歷史走勢圖（原生 SVG）、已結算回顧、追蹤清單提醒 ----------
const PM_WATCH_KEY = "kline:polyWatch:v1";
const PM_WATCH_DEFAULT_TH = 0.1;
const PM_WATCH_TH_OPTS = [0.05, 0.1, 0.15, 0.2];
const PM_WATCH_MAX = 50;

function mxPolySafeUrl(u) {
  const s = String(u ?? "").trim();
  try {
    const p = new URL(s);
    if (p.protocol === "https:" && !p.username && !p.password && (p.hostname === "polymarket.com" || p.hostname.endsWith(".polymarket.com"))) {
      return p.href;
    }
  } catch {}
  return "https://polymarket.com";
}

function mxPolyOptId(m) {
  const rawId = m?.id != null && String(m.id).trim() !== "" ? String(m.id).trim().slice(0, 80)
    : (m?.conditionId != null && String(m.conditionId).trim() !== "" ? String(m.conditionId).trim().slice(0, 80) : "");
  if (rawId && rawId !== "__proto__" && rawId !== "constructor" && rawId !== "prototype") return rawId;
  const lbl = String(m?.label || m?.opt || m?.q || "是").trim().slice(0, 116) || "是";
  const key = `opt:${lbl.toLowerCase()}`;
  return key.length <= 80 && key !== "__proto__" && key !== "constructor" && key !== "prototype" ? key : "opt:default";
}

function mxPolyIsValidYmd(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

function mxPolyCleanPts(rawPts) {
  const byDate = new Map();
  for (const row of Array.isArray(rawPts) ? rawPts : []) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const d = String(row[0] || "").trim();
    const p = Number(row[1]);
    if (!mxPolyIsValidYmd(d) || !Number.isFinite(p) || p < 0 || p > 1) continue;
    byDate.set(d, p);
  }
  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function mxPolyOptsMap(rec) {
  if (!rec || typeof rec !== "object") return null;
  if (rec.options && typeof rec.options === "object" && !Array.isArray(rec.options)) return rec.options;
  if (rec.markets && typeof rec.markets === "object" && !Array.isArray(rec.markets)) return rec.markets;
  return null;
}

function mxPolyFindOptRec(rec, m) {
  const opts = mxPolyOptsMap(rec);
  if (!opts) return null;
  const mid = mxPolyOptId(m);
  if (Object.hasOwn(opts, mid)) return { optId: mid, optRec: opts[mid] };
  const lbl = String(m?.label || m?.q || "").trim().toLowerCase();
  if (lbl) {
    const lblKey = `opt:${lbl.slice(0, 116)}`;
    if (Object.hasOwn(opts, lblKey)) return { optId: lblKey, optRec: opts[lblKey] };
    if (!m?.id && !m?.conditionId) {
      for (const k of Object.keys(opts)) {
        if (!Object.hasOwn(opts, k)) continue;
        if (String(opts[k]?.opt || "").trim().toLowerCase() === lbl) return { optId: k, optRec: opts[k] };
      }
    }
  }
  return null;
}

function mxPolyPickPrimaryMarket(ev) {
  const ms = Array.isArray(ev?.markets) ? ev.markets : [];
  if (!ms.length) return null;
  let best = ms[0];
  for (const m of ms) {
    if (Number.isFinite(Number(m?.yes)) && (!Number.isFinite(Number(best?.yes)) || Number(m.yes) > Number(best.yes))) {
      best = m;
    }
  }
  return best;
}

function mxPolyTrendData(ev, hist, optIdx = -1) {
  const id = ev?.id != null ? String(ev.id) : "";
  const rec = id && hist?.events && typeof hist.events === "object" && Object.hasOwn(hist.events, id) ? hist.events[id] : null;
  const histVer = hist?.version != null ? Number(hist.version) : null;
  const optsMap = mxPolyOptsMap(rec);
  if ((histVer != null && Number.isFinite(histVer) && histVer < 2) || (rec && !optsMap && Array.isArray(rec.pts))) {
    return { opt: "", pts: [], count: 0, min: null, max: null, delta: null, legacy: true };
  }

  const ms = Array.isArray(ev?.markets) ? ev.markets : [];
  const target = Number.isInteger(optIdx) && optIdx >= 0 && optIdx < ms.length
    ? ms[optIdx]
    : mxPolyPickPrimaryMarket(ev);

  let opt = target ? String(target.label || target.q || "").trim() : "";
  let rawPts = null;
  if (target && optsMap) {
    const found = mxPolyFindOptRec(rec, target);
    if (found) {
      rawPts = found.optRec?.pts;
      if (!opt) opt = String(found.optRec?.opt || "").trim();
    }
  } else if (!target && optsMap) {
    let bestRec = null;
    for (const k of Object.keys(optsMap)) {
      if (!Object.hasOwn(optsMap, k)) continue;
      const o = optsMap[k];
      const cleaned = mxPolyCleanPts(o?.pts);
      if (!cleaned.length) continue;
      if (!bestRec || cleaned.at(-1)[1] > bestRec.cleaned.at(-1)[1]) {
        bestRec = { o, cleaned };
      }
    }
    if (bestRec) {
      rawPts = bestRec.cleaned;
      opt = String(bestRec.o?.opt || "").trim();
    }
  }

  const pts = mxPolyCleanPts(rawPts);
  if (pts.length < 2) return { opt, pts, count: pts.length, min: null, max: null, delta: null, legacy: false };
  const vals = pts.map(x => x[1]);
  return {
    opt,
    pts,
    count: pts.length,
    min: Math.min(...vals),
    max: Math.max(...vals),
    firstDate: pts[0][0],
    lastDate: pts[pts.length - 1][0],
    lastVal: pts[pts.length - 1][1],
    delta: pts[pts.length - 1][1] - pts[0][1],
    legacy: false,
  };
}

function mxPolyTrendHtml(ev, hist, optIdx = -1) {
  const td = mxPolyTrendData(ev, hist, optIdx);
  if (td.pts.length < 2) {
    const msg = td.legacy
      ? "機率走勢累積中（舊版混合快照已停用，新版分選項資料重新累積中）"
      : td.pts.length === 1
        ? `機率走勢累積中（${td.opt ? `選項「${esc(td.opt)}」` : ""}目前已有 1 天快照，累積至少 2 天後顯示走勢圖）`
        : "機率走勢累積中（尚無歷史快照，每日排程記錄後顯示）";
    return `<div class="pm-trend pm-trend-empty"><span class="pm-trend-lbl">機率走勢</span><p class="note">${msg}</p></div>`;
  }
  const w = 280, h = 72, padX = 6, padY = 8, iw = w - padX * 2, ih = h - padY * 2;
  const X = i => padX + (i / (td.pts.length - 1)) * iw;
  const Y = p => padY + (1 - Math.max(0, Math.min(1, p))) * ih;
  const coords = td.pts.map(([, p], i) => `${X(i).toFixed(1)},${Y(p).toFixed(1)}`).join(" ");
  const lastX = X(td.pts.length - 1).toFixed(1);
  const lastY = Y(td.lastVal).toFixed(1);
  const y50 = Y(0.5).toFixed(1);
  const pct = v => (typeof pmPct === "function" ? pmPct(v) : `${Math.round(v * 100)}%`);
  const dPp = td.delta * 100;
  const dTxt = Math.abs(dPp) >= 0.05
    ? `<span class="${dPp > 0 ? "up" : "down"}">${dPp > 0 ? "▲" : "▼"}${Math.abs(dPp).toFixed(1)} 個百分點</span>`
    : `<span class="note">持平</span>`;
  const fmtD = d => d.slice(5).replace("-", "/");
  return `<div class="pm-trend">
    <div class="pm-trend-hd"><span class="pm-trend-lbl">機率走勢（${td.count} 天）${td.opt ? `・${esc(td.opt)}` : ""}</span><span>${dTxt}</span></div>
    <svg class="pm-trend-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="機率歷史走勢圖：${esc(td.firstDate)} 至 ${esc(td.lastDate)}，最新 ${esc(pct(td.lastVal))}">
      <line x1="${padX}" x2="${w - padX}" y1="${padY}" y2="${padY}" stroke="var(--line)" stroke-width="0.7"/>
      <line x1="${padX}" x2="${w - padX}" y1="${y50}" y2="${y50}" stroke="var(--muted)" stroke-dasharray="3 3" stroke-width="0.7" opacity="0.55"/>
      <line x1="${padX}" x2="${w - padX}" y1="${h - padY}" y2="${h - padY}" stroke="var(--line)" stroke-width="0.7"/>
      <polyline fill="none" stroke="var(--accent)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" points="${coords}"/>
      <circle cx="${lastX}" cy="${lastY}" r="2.8" fill="var(--accent)"/>
    </svg>
    <div class="pm-trend-ax"><span>${esc(fmtD(td.firstDate))}</span><span>低 ${esc(pct(td.min))}・高 ${esc(pct(td.max))}</span><span>${esc(fmtD(td.lastDate))}（${esc(pct(td.lastVal))}）</span></div>
  </div>`;
}

function mxPolyResolvedHtml(hist, zhMap, catFilter = "") {
  const raw = Array.isArray(hist?.resolved) ? hist.resolved : [];
  const list = catFilter ? raw.filter(r => r && r.cat === catFilter) : raw.filter(Boolean);
  const pct = v => (typeof pmPct === "function" ? pmPct(v) : `${Math.round(v * 100)}%`);
  if (!list.length) {
    const emptyMsg = catFilter ? "這個分類目前尚無已結算事件回顧資料。" : "尚無已結算事件回顧資料（每日排程累積中）。";
    return `<div class="mxbox">${mxSec("pm-resolved", "已結算回顧", "累積中", `<p class="note">${emptyMsg}</p>`)}</div>`;
  }
  const rows = list.slice(0, 20).map(r => {
    const zh = mxPolyZh(r, zhMap);
    const url = mxPolySafeUrl(r.url);
    const titleHtml = zh
      ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(zh)}</a><span class="pm-mt" title="由 AI 排程預先翻譯，以英文原文為準">機器翻譯</span><small class="note pm-orig-in">${esc(r.title || "")}</small>`
      : `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(r.title || "未命名事件")}</a>`;
    const outTxt = r.outcome != null && String(r.outcome).trim() ? esc(String(r.outcome).trim()) : "結果資料不足";
    const hasPre = r.preProb != null && Number.isFinite(Number(r.preProb));
    const isMulti = r.isSingleBinary === false || (r.isSingleBinary == null && r.preOpt && !/^(是|否|yes|no)$/i.test(String(r.preOpt).trim()));
    const preDateStr = typeof r.preDate === "string" && mxPolyIsValidYmd(r.preDate.trim()) ? r.preDate.trim() : "";
    const preTxt = hasPre
      ? `${esc(pct(Number(r.preProb)))}${preDateStr ? `（${esc(preDateStr.slice(5).replace("-", "/"))}）` : ""}${r.preOpt && isMulti ? `・領先「${esc(r.preOpt)}」` : ""}`
      : "結算前機率資料不足";
    let tagHtml;
    if (r.hit === true) tagHtml = `<span class="pm-res-tag pm-res-hit">市場猜對</span>`;
    else if (r.hit === false) tagHtml = `<span class="pm-res-tag pm-res-miss">市場猜錯</span>`;
    else if (r.outcome != null && hasPre && Number(r.preProb) === 0.5) tagHtml = `<span class="pm-res-tag pm-res-na">五五波（50%）</span>`;
    else tagHtml = `<span class="pm-res-tag pm-res-na">資料不足</span>`;
    const rawDStr = String(r.resolvedAt || r.end || "").trim();
    const dStr = mxPolyIsValidYmd(rawDStr) ? rawDStr : "";
    return `<li><div class="pm-res-top"><span class="pm-res-title">${titleHtml}</span>${tagHtml}</div>
      <p class="pm-res-meta"><span class="note">${esc(r.cat || "")}${dStr ? `・${esc(dStr)} 結算` : ""}</span></p>
      <p class="pm-res-kv"><span>結果：<b>${outTxt}</b></span><span>結算前機率：<b>${preTxt}</b></span></p></li>`;
  }).join("");
  const known = list.filter(r => r.hit === true || r.hit === false);
  const hits = known.filter(r => r.hit === true).length;
  const sub = known.length ? `${list.length} 件・可判定 ${known.length} 件中猜對 ${hits} 件` : `${list.length} 件（結算前快照累積中）`;
  return `<div class="mxbox">${mxSec("pm-resolved", "已結算回顧", sub, `<ul class="pm-res-list">${rows}</ul><p class="note">結算前機率取結算日前最後一筆每日快照；無結算前快照或結果未明時誠實標示資料不足。</p>`)}</div>`;
}

function mxPolyWatchLoad(storage) {
  const st = storage !== undefined ? storage : (typeof localStorage !== "undefined" ? localStorage : null);
  const def = { v: 1, ids: [], threshold: PM_WATCH_DEFAULT_TH };
  if (!st || typeof st.getItem !== "function") return def;
  try {
    const raw = st.getItem(PM_WATCH_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.v !== 1) return def;
    const ids = [...new Set((Array.isArray(parsed.ids) ? parsed.ids : []).map(x => String(x || "").trim()).filter(Boolean))].slice(0, PM_WATCH_MAX);
    const th = Number(parsed.threshold);
    const threshold = Number.isFinite(th) && th >= 0.01 && th <= 0.5 ? +th.toFixed(4) : PM_WATCH_DEFAULT_TH;
    return { v: 1, ids, threshold };
  } catch {
    return def;
  }
}

function mxPolyWatchSave(state, storage) {
  const st = storage !== undefined ? storage : (typeof localStorage !== "undefined" ? localStorage : null);
  if (!st || typeof st.setItem !== "function") return false;
  const ids = [...new Set((Array.isArray(state?.ids) ? state.ids : []).map(x => String(x || "").trim()).filter(Boolean))].slice(0, PM_WATCH_MAX);
  const th = Number(state?.threshold);
  const threshold = Number.isFinite(th) && th >= 0.01 && th <= 0.5 ? +th.toFixed(4) : PM_WATCH_DEFAULT_TH;
  try {
    st.setItem(PM_WATCH_KEY, JSON.stringify({ v: 1, ids, threshold }));
    return true;
  } catch {
    return false;
  }
}

function mxPolyWatchToggle(state, id) {
  const sid = String(id || "").trim();
  const base = state && typeof state === "object" ? state : { v: 1, ids: [], threshold: PM_WATCH_DEFAULT_TH };
  if (!sid) return { v: 1, ids: Array.isArray(base.ids) ? base.ids.map(String) : [], threshold: base.threshold ?? PM_WATCH_DEFAULT_TH };
  const cur = Array.isArray(base.ids) ? base.ids.map(String) : [];
  if (!cur.includes(sid) && cur.length >= PM_WATCH_MAX) {
    return { v: 1, ids: cur.slice(0, PM_WATCH_MAX), threshold: base.threshold ?? PM_WATCH_DEFAULT_TH, limitHit: true };
  }
  const nextIds = cur.includes(sid) ? cur.filter(x => x !== sid) : [...cur, sid];
  return { v: 1, ids: nextIds, threshold: base.threshold ?? PM_WATCH_DEFAULT_TH };
}

function mxPolyEventDelta(ev, hist) {
  const ms = Array.isArray(ev?.markets) ? ev.markets : [];
  let best = null;
  for (const m of ms) {
    const d1Raw = m?.d1;
    const v = typeof d1Raw === "number" ? d1Raw : (typeof d1Raw === "string" && d1Raw.trim() !== "" ? Number(d1Raw) : NaN);
    if (!Number.isFinite(v)) continue;
    if (!best || Math.abs(v) > Math.abs(best.delta)) {
      const yes = m.yes != null && Number.isFinite(Number(m.yes)) ? Number(m.yes) : null;
      const prevYes = yes != null ? Math.max(0, Math.min(1, +(yes - v).toFixed(4))) : null;
      best = {
        delta: v,
        opt: String(m.label || m.q || "").trim(),
        yes,
        prevYes,
        dayGap: 1,
        isSingleDay: true,
        periodLabel: "24 小時",
        src: "d1",
      };
    }
  }
  if (best) return best;

  const id = ev?.id != null ? String(ev.id) : "";
  const histVer = hist?.version != null ? Number(hist.version) : null;
  if (histVer != null && Number.isFinite(histVer) && histVer < 2) return null;
  const rec = id && hist?.events && typeof hist.events === "object" && Object.hasOwn(hist.events, id) ? hist.events[id] : null;
  const optsMap = mxPolyOptsMap(rec);
  if (!optsMap) return null;

  let bestHist = null;
  const checkOption = (optObj, optLabel) => {
    const pts = mxPolyCleanPts(optObj?.pts);
    if (pts.length < 2) return;
    const prevRow = pts[pts.length - 2];
    const lastRow = pts[pts.length - 1];
    const delta = +(lastRow[1] - prevRow[1]).toFixed(4);
    const dayGap = Math.round((Date.parse(`${lastRow[0]}T00:00:00Z`) - Date.parse(`${prevRow[0]}T00:00:00Z`)) / 86400e3);
    if (!Number.isFinite(dayGap) || dayGap < 1) return;
    if (!bestHist || Math.abs(delta) > Math.abs(bestHist.delta)) {
      const isSingleDay = dayGap === 1;
      bestHist = {
        delta,
        opt: String(optLabel || optObj?.opt || "").trim(),
        yes: lastRow[1],
        prevYes: prevRow[1],
        dayGap,
        isSingleDay,
        periodLabel: isSingleDay ? "24 小時" : `近 ${dayGap} 日`,
        src: "hist",
      };
    }
  };

  if (ms.length) {
    for (const m of ms) {
      const found = mxPolyFindOptRec(rec, m);
      if (found) checkOption(found.optRec, String(m.label || m.q || found.optRec?.opt || "").trim());
    }
  } else {
    for (const k of Object.keys(optsMap)) {
      if (Object.hasOwn(optsMap, k)) checkOption(optsMap[k], optsMap[k]?.opt);
    }
  }
  return bestHist;
}

function mxPolyWatchAlerts(events, watchState, hist) {
  const ids = new Set((watchState?.ids || []).map(String));
  if (!ids.size) return [];
  const th = Number.isFinite(Number(watchState?.threshold)) ? Number(watchState.threshold) : PM_WATCH_DEFAULT_TH;
  const out = [];
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || !ids.has(String(ev.id))) continue;
    const d = mxPolyEventDelta(ev, hist);
    if (!d) continue;
    if (Math.abs(d.delta) + 1e-9 >= th) {
      out.push({ ev, ...d, pp: +(Math.abs(d.delta) * 100).toFixed(1) });
    }
  }
  return out.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

function mxPolyWatchHtml(events, watchState, hist, zhMap, onlyWatched = false, watchMsg = "") {
  const st = watchState || { v: 1, ids: [], threshold: PM_WATCH_DEFAULT_TH };
  const ids = Array.isArray(st.ids) ? st.ids : [];
  const th = Number.isFinite(Number(st.threshold)) ? Number(st.threshold) : PM_WATCH_DEFAULT_TH;
  const thPct = Math.round(th * 100);
  const byId = new Map((Array.isArray(events) ? events : []).map(e => [String(e.id), e]));
  const resById = new Map((Array.isArray(hist?.resolved) ? hist.resolved : []).map(r => [String(r.id), r]));
  const alerts = mxPolyWatchAlerts(events, st, hist);
  const pct = v => (typeof pmPct === "function" ? pmPct(v) : `${Math.round((v || 0) * 100)}%`);

  let h = "";
  if (alerts.length) {
    const allSingleDay = alerts.every(a => a.isSingleDay);
    h += `<section class="mk pm-alert-banner" role="status" aria-live="polite"><h3>⚠ 追蹤事件${allSingleDay ? " 24 小時" : ""}異動提醒<span class="note">${allSingleDay ? "24 小時" : "期距"}機率變化 ≥ ${thPct} 個百分點（${alerts.length} 件）</span></h3>
      <ul class="pm-alert-list">${alerts.map(a => {
        const zh = mxPolyZh(a.ev, zhMap);
        const dir = a.delta > 0 ? "▲" : "▼";
        const c = a.delta > 0 ? "up" : "down";
        const optTxt = a.opt ? `<span class="pm-alert-opt">選項「${esc(a.opt)}」</span>` : "";
        const periodTxt = a.isSingleDay ? "24 小時" : `近 ${a.dayGap} 日`;
        const probTxt = a.prevYes != null && a.yes != null
          ? `（${esc(pct(a.prevYes))} → ${esc(pct(a.yes))}）`
          : (a.yes != null ? `（目前 ${esc(pct(a.yes))}）` : "");
        return `<li><button type="button" class="linkbtn pm-alert-jump" data-pmjump="${esc(a.ev.id)}">${esc(zh || a.ev.title)}</button><span class="pm-alert-val">${optTxt}<span class="pm-alert-span">${esc(periodTxt)}</span> <b class="${c}">${dir}${a.pp.toFixed(1)} 個百分點</b>${probTxt}</span></li>`;
      }).join("")}</ul></section>`;
  }

  const thBtns = PM_WATCH_TH_OPTS.map(v => {
    const p = Math.round(v * 100);
    return `<button type="button" data-pmth="${v}" aria-pressed="${Math.abs(th - v) < 1e-6}">${p}%</button>`;
  }).join("");

  const listHtml = !ids.length
    ? `<p class="note">尚未追蹤事件。點下方事件卡片的「☆ 追蹤」即可加入（上限 ${PM_WATCH_MAX} 件）；24 小時機率變化超過 ${thPct} 個百分點時會在頁面內提醒（僅存於本機瀏覽器，不推播、不連線錢包）。</p>`
    : `<ul class="pm-watch-list">${ids.map(id => {
      const ev = byId.get(id);
      if (ev) {
        const zh = mxPolyZh(ev, zhMap);
        const d = mxPolyEventDelta(ev, hist);
        const isAlert = d && Math.abs(d.delta) + 1e-9 >= th;
        const optSpan = d?.opt ? `<small class="note">${esc(d.opt)}</small>` : "";
        const probSpan = d?.prevYes != null && d?.yes != null && isAlert
          ? `<b>${esc(pct(d.prevYes))} → ${esc(pct(d.yes))}</b>`
          : (d?.yes != null ? `<b>${esc(pct(d.yes))}</b>` : "");
        const periodSpan = d ? `<small class="note">${esc(d.periodLabel || (d.isSingleDay ? "24 小時" : `近 ${d.dayGap} 日`))}</small>` : "";
        const dHtml = d ? `<span class="${d.delta > 0 ? "up" : d.delta < 0 ? "down" : "note"}">${d.delta > 0 ? "▲" : d.delta < 0 ? "▼" : "—"}${Math.abs(d.delta * 100).toFixed(1)}pp</span>` : `<span class="note">—</span>`;
        return `<li${isAlert ? ' class="pm-watch-hot"' : ""}><button type="button" class="linkbtn pm-watch-jump" data-pmjump="${esc(id)}">${esc(zh || ev.title)}</button>${optSpan}<span class="pm-watch-stat">${probSpan}${periodSpan}${dHtml}${isAlert ? `<span class="pm-alert-chip">異動</span>` : ""}</span><button type="button" class="linkbtn pm-watch-rm" data-pmwatch="${esc(id)}" aria-label="取消追蹤 ${esc(zh || ev.title)}">移除</button></li>`;
      }
      const res = resById.get(id);
      const histEv = hist?.events && typeof hist.events === "object" && Object.hasOwn(hist.events, id) ? hist.events[id] : null;
      const label = res ? (mxPolyZh(res, zhMap) || res.title) : (histEv?.title || `事件 #${id}`);
      const statusTxt = res ? "已結算" : "目前不在即時清單";
      return `<li><span class="pm-watch-off">${esc(label)} <small class="note">（${statusTxt}）</small></span><button type="button" class="linkbtn pm-watch-rm" data-pmwatch="${esc(id)}" aria-label="取消追蹤 ${esc(label)}">移除</button></li>`;
    }).join("")}</ul>`;

  const limitAlert = watchMsg
    ? `<p class="pm-watch-limit" role="status">${esc(watchMsg)}</p>`
    : (st.limitHit ? `<p class="pm-watch-limit" role="status">追蹤清單已達上限 ${PM_WATCH_MAX} 件，請先移除部分事件再新增。</p>` : "");

  h += `<section class="mk pm-watch-box"><div class="pm-watch-hd"><h3>我的追蹤清單<span class="note">${ids.length}/${PM_WATCH_MAX} 件${ids.length >= PM_WATCH_MAX ? "（已達上限）" : ""}・異動門檻 ≥ ${thPct} 個百分點</span></h3>
    <div class="pm-watch-ctrl"><span class="mkseg pm-th-seg" role="group" aria-label="異動提醒門檻">${thBtns}</span>${ids.length ? `<button type="button" class="linkbtn pm-only-btn" data-pmonly aria-pressed="${!!onlyWatched}">${onlyWatched ? "顯示全部事件" : "僅看追蹤"}</button>` : ""}</div></div>${limitAlert}${listHtml}</section>`;
  return h;
}
function mxPolyHtml(J) {
  const E = J?.events || []; if (!E.length) return "";
  // 機率：和詳情（watch.html 的 pmPct）同一種寫法，小於 1% 時留一位小數
  const pct = v => (typeof pmPct === "function" ? pmPct(v || 0) : `${Math.round((v || 0) * 100)}%`);
  let h = "";
  // 1. 聯準會利率路徑：每場會議的選項換成基點，算機率加權的預期變動
  const F = E.filter(e => e.cat === "聯準會與利率").map(e => { const M = e.markets.map(m => ({ ...m, bp: mxBps(m.label || m.q) })).filter(m => m.bp != null); const s = M.reduce((a, m) => a + m.yes, 0); return M.length >= 2 && s > 0.5 ? { e, M, exp: M.reduce((a, m) => a + m.yes * m.bp, 0) / s, cut: M.filter(m => m.bp < 0).reduce((a, m) => a + m.yes, 0) / s } : null; }).filter(Boolean).sort((a, b) => (a.e.end || "9").localeCompare(b.e.end || "9"));
  if (F.length) h += mxSec("fed", "聯準會利率路徑", "市場用真錢押的機率", `<ul class="mx-kv">${F.slice(0, 4).map(f => `<li${mxPmLi("fed", f.e)}><span>${mxPmBtn("fed", f.e, mxPolyTitleInline(f.e))}${f.e.end ? ` <small class="note">${f.e.end.slice(5).replace("-", "/")}</small>` : ""}${mxPmLow(f.e)}</span><p>降息機率 <b class="${f.cut > 0.5 ? "mx-fav" : ""}">${pct(f.cut)}</b>・預期變動 <b class="${-f.exp > 0 ? "mx-fav" : -f.exp < 0 ? "mx-adv" : ""}">${f.exp > 0 ? "+" : ""}${Math.round(f.exp)} 個基點</b>（${f.M.map(m => `${m.bp > 0 ? "+" : ""}${m.bp}bp ${pct(m.yes)}`).join("、")}）</p>${mxPmDet("fed", f.e)}</li>`).join("")}</ul>
    <p class="note">預期變動＝各選項的利率變動 × 機率加總（各選項機率先換算成合計 100%；100 個基點＝1%，25 個基點＝一碼）。降息機率越高，對成長股、科技股越有利。</p>`);
  // 2. 市場最分歧（機率 35%～65%）與幾乎確定（≥ 90% 或 ≤ 10%）
  const top = e => e.markets[0], split = E.filter(e => { const y = top(e)?.yes; return y != null && y >= 0.35 && y <= 0.65; }).sort((a, b) => b.vol24 - a.vol24).slice(0, 6);
  const sure = E.filter(e => { const y = top(e)?.yes; return y != null && (y >= 0.9 || y <= 0.1); });
  h += mxSec("split", "市場最分歧的事件", `${split.length} 件・另有 ${sure.length} 件幾乎確定`, split.length ? `<ul class="mx-kv">${split.map(e => `<li${mxPmLi("split", e)}><span>${mxPmBtn("split", e, mxPolyTitleInline(e))} <small class="note">${esc(e.cat)}</small>${mxPmLow(e)}</span><p>${esc(top(e).label || top(e).q)} <b>${pct(top(e).yes)}</b>・24 小時成交 ${usd(e.vol24)}</p>${mxPmDet("split", e)}</li>`).join("")}</ul>` : `<p class="note">目前成交量大的事件都有明顯共識。</p>`)
    .replace("</details>", `<p class="note">機率接近一半代表市場還沒有共識，結果揭曉時對股市的衝擊通常最大；幾乎確定的事件多半已經反映在價格裡。</p></details>`);
  // 3. 注意力分布：24 小時成交量依分類
  const C = [...E.reduce((m, e) => m.set(e.cat, (m.get(e.cat) || 0) + e.vol24), new Map())].sort((a, b) => b[1] - a[1]), tot = C.reduce((a, x) => a + x[1], 0) || 1;
  h += mxSec("attn", "資金注意力分布", "24 小時成交量占比", `<ul class="mx-bars">${C.map(([c, v]) => `<li><span>${esc(c)}</span><i style="width:${Math.round(v / tot * 100)}%"></i><b>${Math.round(v / tot * 100)}%</b></li>`).join("")}</ul><p class="note">大家把錢押在哪一類事件，代表市場現在最在意什麼。</p>`);
  // 4. 重大風險機率：衰退、台海與地緣政治
  const risk = E.filter(e => e.cat === "台海與地緣政治" || (e.cat === "經濟數據與衰退" && /recession/i.test(e.title))).sort((a, b) => b.vol - a.vol).slice(0, 6);
  if (risk.length) h += mxSec("risk", "重大風險的機率", "", `<ul class="mx-kv">${risk.map(e => `<li${mxPmLi("risk", e)}><span>${mxPmBtn("risk", e, mxPolyTitleInline(e))}${mxPmLow(e)}</span><p>${esc(top(e).label || "是")} <b class="${top(e).yes >= 0.3 ? "mx-adv" : ""}">${pct(top(e).yes)}</b>${top(e).d1 ? `・24 小時 ${top(e).d1 > 0 ? "▲" : "▼"}${Math.abs(top(e).d1 * 100).toFixed(1)}` : ""}</p>${mxPmDet("risk", e)}</li>`).join("")}</ul><p class="note">這類事件機率突然升高時，台股（尤其外資持股多的權值股）容易出現避險賣壓。</p>`);
  return `<div class="mxbox">${h}</div>`;
}
{ const css = document.createElement("style"); css.textContent = `.mxbox{padding:0 12px}.mx.mkfold{margin:8px 0}.mx-big{font-size:17px;margin:4px 0}.mx-big b{font-weight:600}
.mx-cyc{display:grid;grid-template-columns:200px 1fr;gap:14px;align-items:start}@media (max-width:600px){.mx-cyc{grid-template-columns:1fr}}
.mx-q{position:relative;width:100%;max-width:220px;aspect-ratio:1;display:grid;grid-template-columns:1fr 1fr;border:1px solid var(--line);border-radius:6px;overflow:hidden;font-size:12px}
.mx-q span{display:flex;align-items:flex-start;justify-content:center;padding:6px 4px;color:var(--muted);border:1px dashed var(--line)}.mx-q .q1{order:2}.mx-q .q2{order:1}.mx-q .q3{order:3}.mx-q .q4{order:4}
.mx-q i{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 4px color-mix(in srgb,var(--accent) 30%,transparent)}
.mx-q em{position:absolute;font-style:normal;font-size:10.5px;color:var(--muted)}.mx-q .ax-x{right:4px;bottom:50%;margin-bottom:2px}.mx-q .ax-y{left:50%;top:32%;margin-left:4px}
.mx-chk{list-style:none;margin:6px 0;padding:0}.mx-chk li{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline;padding:5px 0;border-bottom:1px solid var(--line)}.mx-chk li .note{flex:1 1 100%}
.mx-dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--muted)}.mx-dot.mx-fav{background:var(--mx-fav)}.mx-dot.mx-cau{background:var(--mx-cau)}.mx-dot.mx-adv{background:var(--mx-adv)}
.mx{--mx-fav:#0b8a55;--mx-cau:#a86f00;--mx-adv:#d42a33}
:root[data-theme="dark"] .mx{--mx-fav:#2fbf80;--mx-cau:#e0ac2b;--mx-adv:#f2555d}@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .mx{--mx-fav:#2fbf80;--mx-cau:#e0ac2b;--mx-adv:#f2555d}}
.mx .mx-fav{color:var(--mx-fav)}.mx .mx-cau{color:var(--mx-cau)}.mx .mx-adv{color:var(--mx-adv)}
.mx-kv{list-style:none;margin:0;padding:0}.mx-kv li{padding:7px 0;border-bottom:1px solid var(--line)}.mx-kv li>span{display:block;font-weight:500}.mx-kv .pmlow{margin-left:6px}.mx-kv p{margin:3px 0 0;font-size:13.5px;overflow-wrap:anywhere}
.mx-gauge{position:relative;display:flex;justify-content:space-between;height:26px;margin:10px 0 4px;border-radius:13px;background:linear-gradient(90deg,color-mix(in srgb,var(--mx-fav) 45%,transparent),transparent,color-mix(in srgb,var(--mx-adv) 45%,transparent));font-size:11.5px;align-items:center;padding:0 10px;color:var(--muted)}
.mx-gauge i{position:absolute;top:-3px;width:4px;height:32px;margin-left:-2px;background:var(--ink);border-radius:2px}
.mx-tbl td,.mx-tbl th{font-size:12.5px}.mx-tbl td:first-child,.mx-tbl th:first-child,.mx-tbl td:last-child{text-align:left;white-space:normal;min-width:7em}.mx-mean2{display:none}@media (max-width:600px){.mx-tbl .mx-mean{display:none}.mx-mean2{display:block;font-size:11px;margin-top:2px}.mx-tbl td:first-child,.mx-tbl th:first-child{min-width:5.5em}.mx-tbl td,.mx-tbl th{padding-left:4px;padding-right:4px}.mx-tbl .mx-pbar{width:24px;margin-right:4px}}.mx-pbar{display:inline-block;width:46px;height:5px;margin-right:6px;background:var(--line);border-radius:3px;vertical-align:middle;overflow:hidden}.mx-pbar i{display:block;height:100%;background:var(--accent)}
.mx-tone{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.mx-tone>div{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:1px solid var(--line);border-radius:6px}
.mx-spark{display:flex;align-items:flex-end;gap:3px;height:34px;margin-top:4px}.mx-spark i{flex:1;background:var(--muted);border-radius:2px 2px 0 0;min-height:2px}.mx-spark i.up{background:var(--up)}.mx-spark i.down{background:var(--down)}
.mx-words{display:flex;flex-wrap:wrap;gap:6px}.mx-words span{display:inline-flex;gap:4px;align-items:baseline;padding:3px 9px;border:1px solid var(--line);border-radius:12px;font-size:13px}.mx-words span.hot{border-color:var(--up)}.mx-words b{font-size:11px;color:var(--muted)}
.mx-bars{list-style:none;margin:0;padding:0}.mx-bars li{display:grid;grid-template-columns:8.5em 1fr 3em;gap:8px;align-items:center;padding:4px 0;font-size:13px}.mx-bars i{height:8px;background:var(--accent);border-radius:4px;min-width:2px}.mx-bars b{text-align:right;font-weight:500}
.pmi{margin:8px 0;padding:8px 10px;border:1px solid var(--line);border-radius:6px;background:var(--surface)}.pmi-hd{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:4px}.pmi-lbl{font-weight:600;font-size:12.5px;color:var(--muted)}
.pmi-tag,.pmi-lv,.pmi-s{display:inline-block;padding:1px 7px;border:1px solid var(--line);border-radius:10px;font-size:12px;line-height:1.4}.pmi-lv{color:var(--muted)}
.pmi-pos{color:var(--up);border-color:color-mix(in srgb,var(--up) 45%,transparent);background:color-mix(in srgb,var(--up) 10%,transparent)}.pmi-neg{color:var(--down);border-color:color-mix(in srgb,var(--down) 45%,transparent);background:color-mix(in srgb,var(--down) 10%,transparent)}.pmi-neu{color:var(--muted)}
.pmi-ch{margin:4px 0;font-size:13px;line-height:1.5;overflow-wrap:anywhere}.pmi-sec,.pmi-stks{display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin:5px 0}
.pmi-stk{display:inline-flex;align-items:baseline;gap:3px;padding:3px 8px;border:1px solid var(--line);border-radius:12px;background:var(--surface-2);color:var(--ink);font:inherit;font-size:12.5px;line-height:1.3;cursor:pointer}.pmi-stk:hover{border-color:var(--accent);color:var(--accent)}.pmi-stk:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.pmi-stk small{font-size:11px;color:var(--muted);font-family:var(--font-num)}.pmi-disc{margin:6px 0 0;font-size:11.5px}
.pm-explain{margin:8px 0;padding:8px 10px;border-left:3px solid var(--accent);border-radius:0 6px 6px 0;background:color-mix(in srgb,var(--accent) 7%,var(--surface));font-size:12.5px;line-height:1.55;overflow-wrap:anywhere}.pm-explain p{margin:0}.pm-explain-low{margin:4px 0 0!important;color:var(--warn,#a86f00);font-weight:500}
.pmgrp{margin-top:6px}.pmgrp-hd{display:flex;align-items:baseline;gap:6px;margin:10px 12px 4px;padding:4px 0;border-bottom:1px solid var(--line);font-size:13px;font-weight:600;color:var(--ink)}.pmgrp-hd span{font-size:12px;font-weight:400;color:var(--muted)}
.pmact{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:4px}.pmact .pmtog{margin-top:0}.pmshare{font-size:12.5px;color:var(--muted)}.pmshare:hover{color:var(--accent)}.pmshare.copied{color:var(--up)}
.pm-mt{display:inline-block;margin-left:5px;padding:0 5px;border:1px solid var(--line);border-radius:8px;font-size:10.5px;font-weight:500;line-height:1.5;color:var(--muted);background:var(--surface-2);vertical-align:middle;white-space:nowrap}
.pm-orig{margin:2px 0 4px;font-size:12px;line-height:1.4;overflow-wrap:anywhere}
.pm-orig-in{display:block;font-weight:400;font-size:11.5px;line-height:1.35;margin-top:2px;overflow-wrap:anywhere}
.mk.pm.pm-flash{box-shadow:0 0 0 2px var(--accent);transition:box-shadow .4s ease}
.pm-trend{margin:8px 0;padding:8px 10px;border:1px solid var(--line);border-radius:6px;background:var(--surface)}.pm-trend-hd{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:4px 8px;margin-bottom:4px;font-size:12.5px}.pm-trend-lbl{font-weight:600;color:var(--muted)}.pm-trend-svg{display:block;width:100%;height:72px}.pm-trend-ax{display:flex;justify-content:space-between;gap:6px;margin-top:3px;font-size:11.5px;color:var(--muted);font-family:var(--font-num)}.pm-trend-empty p{margin:4px 0 0}
.pm-res-list{list-style:none;margin:0;padding:0}.pm-res-list li{padding:8px 0;border-bottom:1px solid var(--line)}.pm-res-list li:last-child{border-bottom:0}.pm-res-top{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:6px 8px}.pm-res-title{flex:1 1 14em;min-width:0;font-weight:500;overflow-wrap:anywhere}.pm-res-title a{color:var(--text);text-decoration:none}.pm-res-title a:hover{text-decoration:underline}.pm-res-meta{margin:2px 0 0;font-size:12px}.pm-res-kv{display:flex;flex-wrap:wrap;gap:4px 14px;margin:4px 0 0;font-size:12.5px}
.pm-res-tag{display:inline-block;padding:1px 7px;border:1px solid var(--line);border-radius:10px;font-size:11.5px;font-weight:500;white-space:nowrap}.pm-res-hit{color:var(--up);border-color:color-mix(in srgb,var(--up) 45%,transparent);background:color-mix(in srgb,var(--up) 10%,transparent)}.pm-res-miss{color:var(--down);border-color:color-mix(in srgb,var(--down) 45%,transparent);background:color-mix(in srgb,var(--down) 10%,transparent)}.pm-res-na{color:var(--muted);background:var(--surface-2)}
.pm-alert-banner{border-left:3px solid var(--warn,#c77c00)!important;background:color-mix(in srgb,var(--warn,#c77c00) 8%,var(--surface))!important}.pm-alert-list{list-style:none;margin:6px 0 0;padding:0}.pm-alert-list li{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:4px 10px;padding:4px 0;border-top:1px solid var(--line)}.pm-alert-list li:first-child{border-top:0}.pm-alert-jump{text-align:left;font-weight:500;overflow-wrap:anywhere}.pm-alert-val{display:inline-flex;flex-wrap:wrap;align-items:baseline;gap:2px 6px;font-size:12.5px;font-family:var(--font-num);max-width:100%;overflow-wrap:anywhere}.pm-alert-opt{color:var(--ink);font-family:inherit}.pm-alert-span{font-size:11.5px;color:var(--muted)}
.pm-watch-box{margin-top:6px}.pm-watch-hd{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px 10px}.pm-watch-hd h3{margin:0}.pm-watch-ctrl{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.pm-th-seg{flex-wrap:wrap}.pm-only-btn{font-size:12.5px}.pm-only-btn[aria-pressed="true"]{color:var(--accent);font-weight:600}.pm-watch-limit{margin:6px 0 2px;padding:5px 8px;border-radius:6px;font-size:12.5px;color:var(--warn,#a86f00);background:color-mix(in srgb,var(--warn,#c77c00) 12%,var(--surface));border:1px solid color-mix(in srgb,var(--warn,#c77c00) 40%,transparent)}
.pm-watch-list{list-style:none;margin:6px 0 0;padding:0}.pm-watch-list li{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px;padding:5px 0;border-bottom:1px solid var(--line);font-size:13px}.pm-watch-list li:last-child{border-bottom:0}.pm-watch-jump,.pm-watch-off{flex:1 1 12em;min-width:0;text-align:left;overflow-wrap:anywhere}.pm-watch-stat{display:inline-flex;flex-wrap:wrap;align-items:center;gap:5px;font-family:var(--font-num);font-size:12.5px;max-width:100%;overflow-wrap:anywhere}.pm-watch-rm{font-size:12px;color:var(--muted)}.pm-watch-rm:hover{color:var(--down)}
.pm-alert-chip{display:inline-block;padding:0 6px;border-radius:8px;font-size:11px;font-weight:600;color:var(--warn,#a86f00);border:1px solid color-mix(in srgb,var(--warn,#c77c00) 50%,transparent);background:color-mix(in srgb,var(--warn,#c77c00) 14%,transparent);max-width:100%;overflow-wrap:anywhere}
.pmwatch{font-size:12.5px;color:var(--muted)}.pmwatch:hover,.pmwatch.watched{color:var(--accent)}.pmwatch.watched{font-weight:600}
.mk.pm.pm-alert{border-color:color-mix(in srgb,var(--warn,#c77c00) 60%,var(--line));box-shadow:inset 3px 0 0 var(--warn,#c77c00)}`; document.head.appendChild(css); }
