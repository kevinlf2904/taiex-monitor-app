/* ================= 財報延伸：選股「條件組合」、財報「事件回測」「估值地圖」、庫存「總經敏感度」 =================
   條件組合：月營收連續年增、創新高、年增率、三率三升、毛利率、本益比（絕對值或低於同產業中位數）、殖利率、法人近幾日買超，任意組合，可以存成自己的組合。
     資料：data/earn-hist.json（連續年增、新高、三率）、/api/oapi?earn=1（月營收年增、產業）、/api/screen?bw=1（本益比、殖利率）、/api/daily（法人，和資金雷達同一份）。
   事件回測：data/event-study.json（scripts/event-study.mjs 每天收盤後用全市場日 K 算：營收創新高、三率三升…之後 5／10／20 天的報酬）。
   估值地圖：同產業每家公司的本益比（橫軸）× 月營收年增（縱軸），圓圈大小是營收，點一下看個股。
   總經敏感度：持股日報酬對美元兌台幣、美債 10 年期殖利率、費半、那斯達克的 Beta（quant.js 的 macroBeta），換算成「因子動一下，持股大約動多少」。
   用到 watch.html 的 W、esc、cls、getJ、store、renderList、nameOf、fmtP、toast、holdRows、loadMoney，earn.js 的 ER、erLoad、erPct，earnx.js 的 EX_TW_VIEWS、exNote，
   tools.js 的 mfValLoad、dailyFresh，quant.js 的 macroBeta、qMed、qCards、qP。 */
async function ehLoad() {
  if (W.ehist) return W.ehist; if (W.ehistP) return W.ehistP;
  return (W.ehistP = fetch("data/earn-hist.json", { cache: "no-cache", signal: tmo(20000) }).then(r => (r.ok ? r.json() : null)).catch(() => null).then(j => { W.ehistP = null; if (j) W.ehist = j; return j; }));
}

/* ---------- 選股：條件組合 ---------- */
// [鍵, 名稱, 參數選項（null＝只有開關）, 預設參數, 單位, 需要的資料]
const CB_CONDS = [
  ["streak", "月營收連續年增", [3, 6, 12], 6, "個月以上", "eh"], ["hi", "月營收創新高", [12, 24, 36], 12, "個月新高", "eh"], ["yoy", "月營收年增", [10, 20, 30, 50], 20, "% 以上", "er"],
  ["pm3", "三率三升", null, true, "毛利率、營益率、淨利率都比上一季高", "eh"], ["gm", "毛利率", [20, 30, 40, 50], 30, "% 以上", "eh"],
  ["pe", "本益比", [10, 12, 15, 20, 30], 15, "倍以下（不含虧損）", "bw"], ["peInd", "本益比低於同產業中位數", null, true, "和同產業比相對便宜", "bw"], ["dy", "殖利率", [3, 4, 5, 6], 4, "% 以上", "bw"],
  ["inst", "三大法人合計買超", [1, 3, 5, 10], 5, "日", "mf"], ["trust", "投信合計買超", [1, 3, 5, 10], 3, "日", "mf"]];
const CB_PRESETS = [["成長股", { streak: 6, pm3: true }], ["價值成長", { yoy: 20, pe: 15 }], ["法人認養", { trust: 5, yoy: 10 }], ["高殖利率＋成長", { dy: 4, streak: 3 }]];
const CB = () => (W.cb ||= { c: store.get("watch:cb", null) || { ...CB_PRESETS[0][1] }, saved: store.get("watch:cbs", []) || [] });
const cbSave = () => { const S = CB(); store.set("watch:cb", S.c); store.set("watch:cbs", S.saved); };
const cbNeed = c => new Set(["er", ...CB_CONDS.filter(x => c[x[0]] != null && c[x[0]] !== false).map(x => x[5])]);
const cbDays = c => Math.max(c.inst || 0, c.trust || 0);
function cbMissing(c) {
  const N = cbNeed(c); return [...N].filter(k => (k === "eh" ? !W.ehist : k === "er" ? !ER().data?.rows : k === "bw" ? !mfValOk() : k === "mf" ? W.mf.days.length < cbDays(c) && !(W.mf.days.length && W.mf.tried?.size > cbDays(c) * 2 + 10) : false));
}
async function cbLoad() {
  const S = CB(), miss = cbMissing(S.c); if (S.busy || !miss.length || W.off) return; S.busy = true;
  S.tk = miss.join(","); // 同一組缺的資料只自動載入一次；抓不到時顯示「重試」，不會一直重抓
  try { await Promise.all(miss.map(k => (k === "eh" ? ehLoad() : k === "er" ? erLoad() : k === "bw" ? mfValLoad() : k === "mf" ? loadMoney(Math.max(cbDays(S.c), 1)) : null))); } catch {}
  S.busy = false; if (W.lt === "screen" && W.scrG === "combo") renderList();
}
function cbRows(c) {
  const R = (ER().data?.rows || []).filter(r => /^\d{4}$/.test(r[0])), EH = W.ehist, V = W.mfVal || {}, st = new Map((EH?.streak?.rows || []).map(r => [r[0], r])), pm = new Map((EH?.pm?.rows || []).map(r => [r[0], r]));
  const nd = cbDays(c), days = nd ? W.mf.days.slice(-nd) : [], flow = new Map();
  for (const D of days) for (const x of D.rows) { const f = flow.get(x[0]) || [0, 0]; f[0] += (x[4] || 0) + (x[5] || 0) + (x[6] || 0); f[1] += x[5] || 0; flow.set(x[0], f); }
  const peBy = new Map(); for (const r of R) { const pe = V[r[0]]?.[0]; if (pe > 0 && r[2]) (peBy.get(r[2]) || peBy.set(r[2], []).get(r[2])).push(pe); }
  const peMed = new Map([...peBy].map(([g, A]) => [g, qMed(A)]));
  const out = [];
  for (const r of R) {
    const s = st.get(r[0]), p = pm.get(r[0]), v = V[r[0]], f = flow.get(r[0]), x = { c: r[0], n: r[1], ind: r[2], yoy: r[6], s: s?.[4] ?? 0, hi: s?.[7] ?? 0, pm3: !!(p && p[7] > 0 && p[8] > 0 && p[9] > 0), gm: p?.[4] ?? r[11] ?? null, pe: v?.[0] ?? null, dy: v?.[2] ?? null, inst: f?.[0] ?? null, trust: f?.[1] ?? null, pem: peMed.get(r[2]) ?? null };
    if (c.streak && !(x.s >= c.streak)) continue; if (c.hi && !(x.hi >= c.hi)) continue; if (c.yoy && !(x.yoy >= c.yoy)) continue; if (c.pm3 && !x.pm3) continue; if (c.gm && !(x.gm >= c.gm)) continue;
    if (c.pe && !(x.pe > 0 && x.pe <= c.pe)) continue; if (c.peInd && !(x.pe > 0 && x.pem != null && x.pe < x.pem)) continue; if (c.dy && !(x.dy >= c.dy)) continue;
    if (c.inst && !(x.inst > 0)) continue; if (c.trust && !(x.trust > 0)) continue;
    out.push(x);
  }
  return out.sort((a, b) => (b.yoy ?? -1e9) - (a.yoy ?? -1e9));
}
// 本益比整個市場都沒有（上市或上櫃其中一個來源失敗，API 仍回成功）：回傳缺的市場
function bwGap() {
  const V = W.mfVal || {}, seen = {}; if (!mfValOk()) return [];
  for (const r of ER().data?.rows || []) if (/^\d{4}$/.test(r[0]) && r[3]) seen[r[3]] ||= !!V[r[0]];
  return Object.keys(seen).filter(m => !seen[m]);
}
/* ---------- 選股：策略雷達（#471 N2 第一段）：已存的組合各自記住上一次的結果，資料更新後列出「新進／移出」 ----------
   只在這台瀏覽器比對，不動排程、不推播。存在 kline:radar:v1（新鍵）：{ 組合名稱: { k: 條件字串, cur: { sig, at, codes }, prev: 同格式 | null } }。
   sig＝這次用到的資料版本（月營收年月、法人最後一天；本益比／殖利率的 API 沒有給資料日期、營收三率檔的 updated 是排程執行時間，這兩種用內容算版本）：
   sig 變了才把 cur 移到 prev；週末、假日資料沒變就不動。資料沒拿到（或只拿到一個市場）時不算、不寫基準。
   所以同一份資料重新整理幾次，新進／移出都不變；隔了幾天才打開，就是「和上次打開時比」。每份結果最多記 300 檔，組合刪掉時一併清掉。 */
