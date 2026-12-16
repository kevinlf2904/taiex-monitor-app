// 預測市場 P2 單元測試：
// 1. 排程腳本 scripts/poly-history.mjs：快照合併、180 天與檔案大小上限、失敗不覆寫（fail-closed）、已結算判定、並發 push 語意合併
// 2. 前端 learner/macrox.js：走勢圖資料轉換與 SVG、已結算回顧、追蹤清單 localStorage（不清除既有鍵）與提醒門檻、XSS 防護
// 3. workflow .github/workflows/poly-history.yml：最小權限 read/write 拆分
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import {
  MAX_DAYS,
  emptyHistory,
  evaluateResolved,
  main as runHistoryMain,
  mergeHistoryData,
  normClosedEvent,
  pushMergedHistory,
  sanitizePts,
  trimHistoryToSize,
  updateHistory,
} from "../scripts/poly-history.mjs";

function loadMacrox() {
  const src = readFileSync(new URL("../learner/macrox.js", import.meta.url), "utf8");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = u => (/^https?:\/\//i.test(String(u || "")) ? String(u) : "https://polymarket.com");
  const ctx = {
    esc,
    safeUrl,
    cls: () => "",
    store: { get: (_, d) => d },
    usd: v => `$${v}`,
    pmPct: v => (v == null ? "—" : `${(v * 100).toFixed(v < 0.01 && v > 0 ? 1 : 0)}%`),
    document: { createElement: () => ({ textContent: "" }), head: { appendChild() {} } },
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx;
}
const MX = loadMacrox();

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: k => { map.delete(k); },
    clear: () => { throw new Error("不得呼叫 localStorage.clear()"); },
    _dump: () => Object.fromEntries(map),
  };
}

// ==================== 1. 快照合併、保留上限、檔案大小控制 ====================
test("updateHistory：多日累積、同日覆寫、超過 180 天修剪", () => {
  const prev = {
    version: 1,
    updated: "2026-12-16T00:00:00.000Z",
    keepDays: 180,
    events: {
      "ev-1": {
        title: "Fed cut rates?",
        cat: "聯準會與利率",
        url: "https://polymarket.com/event/fed",
        end: "2027-01-31",
        opt: "25 bps cut",
        pts: [
          ["2026-06-01", 0.3], // 超過 180 天（對 2026-12-17 而言 cutoff=2026-06-21）
          ["2026-12-16", 0.55],
          ["2026-12-17", 0.58], // 同日舊值會被新快照覆寫
        ],
      },
    },
    resolved: [],
  };
  const active = [
    {
      id: "ev-1",
      title: "Fed cut rates?",
      cat: "聯準會與利率",
      url: "https://polymarket.com/event/fed",
      end: "2027-01-31",
      markets: [{ label: "25 bps cut", yes: 0.65 }, { label: "Hold", yes: 0.35 }],
    },
    {
      id: "ev-2",
      title: "Bitcoin above $120k?",
      cat: "原物料與加密貨幣",
      url: "https://polymarket.com/event/btc",
      end: "2027-01-01",
      markets: [{ label: "Yes", yes: 0.42 }],
    },
  ];
  const next = updateHistory(prev, active, [], { now: "2026-12-17T01:00:00.000Z" });
  assert.deepEqual(next.events["ev-1"].pts, [
    ["2026-12-16", 0.55],
    ["2026-12-17", 0.65],
  ]);
  assert.deepEqual(next.events["ev-2"].pts, [["2026-12-17", 0.42]]);
});

test("sanitizePts 與 trimHistoryToSize：保留天數上限與檔案大小硬上限", () => {
  const manyPts = Array.from({ length: 220 }, (_, i) => {
    const dt = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    return [dt, +((i % 90) / 100).toFixed(4)];
  });
  const trimmedPts = sanitizePts(manyPts, { maxDays: MAX_DAYS });
  assert.equal(trimmedPts.length, 180);
  assert.equal(trimmedPts[0][0], manyPts[40][0]);
  assert.equal(trimmedPts.at(-1)[0], manyPts[219][0]);

  const big = emptyHistory();
  for (let i = 0; i < 40; i++) {
    big.events[`ev-${i}`] = {
      title: `Event ${i} ${"x".repeat(40)}`,
      cat: "美股與企業",
      url: `https://polymarket.com/event/ev-${i}`,
      end: "2027-01-01",
      opt: "Yes",
      pts: manyPts.slice(-100),
    };
  }
  const activeIds = new Set(["ev-38", "ev-39"]);
  const capped = trimHistoryToSize(big, { maxBytes: 8192, activeIds });
  assert.ok(Buffer.byteLength(JSON.stringify(capped), "utf8") <= 8192);
  assert.ok(capped.events["ev-38"], "活躍事件優先保留");
  assert.ok(capped.events["ev-39"], "活躍事件優先保留");
});

