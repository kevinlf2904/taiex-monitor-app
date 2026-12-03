// ETF 收益分配組成（FIN-07）：從公開資訊觀測站「ETF、ETN及REITs公告彙總查詢」（t108sb30）找出各 ETF「每受益權單位實際配發金額」公告，
// 讀公告裡的「預估收益分配組成占比」（股利所得、利息所得、收益平準金、已實現資本利得、其他），整理成 learner/data/etf-divmix.json。
// 帳本「現金股息」的「依投信公告比例帶入」用它（learner/divmix.js）：把整筆配息拆成 54C、5A、免稅部分，報稅彙整與二代健保估算才不會高估。
// 比例是投信依收益分配評價日資料預先估算的，實際以收益分配通知書為準（網頁會寫明）。
// GitHub Actions 每個交易日晚上跑一次（.github/workflows/etf-divmix.yml）。只用公開網頁、不需要密鑰：
//   1. 一次 POST 查全部「分配收益公告」清單（約 5MB，一個請求）；
//   2. 只抓最近 KEEP_DAYS 天、還沒讀過的「實際配發金額」公告明細，每個間隔 GAP 毫秒、每次最多 MAX 則（第一次會分幾天補齊），連續失敗就停。
//   --dump  只印出清單與前幾則明細的解析結果，不寫檔（除錯用）

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const OUT = fileURLToPath(new URL("../learner/data/etf-divmix.json", import.meta.url));
const BASE = "https://mopsov.twse.com.tw/mops/web/";
const UA = "Mozilla/5.0 (compatible; kline-school-learner; +https://github.com/kevinlf2904/taiex-monitor-app)";
export const KEEP_DAYS = 400, MAX = 120, GAP = 3000, MAX_FAIL = 3;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 民國日期 → YYYY-MM-DD：「115/10/20」「115年10月22日」「1151022」都可以；看不懂回 null
export function rocIso(s) {
  const m = String(s ?? "").replace(/\s+/g, "").match(/^(\d{2,3})(?:[/年-])?(\d{1,2})(?:[/月-])?(\d{1,2})日?$/);
  if (!m) return null; const y = +m[1] + 1911, mo = +m[2], d = +m[3];
  const t = new Date(Date.UTC(y, mo - 1, d)); // 用 UTC 來回檢查，2 月 31 日、平年 2 月 29 日這種不存在的日子回 null
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// 清單 HTML → 每一則公告：公告日、代號、名稱、主旨，和查明細要帶的 COMP／DATE1／SEQ_NO
export function parseList(html) {
  const out = [];
  for (const m of String(html || "").matchAll(/<tr class='(?:even|odd)'>([\s\S]*?)<\/tr>/g)) {
    const cells = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => c[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
    const b = m[1].match(/COMP\.value='(\w+)'[\s\S]*?DATE1\.value='(\d{8})'[\s\S]*?SEQ_NO\.value='(\d+)'/);
    const ann = rocIso(cells[0]), code = cells[2];
    if (!b || !ann || !/^\d{4,6}[A-Z]?$/.test(code || "")) continue;
    out.push({ ann, code, name: cells[3] || "", subj: cells[5] || "", comp: b[1], date1: b[2], seq: b[3] });
  }
  return out;
}
// 要讀的公告：「實際配發金額」那一則（評價結果那則只有預估金額，沒有組成占比）
export const isActual = r => /實際配發/.test(r.subj);
export const keyOf = r => `${r.comp}-${r.date1}-${r.seq}`;

// 明細 HTML → { code, per（每單位新台幣元，外幣計價回 null）, ex（除息交易日）, pay（發放日）, r（占比 %，沒有這段回 null） }
// 公告內文會在詞中間換行（「每受 益權單位」），所以先拿掉所有空白再比對
export function parseDetail(html) {
  const t = String(html || "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, "");
  const code = (t.match(/交易證券代號：([0-9A-Z]{4,6})/) || [])[1] || null;
  const per = (m => (m ? +m[1] : null))(t.match(/實際配發金額[^0-9元]{0,12}?新[臺台]幣([\d.]+)元/));
  const date = re => { const m = t.match(re); return m ? rocIso(`${m[1]}/${m[2]}/${m[3]}`) : null; };
  const ex = date(/除息交易日(\d{2,3})年(\d{1,2})月(\d{1,2})日/), pay = date(/收益分配發放日(\d{2,3})年(\d{1,2})月(\d{1,2})日/);
  const pct = label => { const m = t.match(new RegExp(`${label}占比(-?[\\d.]+)%`)); return m ? +m[1] : null; };
  const raw = { d54: pct("股利所得"), i5a: pct("利息所得"), eq: pct("收益平準金"), cap: pct("已實現資本利得"), oth: pct("其他所得") };
  const vals = Object.values(raw), ok = vals.some(v => v != null) && vals.every(v => v == null || (v >= 0 && v <= 100));
  const sum = vals.reduce((a, v) => a + (v || 0), 0);
  const r = ok && sum > 0 && sum <= 100.5 ? Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v || 0])) : null;
  return { code, per: Number.isFinite(per) && per > 0 ? per : null, ex, pay, r };
}