const RD_KEY = "radar:v1", RD_MAX = 300;
const rdTw = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const rdCondKey = c => JSON.stringify(Object.entries(c || {}).filter(([, v]) => v != null && v !== false).sort());
const RD_VER = new WeakMap(), rdVer = (o, v = o) => { if (!o) return ""; if (!RD_VER.has(o)) RD_VER.set(o, (syncHash(v) >>> 0).toString(36)); return RD_VER.get(o); }; // 同一份物件只算一次
function rdSig(c) {
  const N = cbNeed(c), nd = cbDays(c), parts = [];
  if (N.has("er")) parts.push("er" + (ER().data?.ym || ""));
  if (N.has("eh")) parts.push("eh:" + rdVer(W.ehist, { s: W.ehist?.streak, p: W.ehist?.pm }));
  if (N.has("bw")) parts.push("bw:" + rdVer(W.mfVal));
  if (N.has("mf") && nd) parts.push("mf" + (W.mf.days.at(-1)?.date || ""));
  return parts.join("|");
}
function rdAll() { const v = store.get(RD_KEY, null); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; }
const rdSnap = x => (x && typeof x.sig === "string" && Array.isArray(x.codes) ? { sig: x.sig, at: String(x.at || ""), codes: x.codes.filter(c => typeof c === "string").slice(0, RD_MAX) } : null);
// 舊版 sig 用日期（bw2026-12-22、eh2026-12-22）：其他部分沒變、結果也相同就當成同一份資料，只換版本字串，升級當天不洗掉變化
const RD_OLD = /(^|\|)(bw|eh)\d{4}-\d\d-\d\d/, rdRest = s => s.split("|").filter(x => !/^(bw|eh)/.test(x)).join("|");
// 算一次全部已存組合：資料齊的回 { name, n, add, del, at, prevAt, first }，還沒齊的回 { name, miss }
function rdRun() {
  const S = CB(), A = rdAll(), out = [], keep = {}, nmAll = new Map((ER().data?.rows || []).map(r => [r[0], r[1]])); let dirty = false; const gap = bwGap().length > 0;
  for (const x of S.saved) {
    const miss = cbMissing(x.c); if (gap && cbNeed(x.c).has("bw")) miss.push("bw"); if (miss.length) { out.push({ name: x.name, miss }); if (A[x.name]) keep[x.name] = A[x.name]; continue; }
    const rows = cbRows(x.c), codes = rows.slice(0, RD_MAX).map(r => r.c), sig = rdSig(x.c), k = rdCondKey(x.c), old = A[x.name];
    let e = old && old.k === k && rdSnap(old.cur) ? { k, cur: rdSnap(old.cur), prev: rdSnap(old.prev) } : null;
    if (!e) { e = { k, cur: { sig, at: rdTw(), codes }, prev: null }; dirty = true; }
    else if (e.prev?.sig === sig) {} // 拿到的是上一版（快取比較舊）：不當成新資料，基準不動
    else if (RD_OLD.test(e.cur.sig) && rdRest(e.cur.sig) === rdRest(sig) && e.cur.codes.join() === codes.join()) { e.cur = { ...e.cur, sig }; dirty = true; }
    else if (e.cur.sig !== sig) { e = { k, cur: { sig, at: rdTw(), codes }, prev: e.cur }; dirty = true; }
    else if (e.cur.codes.join() !== codes.join()) { e.cur = { ...e.cur, codes }; dirty = true; } // 同一份資料但結果不同（例如資料晚到補齊）：更新這次的結果，不動基準
    keep[x.name] = e;
    const P = new Set(e.prev?.codes || []), C = new Set(e.cur.codes), nm = c => nmAll.get(c) || c;
    out.push({ name: x.name, n: rows.length, first: !e.prev, at: e.cur.at, prevAt: e.prev?.at || "",
      add: e.prev ? e.cur.codes.filter(c => !P.has(c)).map(c => [c, nm(c)]) : [], del: e.prev ? e.prev.codes.filter(c => !C.has(c)).map(c => [c, nm(c)]) : [] });
  }
  if (dirty || Object.keys(A).some(k => !(k in keep))) store.set(RD_KEY, keep);
  return out;
}
function rdHtml() {
  const S = CB(); if (!S.saved.length) return "";
  const R = rdRun(), md = d => (d ? d.slice(5).replace("-", "/") : ""), miss = [...new Set(R.flatMap(r => r.miss || []))];
  const failed = miss.length && !S.busy && !W.off && S.rdone === miss.join(","), nmOf = L => L.map(k => ({ eh: "營收、三率", er: "月營收", bw: "本益比", mf: "法人" })[k]).join("、"); // rdone：真的載入完還是缺才算失敗（rtk 只代表排定要載入）
  if (miss.length && !S.busy && !W.off && S.rtk !== miss.join(",")) { S.rtk = miss.join(","); setTimeout(rdLoad, 0); }
  const chips = (L, f) => L.slice(0, 20).map(f).join("") + (L.length > 20 ? `<span class="note">…另 ${L.length - 20} 檔</span>` : "");
  const li = r => {
    const head = r.miss ? `<span class="note">${S.busy ? "載入資料中…" : failed ? `⚠︎ ${nmOf(r.miss)}暫時拿不到，這次不比對，保留上次的基準` : "資料還沒載入"}</span>`
      : `<span>符合 ${r.n} 檔</span><span class="note">${r.first ? `${md(r.at)} 建立基準，下次資料更新後列出變化` : `${md(r.prevAt)} → ${md(r.at)}`}</span>`;
    const body = r.miss || r.first ? "" : `<div class="rdd"><span class="${r.add.length ? "up" : "note"}">新進 ${r.add.length}</span>${chips(r.add, ([c, n]) => `<button class="linkbtn" data-sel="${esc(c)}">${esc(n)} ${esc(c)}</button>`)}
      <span class="${r.del.length ? "down" : "note"}">移出 ${r.del.length}</span>${chips(r.del, ([c, n]) => `<button class="linkbtn" data-sel="${esc(c)}">${esc(n)} ${esc(c)}</button>`)}</div>`;
    return `<li data-rd="${esc(r.name)}"><div class="rdh"><button class="ichip" data-cbsv="${S.saved.findIndex(x => x.name === r.name)}">${esc(r.name)}</button>${head}</div>${body}</li>`;
  };
  return `<section class="csec rdx"><h3>策略雷達 <span class="note">我的組合和上一份資料比：新符合、不再符合的股票</span></h3><ul class="rdlist">${R.map(li).join("")}</ul>${failed ? `<p class="note"><button type="button" class="btn sm" data-rdretry>重試</button></p>` : ""}
    <p class="note">只在這台裝置比對（開了備份同步會一起同步）；資料每天收盤後更新，不是即時，也不是投資建議。</p></section>`;
}
async function rdLoad() {
  const S = CB(); if (W.off) return; if (S.busy) { S.rtk = null; return; } /* 條件組合正在載入：它載完重畫時再排 */ const key = S.rtk, all = S.saved.map(x => x.c), miss = [...new Set(all.flatMap(cbMissing))], show = () => { if (W.lt === "screen" && W.scrG === "combo") renderList(); }; if (!miss.length) { S.rdone = key; return show(); } // 只缺一個市場的本益比：沒有要載的，重畫一次說明原因
  S.busy = true; const nd = Math.max(1, ...all.map(cbDays));
  try { await Promise.all(miss.map(k => (k === "eh" ? ehLoad() : k === "er" ? erLoad() : k === "bw" ? mfValLoad() : k === "mf" ? loadMoney(nd) : null))); } catch {}
  S.busy = false; if (ER().loading) { S.rtk = null; return setTimeout(show, 500); } // 月營收正由別頁載入：等它，不算失敗
  S.rdone = key; show();
}
function cbHtml() {
  const S = CB(), c = S.c, miss = cbMissing(c), on = CB_CONDS.filter(x => c[x[0]] != null && c[x[0]] !== false);
  const failed = miss.length && !S.busy && S.tk === miss.join(","); if (miss.length && !S.busy && !failed && !W.off) setTimeout(cbLoad, 0);
  const same = (a, b) => JSON.stringify(Object.entries(a).filter(([, v]) => v != null && v !== false).sort()) === JSON.stringify(Object.entries(b).filter(([, v]) => v != null && v !== false).sort());
  const R = miss.length ? null : cbRows(c), D = ER().data, nd = cbDays(c);
  return rdHtml() + `<section class="csec cbx"><h3>條件組合 <span class="note">勾選條件，全部符合的才列出（台股上市櫃）</span></h3>
    <div class="cbpre"><span class="note">預設</span>${CB_PRESETS.map(([t, p], i) => `<button class="ichip" data-cbpre="${i}" aria-pressed="${same(c, p)}">${t}</button>`).join("")}
      ${S.saved.length ? `<span class="note">我的組合</span>${S.saved.map((x, i) => `<span class="cbsv"><button class="ichip" data-cbsv="${i}" aria-pressed="${same(c, x.c)}">${esc(x.name)}</button><button class="linkbtn" data-cbdel="${i}" aria-label="刪除 ${esc(x.name)}">✕</button></span>`).join("")}` : ""}</div>
    <div class="cbconds">${CB_CONDS.map(([k, t, opts, d, u]) => { const v = c[k], act = v != null && v !== false;
      return `<label class="cbc${act ? " on" : ""}"><input type="checkbox" data-cbk="${k}" ${act ? "checked" : ""}><b>${t}</b>${opts ? `${k === "inst" || k === "trust" ? `<span class="note">近</span>` : ""}<select data-cbp="${k}" aria-label="${t}">${opts.map(o => `<option value="${o}" ${(act ? v : d) === o ? "selected" : ""}>${o}</option>`).join("")}</select>` : ""}<span class="note">${u}</span></label>`; }).join("")}</div>
    <div class="irform"><button class="btn sm" data-cbsave>儲存這個組合</button><button class="btn sm" data-cbgrp ${R?.length ? "" : "disabled"}>結果存成自選群組</button></div>
    ${!on.length ? `<p class="note">至少勾一個條件。</p>` : !R ? `<p class="note">${W.off ? "需要部署到網站才有資料。" : `${failed ? "⚠︎ 暫時拿不到" : "載入"}${miss.map(k => ({ eh: "營收、三率", er: "月營收", bw: "本益比", mf: `法人（${nd} 日）` })[k]).join("、")}資料${failed ? `。<button class="btn sm" data-cbretry>重試</button>` : "…"}`}</p>`
      : `<h4>符合 ${R.length} 檔${R.length > 150 ? "（只列前 150 檔）" : ""} <span class="note">依月營收年增排序${D?.ym ? `・月營收 ${erYm(D.ym)}` : ""}${W.ehist?.pm?.q ? `・三率 ${esc(W.ehist.pm.q)}` : ""}${nd ? `・法人最近 ${Math.min(nd, W.mf.days.length)} 個交易日` : ""}</span></h4>
      ${cbNeed(c).has("bw") && bwGap().length ? `<p class="note err" role="status">⚠︎ 結果不完整：${esc(bwGap().join("、"))}的本益比、殖利率這次沒拿到，下面不含這些股票。</p>` : ""}${R.length ? `<div class="ctbl"><table class="cbtbl"><thead><tr><th>股票</th><th>產業</th><th>年增</th><th>連續年增</th><th>三率</th><th>本益比</th><th>殖利率</th>${nd ? "<th>法人買超（張）</th>" : ""}</tr></thead><tbody>${R.slice(0, 150).map(x => `<tr>
        <td><button class="linkbtn" data-sel="${esc(x.c)}">${esc(x.n)} ${esc(x.c)}</button></td><td>${esc(x.ind || "")}</td><td class="${cls(x.yoy)}">${erPct(x.yoy)}</td><td>${x.s ? x.s + " 月" : "—"}${x.hi ? `<small class="note"> 新高 ${x.hi}</small>` : ""}</td>
        <td>${x.pm3 ? `<b class="up">三升</b>` : ""}${x.gm != null ? `<small class="note"> 毛利 ${x.gm}%</small>` : ""}</td><td>${x.pe > 0 ? x.pe.toFixed(1) : "—"}${x.pem != null && x.pe > 0 ? `<small class="note"> 業 ${x.pem.toFixed(1)}</small>` : ""}</td><td>${x.dy != null ? x.dy + "%" : "—"}</td>
        ${nd ? `<td class="${cls(c.trust && !c.inst ? x.trust : x.inst)}">${x.inst == null ? "—" : `${Math.round(x.inst).toLocaleString()}${x.trust ? `<small class="note"> 投信 ${Math.round(x.trust).toLocaleString()}</small>` : ""}`}</td>` : ""}</tr>`).join("")}</tbody></table></div>` : `<p class="note">沒有同時符合的股票，試著放寬或拿掉一個條件。</p>`}`}</section>`;
}
$("#lx").addEventListener("change", e => {
  if (W.lt !== "screen" || W.scrG !== "combo") return; const t = e.target, S = CB(), C = k => CB_CONDS.find(x => x[0] === k);
  if (t.dataset.cbk) { const k = t.dataset.cbk, x = C(k); if (t.checked) S.c[k] = x[2] ? +(t.closest(".cbc").querySelector("select")?.value || x[3]) : true; else delete S.c[k]; cbSave(); renderList(); }
  else if (t.dataset.cbp) { const k = t.dataset.cbp; S.c[k] = +t.value; cbSave(); renderList(); }
});
$("#lx").addEventListener("click", e => {
  if (W.lt !== "screen" || W.scrG !== "combo") return; const b = e.target.closest("[data-cbpre],[data-cbsv],[data-cbdel],[data-cbsave],[data-cbgrp],[data-cbretry],[data-rdretry]"); if (!b) return; const S = CB(), d = b.dataset;
  if (b.hasAttribute("data-rdretry")) { if (bwGap().length) W.mfVal = null; S.rtk = S.rdone = S.tk = null; return renderList(); }
  if (b.hasAttribute("data-cbretry")) { S.tk = null; return cbLoad(); }
  if (d.cbpre != null) { S.c = { ...CB_PRESETS[+d.cbpre][1] }; cbSave(); return renderList(); }
  if (d.cbsv != null) { S.c = { ...S.saved[+d.cbsv].c }; cbSave(); return renderList(); }
  if (d.cbdel != null) { S.saved.splice(+d.cbdel, 1); cbSave(); return renderList(); }
  if (b.hasAttribute("data-cbsave")) { const n = prompt("組合名稱", CB_CONDS.filter(x => S.c[x[0]] != null).map(x => x[1]).slice(0, 2).join("＋")); if (!n?.trim()) return; S.saved = [...S.saved.filter(x => x.name !== n.trim()), { name: n.trim().slice(0, 20), c: { ...S.c } }].slice(-12); cbSave(); toast("已儲存", 1500); return renderList(); }
  if (b.hasAttribute("data-cbgrp")) { const R = cbRows(S.c).slice(0, 50).map(x => x.c), n = prompt(`把前 ${R.length} 檔存成自選群組，群組名稱`, "條件選股"); if (!n?.trim()) return;
    const g = W.groups.find(x => x.name === n.trim()); if (g) g.list = R; else W.groups.push({ name: n.trim().slice(0, 12), list: R }); saveGroups(); toast(`已存成「${n.trim()}」群組（${R.length} 檔）`); }
});