test("mergeHistoryData：語意合併遠端與本機點位不遺失彼此更新", () => {
  const remote = {
    version: 1,
    updated: "2026-12-16T01:00:00.000Z",
    keepDays: 180,
    events: {
      "ev-1": { title: "Fed", cat: "聯準會與利率", url: "https://polymarket.com/event/fed", end: "2027-01-01", opt: "Cut", pts: [["2026-12-15", 0.5], ["2026-12-16", 0.6]] },
      "ev-r": { title: "Remote Only", cat: "美股與企業", url: "https://polymarket.com/event/r", end: "2027-01-01", opt: "Yes", pts: [["2026-12-16", 0.3]] },
    },
    resolved: [],
  };
  const local = {
    version: 1,
    updated: "2026-12-17T01:00:00.000Z",
    keepDays: 180,
    events: {
      "ev-1": { title: "Fed", cat: "聯準會與利率", url: "https://polymarket.com/event/fed", end: "2027-01-01", opt: "Cut", pts: [["2026-12-16", 0.61], ["2026-12-17", 0.72]] },
      "ev-l": { title: "Local Only", cat: "美股與企業", url: "https://polymarket.com/event/l", end: "2027-01-01", opt: "Yes", pts: [["2026-12-17", 0.8]] },
    },
    resolved: [],
  };
  const merged = mergeHistoryData(remote, local, { now: "2026-12-17T01:00:00.000Z" });
  assert.deepEqual(merged.events["ev-1"].pts, [
    ["2026-12-15", 0.5],
    ["2026-12-16", 0.61],
    ["2026-12-17", 0.72],
  ]);
  assert.ok(merged.events["ev-r"]);
  assert.ok(merged.events["ev-l"]);
});

// ==================== 2. 失敗保留（fail-closed）與並發 push ====================
test("main：抓取完整度不足或空事件時不覆寫舊檔（fail-closed）", async () => {
  let wrote = false;
  const r1 = await runHistoryMain({
    fetchActiveImpl: async () => ({ events: [{ id: "1", title: "Fed", markets: [{ yes: 0.5 }] }], okCount: 4, failCount: 7, totalTags: 11 }),
    writeFileImpl: async () => { wrote = true; },
    log: () => {},
  });
  assert.equal(r1.updated, false);
  assert.equal(r1.reason, "incomplete_fetch");
  assert.equal(wrote, false);

  const r2 = await runHistoryMain({
    fetchActiveImpl: async () => ({ events: [], okCount: 11, failCount: 0, totalTags: 11 }),
    writeFileImpl: async () => { wrote = true; },
    log: () => {},
  });
  assert.equal(r2.updated, false);
  assert.equal(r2.reason, "empty_events");
  assert.equal(wrote, false);
});

test("main：既有 poly-history.json 損壞時 fail-closed 報錯不覆寫", async () => {
  let wrote = false;
  await assert.rejects(
    () => runHistoryMain({
      fetchActiveImpl: async () => ({
        events: [{ id: "1", title: "Fed cut?", cat: "聯準會與利率", url: "https://polymarket.com/event/f", markets: [{ label: "Yes", yes: 0.6 }] }],
        okCount: 11, failCount: 0, totalTags: 11,
      }),
      fetchClosedImpl: async () => [],
      readFileImpl: async () => "{broken json",
      writeFileImpl: async () => { wrote = true; },
      log: () => {},
    }),
    /fail-closed/
  );
  assert.equal(wrote, false);
});