// 合併新讀到的明細、刪掉超過 KEEP_DAYS 天的公告；每檔依公告日新到舊排序
export function merge(prev, add, today) {
  const cut = new Date(Date.parse(today) - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  const items = {}, seen = {};
  for (const [k, d] of Object.entries(prev?.seen || {})) if (d >= cut) seen[k] = d;
  for (const [c, L] of Object.entries(prev?.items || {})) for (const e of L) if (e.ann >= cut) (items[c] ||= []).push(e);
  for (const { key, ann, item } of add) { seen[key] = ann; if (item && ann >= cut) { const L = (items[item.code] ||= []); const i = L.findIndex(e => e.ann === item.ann && e.ex === item.ex); if (i >= 0) L[i] = item; else L.push(item); } }
  const sorted = {}; for (const c of Object.keys(items).sort()) sorted[c] = items[c].sort((a, b) => b.ann.localeCompare(a.ann) || String(b.ex).localeCompare(String(a.ex)));
  return { items: sorted, seen: Object.fromEntries(Object.entries(seen).sort()) };
}

async function post(path, body) {
  const r = await fetch(BASE + path, { method: "POST", headers: { "User-Agent": UA, Referer: BASE + "t108sb30", "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body), signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${path}`);
  return r.text();
}

// 讀既有資料檔：只有「檔案還不存在」（第一次跑）當成空資料；JSON 壞掉或讀檔出錯就丟錯停下，不能拿空資料覆寫掉舊的 400 天紀錄
export async function readPrev(file = OUT) {
  let txt; try { txt = await readFile(file, "utf8"); } catch (e) { if (e?.code === "ENOENT") return null; throw e; }
  try { return JSON.parse(txt); } catch (e) { throw new Error(`${file} 不是正確的 JSON，停止寫檔以免覆寫舊資料：${e.message}`); }
}

export async function main({ dump = process.argv.includes("--dump") } = {}) {
  const today = new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 10);
  const prev = await readPrev();
  const list = parseList(await post("ajax_t108sb30", { encodeURIComponent: "1", step: "1", firstin: "1", off: "1", announcementType: "1", queryRange: "", commodityType: "" }));
  if (list.length < 100) throw new Error(`公告清單只有 ${list.length} 則，網頁格式可能改了`);
  const cut = new Date(Date.parse(today) - KEEP_DAYS * 864e5).toISOString().slice(0, 10), seen = prev?.seen || {};
  const todo = list.filter(r => isActual(r) && r.ann >= cut && !seen[keyOf(r)]).sort((a, b) => b.ann.localeCompare(a.ann));
  console.log(`清單 ${list.length} 則，最近 ${KEEP_DAYS} 天的實際配發公告還沒讀的 ${todo.length} 則，這次讀 ${Math.min(todo.length, dump ? 3 : MAX)} 則`);
  const add = []; let fail = 0;
  for (const r of todo.slice(0, dump ? 3 : MAX)) {
    await sleep(GAP);
    try {
      const d = parseDetail(await post("ajax_t108sb19", { step: "2", firstin: "1", colorchg: "1", TYPEK: "pub", SKIND: "F", COMP: r.comp, DATE1: r.date1, SEQ_NO: r.seq })); fail = 0;
      const item = d.r && (d.code || r.code) === r.code ? { code: r.code, ann: r.ann, ex: d.ex, pay: d.pay, per: d.per, r: d.r } : null;
      if (dump) console.log(r.code, r.ann, JSON.stringify(d));
      add.push({ key: keyOf(r), ann: r.ann, item }); // 沒有組成占比的（舊格式、REITs）也記成讀過，不重抓
    } catch (e) { console.log(`${r.code} ${r.ann} 明細讀取失敗：${e.message}`); if (++fail >= MAX_FAIL) { console.log("連續失敗，先停，下次再接著讀"); break; } }
  }
  if (dump) return;
  const M = merge(prev, add, today), n = Object.values(M.items).reduce((a, L) => a + L.length, 0);
  if (todo.length && !add.length) throw new Error("明細一則都讀不到");
  if (!add.length && prev) { console.log("沒有新公告，不改檔"); return; }
  await writeFile(OUT, JSON.stringify({ v: 1, updated: today, src: "公開資訊觀測站 ETF 分配收益公告（每受益權單位實際配發金額）之預估收益分配組成占比", note: "投信依收益分配評價日資料預先估算，以稅後淨額計算；實際以收益分配通知書為準", keepDays: KEEP_DAYS, items: M.items, seen: M.seen }) + "\n");
  console.log(`已寫入 ${Object.keys(M.items).length} 檔、${n} 則（這次新讀 ${add.length} 則，其中有組成占比 ${add.filter(a => a.item).length} 則）`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e); process.exit(1); });