/* ---------- 財報 → 事件回測 ---------- */
// 備援站（datasrc.js 設 __klIsBackup）的 W.off 是假 404 造成的，事件回測的靜態檔照讀；正式站退回原本的 W.off
async function evsLoad() {
  if (W.evsBusy || (W.off && self.__klIsBackup !== true)) return; W.evsBusy = true;
  try { const r = await fetch("data/event-study.json", { cache: "no-cache", signal: tmo(20000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); W.evs = await r.json(); } catch (e) { W.evs = { err: e.message }; }
  W.evsBusy = false; if (W.lt === "earn") renderList();
}
const pc1 = v => (v == null ? "—" : qP(v)), pcw = v => (v == null ? "—" : `${Math.round(v * 100)}%`);
function fxEvt(E) {
  const J = W.evs; if (!J && !W.evsBusy) setTimeout(evsLoad, 0);
  if (!J?.types) return `<section class="mk"><h3>事件回測</h3><p class="note">${J?.err ? "還沒有回測資料：每個交易日收盤後由排程用全市場日 K 計算，第一次跑完後就會出現。" : "載入中…"}</p></section>`;
  const t = store.get("watch:erevt", "high"), T = J.types.find(x => x.t === t) || J.types[0], N = J.ns || [5, 10, 20], last = N.at(-1);
  const bins = ["< −20%", "−20～−15", "−15～−10", "−10～−5", "−5～0", "0～5", "5～10", "10～15", "15～20", "≥ 20%"], hm = Math.max(1, ...(T.hist || []));
  return `<section class="mk"><h3>財報事件回測<span class="note">${J.from}～${J.to}・${J.stocks} 檔上市櫃股票</span>${exNote("事件回測", "把過去發生同一種財報事件的股票全部找出來，看公布後持有 5、10、20 個交易日的報酬。月營收一律用次月 11 日之後第一個交易日的收盤價進場、季報用法定期限隔天之後，不會用到當時還沒公布的數字；不含手續費與稅。")}</h3>
    <div class="ichips erchips">${J.types.map(x => `<button class="ichip" data-erevt="${x.t}" aria-pressed="${x.t === T.t}">${esc(x.name)}</button>`).join("")}</div>
    <p class="note">${esc(T.desc)}。贏大盤＝和同一段期間全市場平均（等權）相比的超額報酬。</p>
    <div class="ctbl"><table class="evtbl"><thead><tr><th>持有</th><th>樣本</th><th>平均報酬</th><th>中位數</th><th>上漲機率</th><th>贏大盤（平均）</th><th>贏大盤機率</th></tr></thead><tbody>
      ${N.map(n => { const s = T.stats[n]; return `<tr><td>${n} 天</td><td>${s?.n ?? 0}</td><td class="${cls(s?.avg)}">${pc1(s?.avg)}</td><td class="${cls(s?.med)}">${pc1(s?.med)}</td><td>${pcw(s?.win)}</td><td class="${cls(s?.ex)}">${pc1(s?.ex)}</td><td>${pcw(s?.exWin)}</td></tr>`; }).join("")}</tbody></table></div>
    <h4>${last} 天報酬分佈</h4><div class="evhist">${(T.hist || []).map((v, i) => `<div title="${bins[i]}：${v} 筆"><i class="${i < 5 ? "dn" : "upb"}" style="height:${(v / hm * 100).toFixed(0)}%"></i><small>${bins[i].replace("%", "")}</small></div>`).join("")}</div>
    <h4>各種事件比一比 <span class="note">持有 ${last} 天</span></h4><div class="ctbl"><table><thead><tr><th>事件</th><th>樣本</th><th>平均報酬</th><th>上漲機率</th><th>贏大盤</th></tr></thead><tbody>
      ${J.types.map(x => { const s = x.stats[last]; return `<tr${x.t === T.t ? ' class="on"' : ""}><td><button class="linkbtn" data-erevt="${x.t}">${esc(x.name)}</button></td><td>${s?.n ?? 0}</td><td class="${cls(s?.avg)}">${pc1(s?.avg)}</td><td>${pcw(s?.win)}</td><td class="${cls(s?.ex)}">${pc1(s?.ex)}</td></tr>`; }).join("")}</tbody></table></div>
    ${T.ind?.length ? `<h4>哪些產業最有效 <span class="note">${esc(T.name)}後 ${last} 天，至少 8 筆的產業</span></h4><div class="ctbl"><table><thead><tr><th>產業</th><th>樣本</th><th>平均</th><th>上漲機率</th></tr></thead><tbody>${[...T.ind.slice(0, 5), ...(T.ind.length > 8 ? T.ind.slice(-3) : [])].map(r => `<tr><td>${esc(r[0])}</td><td>${r[1]}</td><td class="${cls(r[2])}">${pc1(r[2])}</td><td>${pcw(r[3])}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <h4>最近發生的 ${esc(T.name)}</h4><div class="ctbl"><table><thead><tr><th>股票</th><th>期別</th><th>進場日</th>${N.map(n => `<th>${n} 天</th>`).join("")}</tr></thead><tbody>
      ${(T.recent || []).slice(0, 20).map(r => `<tr><td><button class="linkbtn" data-sel="${esc(r[0])}">${esc(r[1] || nameOf(r[0]))} ${esc(r[0])}</button></td><td>${esc(r[2])}</td><td>${esc(r[3].slice(5).replace("-", "/"))}</td>${N.map((n, i) => `<td class="${cls(r[4 + i])}">${r[4 + i] == null ? `<span class="note">進行中</span>` : pc1(r[4 + i])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="note">過去的統計不代表未來；樣本少（幾十筆以下）時結果容易被少數股票左右。</p></section>`;
}

/* ---------- 財報 → 估值地圖 ---------- */
function fxMap(E, D, ok) {
  const V = W.mfVal; if (!V && !W.mfValBusy && !W.off) { W.mfValBusy = true; mfValLoad().finally(() => { W.mfValBusy = false; if (W.lt === "earn") renderList(); }); }
  const rows = D.rows.filter(r => ok(r) && /^\d{4}$/.test(r[0]) && r[6] != null && r[2]), cnt = new Map(); for (const r of rows) cnt.set(r[2], (cnt.get(r[2]) || 0) + 1);
  const inds = [...cnt].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]), selInd = rows.find(r => r[0] === W.sel)?.[2];
  const ind = inds.some(x => x[0] === E.mapInd) ? E.mapInd : inds.some(x => x[0] === selInd) ? selInd : inds[0]?.[0];
  const sel = `<label class="erind-sel"><span class="note">產業</span><select data-fxmap aria-label="選產業">${inds.map(([n, c]) => `<option value="${esc(n)}" ${n === ind ? "selected" : ""}>${esc(n)}（${c}）</option>`).join("")}</select></label>`;
  if (!V) return `<section class="mk"><h3>同業估值地圖</h3><p class="note">${W.off ? "需要部署到網站才有資料。" : "載入本益比…"}</p></section>`;
  if (!mfValOk()) return `<section class="mk"><h3>同業估值地圖</h3><p class="note" role="status">${W.off ? "需要部署到網站才有資料。" : `⚠︎ 本益比暫時拿不到。<button type="button" class="btn sm" data-fxretry>重試</button>`}</p></section>`;
  const P = rows.filter(r => r[2] === ind).map(r => ({ c: r[0], n: r[1], yoy: r[6], rev: r[4] || 0, pe: V[r[0]]?.[0] })).filter(p => p.pe > 0 && p.pe < 300);
  if (P.length < 3) return `<section class="mk"><h3>同業估值地圖</h3><div class="erbar">${sel}</div><p class="note">這個產業有本益比的公司太少（虧損公司沒有本益比）。</p></section>`;
  // 版面和動能矩陣的「圓點矩陣」一樣：四象限（分界是產業中位數）、象限淡色底、無框半透明圓點、名稱與本益比放在圓裡；手機用方形，字不會被縮得太小
  const Wd = isMobile() ? 360 : 612, Hd = 360, top = 30, bot = Hd - 30, L = 8, R = Wd - 8;
  const pes = P.map(p => p.pe), peLo = Math.max(0, Math.min(...pes) * 0.85), peMed = qMed(pes), peMax = Math.max(peLo + 5, Math.min(Math.max(80, peMed * 2.5), Math.max(...pes) * 1.08)), ys = P.map(p => Math.max(-60, Math.min(150, p.yoy)));
  const yLo = Math.min(-10, ...ys) - 5, yHi = Math.max(20, ...ys) + 5, X = v => L + 4 + ((Math.min(v, peMax) - peLo) / (peMax - peLo || 1)) * (R - L - 8), Y = v => top + (1 - (Math.max(yLo, Math.min(yHi, v)) - yLo) / (yHi - yLo)) * (bot - top);
  const mPe = qMed(pes), mY = qMed(P.map(p => p.yoy)), rMax = Math.max(...P.map(p => p.rev), 1e-9), cur = W.sel, pk = P.find(p => p.c === E.mapPick) || null;
  const cx = X(mPe), cy = Y(mY), qOf = p => (p.pe <= mPe ? (p.yoy >= mY ? "cg" : "cd") : p.yoy >= mY ? "eg" : "ed");
  // 月營收是負數（調整、沖銷）時當 0，避免 Math.pow 算出 NaN 半徑（#333 驗證時發現）
  // 圓點：半徑看月營收（4～30；龍頭營收常是同業的幾十倍，次方取小一點，小公司的圓也放得下名稱）；互相推開不重疊，但留在自己的象限
  const N = [...P].sort((a, b) => b.rev - a.rev).map(p => { const r = 4 + 26 * Math.pow(Math.min(1, Math.max(0, p.rev) / rMax), 0.42); return { p, q: qOf(p), r, x: X(p.pe), y: Y(p.yoy) }; });
  const clamp = n => { const lf = n.q[0] === "c", up = n.q[1] === "g";
    n.x = lf ? Math.max(L + n.r, Math.min(cx - 1, n.x)) : Math.min(R - n.r, Math.max(cx + 1, n.x)); n.y = up ? Math.max(top + n.r, Math.min(cy - 1, n.y)) : Math.min(bot - n.r, Math.max(cy + 1, n.y)); };
  N.forEach(clamp);
  for (let it = 0; it < 60; it++) { let moved = false;
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) { const a = N[i], b = N[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 0.01, o = a.r + b.r + 1 - d;
      if (o > 0) { const ux = dx / d, uy = dy / d, k = o / 2; a.x -= ux * k; a.y -= uy * k; b.x += ux * k; b.y += uy * k; clamp(a); clamp(b); moved = true; } }
    if (!moved) break; }
  N.forEach(n => { n.lab = calcBubbleLabel(n.p.n, 0, n.r, `${n.p.pe.toFixed(1)}倍`); });
  const Z = fxZoom(Wd, Hd), lab = (q, x, y, a) => `<text x="${x}" y="${y}" text-anchor="${a}" class="bq" style="fill:color-mix(in srgb, ${FXQ[q][1]} 62%, var(--ink))">${a === "end" ? `${FXQ[q][0]} ${FXQ[q][2]}` : `${FXQ[q][2]} ${FXQ[q][0]}`}</text>`;
  const svg = `<svg class="fxmap bubble" id="fxmap" viewBox="${Z.vb}" data-w="${Wd}" data-h="${Hd}" role="img" aria-label="${esc(ind)} 本益比與營收年增">
    <rect x="${L}" y="${top}" width="${cx - L}" height="${cy - top}" fill="${FXQ.cg[1]}" opacity=".06"/><rect x="${cx}" y="${cy}" width="${R - cx}" height="${bot - cy}" fill="${FXQ.ed[1]}" opacity=".06"/>
    <line x1="${cx}" y1="${top}" x2="${cx}" y2="${bot}" class="bax"/><line x1="${L}" y1="${cy}" x2="${R}" y2="${cy}" class="bax"/>
    ${lab("cg", L, 18, "start")}${lab("eg", R, 18, "end")}${lab("cd", L, Hd - 10, "start")}${lab("ed", R, Hd - 10, "end")}
    <text x="${R - 2}" y="${cy - 4}" text-anchor="end" class="bax-t">本益比 →</text><text x="${cx + 4}" y="${top + 10}" class="bax-t">營收年增 ↑</text>
    <text x="${cx > R - 70 ? cx - 3 : cx + 3}" y="${bot - 3}" text-anchor="${cx > R - 70 ? "end" : "start"}" class="fxmd">中位 ${mPe.toFixed(1)} 倍</text><text x="${L + 3}" y="${cy + 10}" class="fxmd">中位 ${erPct(mY)}</text>
    <g class="bnodes">${N.map(n => `<g class="bnode${n.p.c === cur ? " cur" : ""}${n.p === pk ? " on" : ""}" data-fxpt="${esc(n.p.c)}" transform="translate(${n.x.toFixed(2)},${n.y.toFixed(2)})"><title>${esc(n.p.n)} ${n.p.c}：本益比 ${n.p.pe.toFixed(1)}、營收年增 ${erPct(n.p.yoy)}、月營收 ${n.p.rev.toFixed(1)} 億</title><circle r="${n.r.toFixed(1)}" fill="${FXQ[n.q][1]}"/></g>`).join("")}</g>
    <g class="blabs">${N.map(n => (n.lab ? `<g class="blab" style="--qc:${FXQ[n.q][1]};--bfs:${n.lab.fs.toFixed(1)}px" transform="translate(${n.x.toFixed(2)},${n.y.toFixed(2)})">${bubbleLabIn(n)}</g>` : "")).join("")}</g></svg>`;
  const at = new Map(N.map(n => [n.p.c, n]));
  // 點圓圈：旁邊跳出資訊框（和產業中位數比、同業排第幾、象限），再點「看個股」才切換；點空白或 × 關掉
  const box = !pk ? "" : (() => { const nd = at.get(pk.c), [lx, ty] = fxPct(nd.x, nd.y, Z), n = P.length, peR = [...P].sort((a, b) => a.pe - b.pe).indexOf(pk) + 1, yR = [...P].sort((a, b) => b.yoy - a.yoy).indexOf(pk) + 1, dPe = (pk.pe / mPe - 1) * 100;
    const q = `${pk.pe <= mPe ? "便宜" : "貴"}＋${pk.yoy >= mY ? "成長" : "衰退"}`, g = pk.yoy > 0 ? pk.yoy / pk.pe : null;
    // 放左邊還是右邊：放得下（約占圖寬 42%）的那一邊裡，蓋到比較少圓圈的
    const cnt = (a, b) => N.filter(m => m.p !== pk && (v => v > a && v < b)(fxPct(m.x, m.y, Z)[0])).length, rightOk = lx + 44 < 100, leftOk = lx - 44 > 0;
    const right = rightOk && (!leftOk || cnt(lx, lx + 44) <= cnt(lx - 44, lx));
    return `<div class="fxtip" data-x="${nd.x.toFixed(1)}" data-y="${nd.y.toFixed(1)}" style="left:${lx.toFixed(1)}%;top:${ty.toFixed(1)}%;--tx:${right ? "14px" : "calc(-100% - 14px)"};--ty:${ty < 30 ? "-10%" : ty > 70 ? "-90%" : "-50%"}" role="dialog" aria-label="${esc(pk.n)} 估值">
      <div class="fxtip-h"><b>${esc(pk.n)}</b> <span class="note">${pk.c}</span><button type="button" class="fxtip-x" data-fxpt="" aria-label="關閉">×</button></div>
      <div class="fxtip-q">${q}<span class="note">（相對產業中位數）</span></div>
      <dl><dt>本益比</dt><dd>${pk.pe.toFixed(1)} 倍<small class="note">比中位數${dPe >= 0 ? "貴" : "便宜"} ${Math.abs(dPe).toFixed(0)}%</small><small class="note">同業第 ${peR} 低（共 ${n} 家）</small></dd>
        <dt>營收年增</dt><dd class="${pk.yoy >= 0 ? "up" : "down"}">${erPct(pk.yoy)}<small class="note">中位數 ${erPct(mY)}</small><small class="note">成長第 ${yR} 名</small></dd>
        <dt>月營收</dt><dd>${pk.rev.toFixed(1)} 億</dd>${g != null ? `<dt>成長÷本益比</dt><dd>${g.toFixed(2)}</dd>` : ""}</dl>
      <button type="button" class="btn sm primary" data-sel="${esc(pk.c)}">看個股 ›</button></div>`; })();
  const G = P.filter(p => p.yoy > 0).map(p => ({ ...p, g: p.yoy / p.pe })).sort((a, b) => b.g - a.g).slice(0, 12);
  return `<section class="mk"><h3>同業估值地圖<span class="note">${esc(ind)}・${P.length} 家有本益比</span>${exNote("估值地圖", "橫軸是本益比（股價 ÷ 近四季 EPS，越左越便宜），縱軸是最新月營收年增（越上面成長越快），圓圈越大營收越大；虛線是產業中位數。左上角是「相對便宜又在成長」的公司，但便宜也可能有原因（例如獲利只是一次性的），要搭配營收與 EPS 趨勢看。")}</h3>
    <div class="erbar">${sel}</div><div class="fxmapbox"><div class="fxwrap${Z.k > 1.01 ? " is-zoomed" : ""}">${svg}<div class="mf-zoom-ctl" role="toolbar" aria-label="縮放"><button type="button" class="mf-zbtn" data-fxz="out" aria-label="縮小">−</button><button type="button" class="mf-zbtn mf-zval" data-fxz="reset" aria-label="還原 100%">${Math.round(Z.k * 100)}%</button><button type="button" class="mf-zbtn" data-fxz="in" aria-label="放大">＋</button></div></div>${box}</div>
    <p class="note">分界線是產業中位數（本益比 ${mPe.toFixed(1)} 倍、營收年增 ${erPct(mY)}）；圓越大月營收越大，圓裡是名稱和本益比。點圓圈看估值細節；${isMobile() ? "兩指開合縮放、放大後拖曳移動" : "按住 Ctrl／⌘＋滾輪縮放、放大後拖曳移動"}，雙擊還原。</p>
    ${G.length ? `<h4>成長 ÷ 本益比 <span class="note">年增率除以本益比，越高代表每一倍本益比換到的成長越多（類似 PEG 的倒數）</span></h4><ol class="tlist fxrank">${G.map(p => `<li><button class="linkbtn" data-sel="${esc(p.c)}">${esc(p.n)} ${p.c}</button> <span class="note">本益比 ${p.pe.toFixed(1)}・年增 ${erPct(p.yoy)}</span> <b>${p.g.toFixed(2)}</b></li>`).join("")}</ol>` : ""}</section>`;
}
Object.assign(EX_TW_VIEWS, { evt: fxEvt, map: fxMap });
$("#lx").addEventListener("click", e => { if (W.lt === "earn" && e.target.closest("[data-fxretry]")) { W.mfVal = null; renderList(); } });
$("#lx").addEventListener("click", e => { if (W.lt !== "earn") return; const b = e.target.closest("[data-erevt]"); if (b) { store.set("watch:erevt", b.dataset.erevt); renderList(); } });
$("#lx").addEventListener("change", e => { if (W.lt === "earn" && e.target.matches("[data-fxmap]")) { ER().mapInd = e.target.value; ER().mapPick = null; W.fxZ = null; renderList(); } });
$("#lx").addEventListener("click", e => { if (W.lt !== "earn") return; const g = e.target.closest("[data-fxpt]"); // 估值地圖：點圓圈開資訊框、再點一次或點空白關掉
  if (FXD.moved) return; // 剛剛是拖曳或縮放，不算點擊
  if (g) { const c = g.dataset.fxpt; ER().mapPick = c && ER().mapPick !== c ? c : null; renderList(); } else if (ER().mapPick && e.target.closest(".fxmap") ) { ER().mapPick = null; renderList(); } });
// 估值地圖的四象限：[名稱, 顏色, 箭頭]（顏色沿用圓點矩陣：便宜又成長＝強勢的紅、貴又衰退＝綠）
const FXQ = { cg: ["便宜＋成長", FLOW_Q.up[2], "↖"], eg: ["貴＋成長", FLOW_Q.rot[2], "↗"], cd: ["便宜＋衰退", FLOW_Q.watch[2], "↙"], ed: ["貴＋衰退", FLOW_Q.down[2], "↘"] };
// 縮放（和動能矩陣一樣：＋／−／100% 按鈕、兩指開合、Ctrl／⌘＋滾輪、放大後拖曳移動、雙擊還原）；只改 viewBox，不重畫
function fxZoom(w, h) { const Z = (W.fxZ ||= { k: 1, vx: 0, vy: 0 }); if (Z.w !== w) { Z.k = 1; Z.vx = Z.vy = 0; } Z.w = w; Z.h = h; Z.vw = w / Z.k; Z.vh = h / Z.k;
  Z.vx = Math.max(0, Math.min(w - Z.vw, Z.vx)); Z.vy = Math.max(0, Math.min(h - Z.vh, Z.vy)); Z.vb = `${Z.vx.toFixed(2)} ${Z.vy.toFixed(2)} ${Z.vw.toFixed(2)} ${Z.vh.toFixed(2)}`; return Z; }
const fxPct = (x, y, Z) => [(x - Z.vx) / Z.vw * 100, (y - Z.vy) / Z.vh * 100];
function fxApply(k, nx = 0.5, ny = 0.5) {
  const Z = W.fxZ, svg = document.getElementById("fxmap"); if (!Z || !svg) return;
  const ax = Z.vx + nx * Z.vw, ay = Z.vy + ny * Z.vh; Z.k = Math.max(1, Math.min(6, k)); Z.vx = ax - nx * (Z.w / Z.k); Z.vy = ay - ny * (Z.h / Z.k); fxZoom(Z.w, Z.h);
  svg.setAttribute("viewBox", Z.vb); const wrap = svg.closest(".fxwrap"); wrap.classList.toggle("is-zoomed", Z.k > 1.01); wrap.querySelector(".mf-zval").textContent = Math.round(Z.k * 100) + "%";
  const tip = document.querySelector(".fxtip[data-x]"); if (tip) { const [lx, ty] = fxPct(+tip.dataset.x, +tip.dataset.y, Z); tip.style.left = lx.toFixed(1) + "%"; tip.style.top = ty.toFixed(1) + "%"; tip.hidden = lx < 0 || lx > 100 || ty < 0 || ty > 100; }
}
const FXD = { moved: false, pts: new Map() };
$("#lx").addEventListener("click", e => { const b = e.target.closest("[data-fxz]"); if (!b || W.lt !== "earn") return; const k = W.fxZ?.k || 1; fxApply(b.dataset.fxz === "in" ? k * 1.4 : b.dataset.fxz === "out" ? k / 1.4 : 1); });
$("#lx").addEventListener("dblclick", e => { if (e.target.closest(".fxwrap") && !e.target.closest(".mf-zoom-ctl")) fxApply(1); });
$("#lx").addEventListener("wheel", e => { const w = e.target.closest(".fxwrap"); if (!w || !(e.ctrlKey || e.metaKey) || !W.fxZ) return; e.preventDefault();
  const r = w.getBoundingClientRect(); fxApply(W.fxZ.k * Math.exp(-e.deltaY * (Math.abs(e.deltaY) < 40 ? 0.012 : 0.0028)), (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }, { passive: false });
$("#lx").addEventListener("pointerdown", e => { const w = e.target.closest(".fxwrap"); if (!w || e.target.closest(".mf-zoom-ctl") || !W.fxZ) return;
  FXD.pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); FXD.moved = false; const Z = W.fxZ, r = w.getBoundingClientRect();
  if (FXD.pts.size === 2) { const [a, b] = [...FXD.pts.values()]; FXD.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, k: Z.k, nx: ((a.x + b.x) / 2 - r.left) / r.width, ny: ((a.y + b.y) / 2 - r.top) / r.height }; }
  else FXD.drag = { x: e.clientX, y: e.clientY, vx: Z.vx, vy: Z.vy, r }; });
addEventListener("pointermove", e => { if (!FXD.pts.has(e.pointerId) || !W.fxZ) return; FXD.pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); const Z = W.fxZ;
  if (FXD.pinch && FXD.pts.size >= 2) { const [a, b] = [...FXD.pts.values()]; FXD.moved = true; fxApply(FXD.pinch.k * (Math.hypot(a.x - b.x, a.y - b.y) / FXD.pinch.d), FXD.pinch.nx, FXD.pinch.ny); return; }
  const D = FXD.drag; if (!D || Z.k <= 1.01) return; const dx = e.clientX - D.x, dy = e.clientY - D.y; if (Math.hypot(dx, dy) < 4 && !FXD.moved) return;
  FXD.moved = true; Z.vx = D.vx - dx / D.r.width * Z.vw; Z.vy = D.vy - dy / D.r.height * Z.vh; fxApply(Z.k, 0, 0); });
const fxUp = e => { if (!FXD.pts.delete(e.pointerId)) return; if (FXD.pts.size < 2) FXD.pinch = null; if (!FXD.pts.size) { FXD.drag = null; if (FXD.moved) setTimeout(() => { FXD.moved = false; }, 0); } };
addEventListener("pointerup", fxUp); addEventListener("pointercancel", fxUp);

/* ---------- 庫存 → 總經敏感度 ---------- */
// [代號, 名稱, 算法, 台股的落後天數, 情境說明, 情境的幅度, 為什麼重要]
const MACRO_F = [["TWD=X", "美元兌台幣", "pct", 0, "台幣貶值 1%", 0.01, "出口、外銷比重高的公司台幣貶值有匯兌收益；外資匯出時台幣常一起走貶"],
  ["^TNX", "美債 10 年期殖利率", "diff", 1, "殖利率上升 0.1 個百分點", 0.1, "殖利率上升，高本益比的成長股估值壓力大；金融股利差可能變好"],
  ["^SOX", "費城半導體", "pct", 1, "費半漲 1%", 0.01, "台股權值大多是半導體與電子供應鏈，晚上費半的表現常反映在隔天開盤"],
  ["^IXIC", "那斯達克", "pct", 1, "那指漲 1%", 0.01, "美國科技股的整體氣氛，AI、雲端、消費電子供應鏈特別相關"]];
async function msLoad(m, codes) {
  const key = m + ":" + codes.join(","); if (W.msens?.key === key && (W.msens.busy || Date.now() - W.msens.at < 30 * 60e3)) return; if (W.off) return;
  W.msens = { key, busy: true, at: Date.now() };
  const all = await Promise.all([...codes, ...MACRO_F.map(f => f[0])].map(c => dailyFresh(c).catch(() => null))), F = all.slice(codes.length);
  const rows = codes.map((c, i) => ({ c, b: MACRO_F.map(([, , kind, lag], k) => macroBeta(all[i], F[k], { kind, lag: isUS(c) ? 0 : lag })) }));
  W.msens = { key, at: Date.now(), rows, ok: F.map(Boolean) };
  if (W.lt === "hold" && W.holdView === "macro") renderList();
}
function renderHoldMacro() {
  const m = W.holdMkt, us = m === "us", R = holdRows(m), money = v => (us ? "US$" : "") + Math.round(v).toLocaleString(); $("#wl").innerHTML = "";
  if (!R.length) { $("#lx").innerHTML = `<p class="note" style="padding:12px">還沒有${us ? "美股" : "台股"}持股。</p>`; return; }
  const codes = R.map(r => r.c).sort(); msLoad(m, codes);
  const S = W.msens?.key === m + ":" + codes.join(",") ? W.msens : null;
  if (!S || S.busy) { $("#lx").innerHTML = `<p class="note" style="padding:12px">${W.off ? "需要部署到網站才有資料。" : `載入 ${codes.length} 檔持股與匯率、美債、費半、那指的日 K…`}</p>`; return; }
  const tot = R.reduce((s, r) => s + (r.mv ?? r.cost), 0), w = c => { const r = R.find(x => x.c === c); return tot ? (r.mv ?? r.cost) / tot : 0; };
  const eff = (b, k) => (b ? b.beta * MACRO_F[k][5] : null), port = MACRO_F.map((f, k) => { let s = 0, cov = 0; for (const r of S.rows) { const e = eff(r.b[k], k); if (e != null) { s += w(r.c) * e; cov += w(r.c); } } return cov > 0.5 ? { e: s, cov } : null; });
  const top = port.map((p, k) => [k, p ? Math.abs(p.e) : 0]).sort((a, b) => b[1] - a[1])[0]; // 每個因子都是「一個常見幅度的變動」，影響大小可以直接比
  const cell = (b, k) => { const e = eff(b, k); if (e == null) return `<td class="note">—</td>`; const a = Math.min(1, Math.abs(b.corr) / 0.6); return `<td class="${cls(e)}" style="--ms:${a.toFixed(2)}" title="相關係數 ${b.corr.toFixed(2)}、${b.n} 個交易日"><b>${qP(e, 2)}</b><small class="note">r ${b.corr.toFixed(2)}</small></td>`; };
  const scen = [[2, -3, "費半重挫 3%"], [0, -2, "台幣升值 2%（美元兌台幣 −2%）"], [1, 2.5, "美債殖利率大漲 0.25 個百分點"], [3, -2, "那指跌 2%"]].map(([k, mult, t]) => { const p = port[k]; return p ? [t, p.e * mult] : null; }).filter(Boolean);
  $("#lx").innerHTML = `<div class="hrisk msens">
    <p class="note">用最近約 6 個月的日報酬計算：每一格是「因子動一下，這檔持股平均會跟著動多少」（Beta × 情境幅度），r 是相關係數，越接近 ±1 越可靠（格子顏色越深）。台股對美股因子用前一晚的變動。是過去的統計，不代表未來。</p>
    ${qCards(port.map((p, k) => [MACRO_F[k][4], p ? qP(p.e, 2) : "—", p ? `組合約 ${money(tot * p.e)}` : "資料不夠", p ? cls(p.e) : ""]))}
    ${top && port[top[0]] ? `<p class="msum">你的${us ? "美股" : "台股"}持股最受「<b>${MACRO_F[top[0]][1]}</b>」影響：${MACRO_F[top[0]][4]}，組合平均約 ${qP(port[top[0]].e, 2)}。${esc(MACRO_F[top[0]][6])}。</p>` : ""}
    <div class="qx-tbl"><table class="mstbl"><thead><tr><th>持股</th><th>佔比</th>${MACRO_F.map(f => `<th>${f[4]}</th>`).join("")}</tr></thead><tbody>
      ${S.rows.map(r => `<tr><td><button class="linkbtn" data-sel="${r.c}">${esc(nameOf(r.c))}<small class="note"> ${r.c}</small></button></td><td>${(w(r.c) * 100).toFixed(1)}%</td>${r.b.map(cell).join("")}</tr>`).join("")}
      <tr class="tot"><td><b>整個組合</b></td><td>100%</td>${port.map(p => (p ? `<td class="${cls(p.e)}"><b>${qP(p.e, 2)}</b></td>` : `<td class="note">—</td>`)).join("")}</tr></tbody></table></div>
    ${scen.length ? `<h4 class="qx-h">情境試算</h4><ul class="qx-list tight">${scen.map(([t, e]) => `<li><b class="${cls(e)}">${qP(e, 1)}</b><span>${t}：組合約 ${money(tot * e)}</span></li>`).join("")}</ul>` : ""}
    <h4 class="qx-h">每個因子為什麼重要</h4><ul class="qx-list">${MACRO_F.map(f => `<li><b>${f[1]}</b><span>${f[6]}</span></li>`).join("")}</ul>
    <p class="note">${S.ok.every(Boolean) ? "" : "有些因子的資料暫時拿不到，那一欄會是空的。"}這是線性的估計：真的大跌時相關性通常會變高，實際影響可能更大。不是投資建議。</p></div>`;
}

/* ---------- 個股「財務」的同業 PK：同產業月營收最大的 4 家（自己不在前 4 就換掉第 4 名），比估值與三率 ---------- */
// 資料：財報分頁的上市櫃月營收＋季報總表（ER().data.rows）、本益比／股價淨值比／殖利率（W.mfVal，/api/screen?bw=1）
function fxPeer(c) {
  const D = ER().data, me = D.rows.find(r => r[0] === c); if (!me?.[2]) return "";
  const V = W.mfVal || {}, L = D.rows.filter(r => r[2] === me[2] && r[4] != null).sort((a, b) => b[4] - a[4]); if (L.length < 2) return "";
  const R = L.slice(0, 4); if (!R.includes(me)) R[R.length === 4 ? 3 : R.length] = me;
  const pct = v => (v == null ? "—" : v + "%");
  // [名稱, 取值, 顯示, 越大越好？]（本益比、股價淨值比越低越便宜）
  const F = [["本益比", r => (V[r[0]]?.[0] > 0 ? V[r[0]][0] : null), v => (v == null ? "—" : v), false], ["股價淨值比", r => V[r[0]]?.[1] ?? null, v => (v == null ? "—" : v), false], ["殖利率", r => V[r[0]]?.[2] ?? null, pct, true],
    ["毛利率", r => r[11], pct, true], ["營益率", r => r[12], pct, true], ["淨利率", r => r[13], pct, true], ["本季 EPS", r => r[8], v => erNum(v), true], ["月營收年增", r => r[6], erPct, true]];
  const best = f => { const v = R.map(f[1]).filter(x => x != null); return v.length > 1 ? (f[3] ? Math.max(...v) : Math.min(...v)) : null; };
  return `<section class="pkbox"><h3 class="fh">同業 PK<span class="note">${esc(me[2])}・月營收前 ${R.length} 大</span></h3><div class="cotbl-wrap"><table class="tbl excmp pktbl"><thead><tr><th></th>${R.map(r => `<th${r === me ? ' class="pkme"' : ""}><button class="linkbtn" data-sel="${esc(r[0])}">${esc(r[1])}</button></th>`).join("")}</tr></thead><tbody>
    ${F.map(f => { const b = best(f); return `<tr><td>${f[0]}</td>${R.map(r => { const v = f[1](r); return `<td class="${v != null && v === b ? "exbest" : ""}${r === me ? " pkme" : ""}">${f[2](v)}</td>`; }).join("")}</tr>`; }).join("")}</tbody></table></div>
    <p class="note">${mfValOk() ? "" : "⚠︎ 本益比、股價淨值比、殖利率暫時拿不到。"}粗體是這一列最好的（本益比、股價淨值比越低越好）。三率、EPS 是最新一季，估值是最近交易日；不同產業標準差很多，同業比才有意義。</p></section>`;
}