test("pushMergedHistory：遠端並發寫入時重試並語意合併，遠端損壞時停止寫回", async () => {
  const dir = mkdtempSync(join(tmpdir(), "poly-hist-push-"));
  try {
    const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const remote = join(dir, "remote.git"), w1 = join(dir, "w1"), w2 = join(dir, "w2");
    git(dir, "init", "-q", "--bare", "-b", "main", remote);
    git(dir, "clone", "-q", remote, w1);
    git(w1, "config", "user.name", "t"); git(w1, "config", "user.email", "t@e.com");
    git(w1, "checkout", "-q", "-b", "main");
    writeFileSync(join(w1, "README.md"), "init\n");
    git(w1, "add", "."); git(w1, "commit", "-qm", "init"); git(w1, "push", "-q", "origin", "main");
    git(dir, "clone", "-q", remote, w2);
    git(w2, "config", "user.name", "t"); git(w2, "config", "user.email", "t@e.com");

    const rel = "poly-history.json";
    writeFileSync(join(w1, rel), JSON.stringify({
      version: 1, updated: "2026-12-17T01:00:00.000Z", keepDays: 180,
      events: { "ev-1": { title: "Fed", cat: "聯準會與利率", url: "https://polymarket.com/event/f", end: "2027-01-01", opt: "Yes", pts: [["2026-12-17", 0.7]] } },
      resolved: [],
    }));

    let raced = false;
    const res = await pushMergedHistory({
      cwd: w1, branch: "main", relPath: rel, sleepImpl: async () => {}, log: () => {},
      onBeforePush: async ({ attempt }) => {
        if (attempt === 1 && !raced) {
          raced = true;
          writeFileSync(join(w2, rel), JSON.stringify({
            version: 1, updated: "2026-12-16T01:00:00.000Z", keepDays: 180,
            events: { "ev-r": { title: "Remote", cat: "美股與企業", url: "https://polymarket.com/event/r", end: "2027-01-01", opt: "Yes", pts: [["2026-12-16", 0.4]] } },
            resolved: [],
          }));
          git(w2, "add", rel); git(w2, "commit", "-qm", "race"); git(w2, "push", "-q", "origin", "main");
        }
      },
    });
    assert.equal(res.pushed, true);
    assert.equal(res.attempts, 2);
    assert.ok(res.data.events["ev-1"]);
    assert.ok(res.data.events["ev-r"]);

    // 遠端 JSON 損壞 → fail-closed 拋錯
    git(w2, "pull", "-q", "origin", "main");
    writeFileSync(join(w2, rel), "{bad");
    git(w2, "add", rel); git(w2, "commit", "-qm", "corrupt"); git(w2, "push", "-q", "origin", "main");
    await assert.rejects(
      () => pushMergedHistory({ cwd: w1, branch: "main", relPath: rel, sleepImpl: async () => {}, log: () => {} }),
      /JSON 損壞/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ==================== 3. 已結算回顧邏輯 ====================
test("normClosedEvent 與 evaluateResolved：猜對、猜錯、五五波與資料不足", () => {
  const closedYes = normClosedEvent({
    id: 101, title: "Will the Fed cut rates in December?", slug: "fed-dec", volume: 5e5,
    closedTime: "2026-12-16T20:00:00Z", endDate: "2026-12-16T20:00:00Z",
    markets: [{ question: "Fed cut?", outcomes: '["Yes","No"]', outcomePrices: '["1","0"]', closed: true }],
  });
  assert.equal(closedYes.outcome, "是");
  assert.equal(closedYes.outcomeYes, true);

  // 結算前 78% → 猜對
  const hitRes = evaluateResolved(closedYes, { opt: "是", pts: [["2026-12-14", 0.72], ["2026-12-15", 0.78], ["2026-12-16", 1]] });
  assert.equal(hitRes.preProb, 0.78);
  assert.equal(hitRes.preDate, "2026-12-15");
  assert.equal(hitRes.hit, true);

  // 結算前 30% → 猜錯
  const missRes = evaluateResolved(closedYes, { opt: "是", pts: [["2026-12-15", 0.3]] });
  assert.equal(missRes.hit, false);

  // 結算前剛好 50% → 五五波（hit = null）
  const tieRes = evaluateResolved(closedYes, { opt: "是", pts: [["2026-12-15", 0.5]] });
  assert.equal(tieRes.hit, null);

  // 無結算前歷史快照 → preProb=null, hit=null（資料不足）
  const noHist = evaluateResolved(closedYes, null);
  assert.equal(noHist.preProb, null);
  assert.equal(noHist.hit, null);

  // 多選項事件：結算前領先選項與實際勝出一致
  const multi = normClosedEvent({
    id: 102, title: "Fed Decision in December?", slug: "fed-dec-multi", volume: 9e5,
    closedTime: "2026-12-16T19:00:00Z",
    markets: [
      { question: "25 bps cut?", groupItemTitle: "25 bps cut", outcomes: '["Yes","No"]', outcomePrices: '["1","0"]', closed: true },
      { question: "No change?", groupItemTitle: "No change", outcomes: '["Yes","No"]', outcomePrices: '["0","1"]', closed: true },
    ],
  });
  assert.equal(multi.outcome, "25 bps cut");
  assert.equal(evaluateResolved(multi, { opt: "25 bps cut", pts: [["2026-12-15", 0.82]] }).hit, true);
  assert.equal(evaluateResolved(multi, { opt: "No change", pts: [["2026-12-15", 0.65]] }).hit, false);
});

// ==================== 4. 前端走勢圖資料轉換、已結算回顧、追蹤提醒與 XSS ====================
test("mxPolyTrendData 與 mxPolyTrendHtml：累積中狀態、SVG 繪製與 XSS 轉義", () => {
  const emptyHtml = MX.mxPolyTrendHtml({ id: "ev-0", markets: [{ label: "Yes", yes: 0.5 }] }, null);
  assert.match(emptyHtml, /機率走勢累積中/);
  assert.doesNotMatch(emptyHtml, /<svg/);

  const onePtHtml = MX.mxPolyTrendHtml(
    { id: "ev-1", markets: [{ label: "Yes", yes: 0.5 }] },
    { events: { "ev-1": { opt: "Yes", pts: [["2026-12-16", 0.5]] } } }
  );
  assert.match(onePtHtml, /目前已有 1 天快照/);
  assert.doesNotMatch(onePtHtml, /<svg/);

  const hist = {
    events: {
      "ev-2": {
        opt: '<img src=x onerror="alert(1)">',
        pts: [
          ["2026-12-15", 0.62],
          ["2026-12-10", 0.4],
          ["invalid", 0.5],
          ["2026-12-12", 1.5], // 超出 0~1 被過濾
          ["2026-12-12", 0.55],
        ],
      },
    },
  };
  const td = MX.mxPolyTrendData({ id: "ev-2" }, hist);
  assert.equal(td.count, 3);
  assert.equal(td.firstDate, "2026-12-10");
  assert.equal(td.lastDate, "2026-12-15");
  assert.equal(td.min, 0.4);
  assert.equal(td.max, 0.62);
  assert.ok(Math.abs(td.delta - 0.22) < 1e-6);

  const svgHtml = MX.mxPolyTrendHtml({ id: "ev-2" }, hist);
  assert.match(svgHtml, /<svg class="pm-trend-svg"/);
  assert.match(svgHtml, /<polyline /);
  assert.match(svgHtml, /12\/10/);
  assert.match(svgHtml, /12\/15/);
  assert.doesNotMatch(svgHtml, /<img/);
  assert.match(svgHtml, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

test("mxPolyResolvedHtml：猜對／猜錯／資料不足、分類過濾與安全轉義", () => {
  const empty = MX.mxPolyResolvedHtml(null, {}, "");
  assert.match(empty, /尚無已結算事件回顧資料/);

  const hist = {
    resolved: [
      { id: "r1", title: "Fed cut?", cat: "聯準會與利率", url: "https://polymarket.com/event/r1", resolvedAt: "2026-12-15", outcome: "是", outcomeYes: true, preProb: 0.78, preDate: "2026-12-14", hit: true },
      { id: "r2", title: '<script>alert(1)</script>Oil spike?', cat: "原物料與加密貨幣", url: "javascript:alert(1)", resolvedAt: "2026-12-14", outcome: "否", outcomeYes: false, preProb: 0.65, preDate: "2026-12-13", hit: false },
      { id: "r3", title: "No pre-snapshot", cat: "美股與企業", url: "https://polymarket.com/event/r3", resolvedAt: "2026-12-13", outcome: "是", outcomeYes: true, preProb: null, preDate: null, hit: null },
    ],
  };
  const html = MX.mxPolyResolvedHtml(hist, {}, "");
  assert.match(html, /市場猜對/);
  assert.match(html, /市場猜錯/);
  assert.match(html, /結算前機率資料不足/);
  assert.match(html, /資料不足/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /javascript:/);

  const filtered = MX.mxPolyResolvedHtml(hist, {}, "聯準會與利率");
  assert.match(filtered, /Fed cut\?/);
  assert.doesNotMatch(filtered, /No pre-snapshot/);
});

test("追蹤清單 localStorage（不清除既有資料）與提醒門檻邊界", () => {
  const st = makeMemoryStorage({ existingUserKey: '{"keep":true}', "watch:fold:mx-fed": "1" });
  const init = MX.mxPolyWatchLoad(st);
  assert.deepEqual(JSON.parse(JSON.stringify(init)), { v: 1, ids: [], threshold: 0.1 });

  const s1 = MX.mxPolyWatchToggle(init, "ev-a");
  const s2 = MX.mxPolyWatchToggle(s1, "ev-b");
  assert.equal(MX.mxPolyWatchSave(s2, st), true);

  // 既有 localStorage 鍵完全不受影響
  const dump = st._dump();
  assert.equal(dump.existingUserKey, '{"keep":true}');
  assert.equal(dump["watch:fold:mx-fed"], "1");
  assert.ok(dump["kline:polyWatch:v1"]);

  // 損壞 JSON 時安全 fallback 且不清除既有鍵
  st.setItem("kline:polyWatch:v1", "{bad");
  assert.deepEqual(JSON.parse(JSON.stringify(MX.mxPolyWatchLoad(st))), { v: 1, ids: [], threshold: 0.1 });
  assert.equal(st.getItem("existingUserKey"), '{"keep":true}');

  // 提醒門檻測試（含浮點邊界 0.62 - 0.52 = 0.09999999999999998 >= 0.10，與缺 d1 退回歷史快照差值）
  const events = [
    { id: "ev-a", title: "Event A", markets: [{ label: "Yes", yes: 0.62, d1: 0.12 }] },
    { id: "ev-b", title: "Event B", markets: [{ label: "Yes", yes: 0.5, d1: 0.04 }] },
    { id: "ev-c", title: "Event C (hist fallback)", markets: [{ label: "Yes", yes: 0.62, d1: null }] },
  ];
  const hist = {
    events: {
      "ev-c": { opt: "Yes", pts: [["2026-12-16", 0.52], ["2026-12-17", 0.62]] },
    },
  };
  const alerts10 = MX.mxPolyWatchAlerts(events, { v: 1, ids: ["ev-a", "ev-b", "ev-c"], threshold: 0.1 }, hist);
  assert.deepEqual(Array.from(alerts10, a => a.ev.id), ["ev-a", "ev-c"]);

  const alerts15 = MX.mxPolyWatchAlerts(events, { v: 1, ids: ["ev-a", "ev-b", "ev-c"], threshold: 0.15 }, hist);
  assert.equal(alerts15.length, 0);

  const watchHtml = MX.mxPolyWatchHtml(events, { v: 1, ids: ["ev-a"], threshold: 0.1 }, hist, {}, false);
  assert.match(watchHtml, /追蹤事件單日異動提醒/);
  assert.match(watchHtml, /12\.0 個百分點/);
});

// ==================== 5. Workflow 權限最小化檢查 ====================
test("poly-history.yml：頂層 contents: read、僅 main 寫回 job 取得 write", () => {
  const wf = readFileSync(new URL("../.github/workflows/poly-history.yml", import.meta.url), "utf8");
  const topPerms = wf.split("\njobs:")[0];
  assert.match(topPerms, /permissions:\s*\n\s*contents:\s*read/);
  assert.doesNotMatch(topPerms, /contents:\s*write/);
  const [snapshotJob, commitJob] = wf.split("\n  commit:");
  assert.doesNotMatch(snapshotJob, /contents:\s*write/);
  assert.ok(commitJob, "必須拆分 commit job");
  assert.match(commitJob, /if:\s*github\.ref == 'refs\/heads\/main'/);
  assert.match(commitJob, /contents:\s*write/);
  assert.match(commitJob, /node scripts\/poly-history\.mjs --push/);
});
