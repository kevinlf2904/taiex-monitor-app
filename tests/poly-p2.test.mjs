// 預測市場 P2 單元測試：
// 1. 排程腳本 scripts/poly-history.mjs：v2 分選項快照合併、領先翻轉、180 天與 512KB 硬上限（超限拋錯不輸出）、台北結算日換算、fail-closed、並發 push 完整 refspec 與語意合併
// 2. 前端 learner/macrox.js：分選項走勢圖（不混選項／舊 v1 停用）、已結算回顧（多選項領先名稱）、追蹤清單（上限 50 提示、顯示選項名／原現機率／24 小時、歷史日期間隔驗證）、https 白名單與 Object.hasOwn 防護
// 3. workflow .github/workflows/poly-history.yml 與 sched-alert.yml
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { normEvent, polyEventUrl } from "../api/_lib/poly.js";
import {
  MAX_DAYS,
  SCHEMA_VERSION,
  emptyHistory,
  evaluateResolved,
  fetchClosedEvents,
  main as runHistoryMain,
  mergeHistoryData,
  normClosedEvent,
  pushMergedHistory,
  resolveOptionId,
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

// ==================== 1. 分選項快照、領先翻轉、舊版混合資料重置、上限與合併 ====================
test("updateHistory：v2 分選項獨立累積、領先翻轉不混線、同日覆寫、超過 180 天修剪", () => {
  const prev = {
    version: SCHEMA_VERSION,
    updated: "2026-12-16T00:00:00.000Z",
    keepDays: 180,
    events: {
      "ev-1": {
        title: "Fed cut rates?",
        cat: "聯準會與利率",
        url: "https://polymarket.com/event/fed",
        end: "2027-01-31",
        options: {
          "m-cut": {
            opt: "25 bps cut",
            pts: [
              ["2026-06-01", 0.3], // 超過 180 天（對 2026-12-17 而言 cutoff=2026-06-21）
              ["2026-12-16", 0.62],
              ["2026-12-17", 0.58], // 同日舊值會被新快照覆寫
            ],
          },
          "m-hold": {
            opt: "Hold",
            pts: [["2026-12-16", 0.38]],
          },
        },
      },
    },
    resolved: [],
  };
  // Day 2 領先翻轉：Hold 從 0.38 升至 0.65，25 bps cut 從 0.62 降至 0.35
  const active = [
    {
      id: "ev-1",
      title: "Fed cut rates?",
      cat: "聯準會與利率",
      url: "https://polymarket.com/event/fed",
      endAt: "2027-01-31T19:00:00.000Z", // 台北時間 2027-02-01
      end: "2027-01-31",
      markets: [
        { id: "m-hold", label: "Hold", yes: 0.65 },
        { id: "m-cut", label: "25 bps cut", yes: 0.35 },
      ],
    },
    {
      id: "ev-2",
      title: "Bitcoin above $120k?",
      cat: "原物料與加密貨幣",
      url: "https://polymarket.com/event/btc",
      end: "2027-01-01",
      markets: [{ id: "m-btc", label: "Yes", yes: 0.42 }],
    },
  ];
  const next = updateHistory(prev, active, [], { now: "2026-12-17T01:00:00.000Z" });
  assert.equal(next.version, 2);
  assert.equal(next.events["ev-1"].end, "2027-02-01", "endAt 依台北時間換算");
  assert.deepEqual(next.events["ev-1"].options["m-cut"].pts, [
    ["2026-12-16", 0.62],
    ["2026-12-17", 0.35],
  ]);
  assert.deepEqual(next.events["ev-1"].options["m-hold"].pts, [
    ["2026-12-16", 0.38],
    ["2026-12-17", 0.65],
  ]);
  assert.deepEqual(next.events["ev-2"].options["m-btc"].pts, [["2026-12-17", 0.42]]);

  // 舊版 v1 混合資料不沿用 pts，直接以 v2 分選項重新累積
  const legacyV1 = {
    version: 1,
    updated: "2026-12-16T00:00:00.000Z",
    events: {
      "ev-1": { title: "Fed cut rates?", cat: "聯準會與利率", url: "https://polymarket.com/event/fed", opt: "25 bps cut", pts: [["2026-12-15", 0.9]] },
    },
    resolved: [{ id: "old-r", title: "Old", preProb: 0.8 }],
  };
  const reset = updateHistory(legacyV1, active, [], { now: "2026-12-17T01:00:00.000Z" });
  assert.deepEqual(reset.events["ev-1"].options["m-cut"].pts, [["2026-12-17", 0.35]]);
  assert.equal(reset.resolved.length, 0);
});

test("sanitizePts、trimHistoryToSize 512KB 硬上限（超限 throw）與 metadata 長度限制", () => {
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
      options: {
        [`m-${i}`]: { opt: "Yes", pts: manyPts.slice(-100) },
      },
    };
  }
  const activeIds = new Set(["ev-38", "ev-39"]);
  const capped = trimHistoryToSize(big, { maxBytes: 8192, activeIds });
  assert.ok(Buffer.byteLength(JSON.stringify(capped) + "\n", "utf8") <= 8192);
  assert.ok(capped.events["ev-38"], "活躍事件優先保留");
  assert.ok(capped.events["ev-39"], "活躍事件優先保留");

  // 修剪後仍超過硬上限 → 必須 throw 而不是輸出超限 JSON
  assert.throws(
    () => trimHistoryToSize(big, { maxBytes: 128, activeIds }),
    /硬上限/
  );

  // metadata 長度限制與 URL 強制 https 白名單
  const hugeMeta = updateHistory(
    emptyHistory(),
    [{
      id: "ev-long",
      title: "T".repeat(500),
      cat: "C".repeat(100),
      url: "https://evil.example/phish",
      markets: [{ id: "m-1", label: "O".repeat(300), yes: 0.5 }],
    }],
    [],
    { now: "2026-12-17T01:00:00.000Z" }
  );
  const ev = hugeMeta.events["ev-long"];
  assert.equal(ev.title.length, 240);
  assert.equal(ev.cat.length, 40);
  assert.equal(ev.url, "https://polymarket.com");
  assert.equal(ev.options["m-1"].opt.length, 120);
});

test("mergeHistoryData：語意合併遠端與本機各選項點位不遺失彼此更新，忽略 v1 混合檔", () => {
  const remote = {
    version: SCHEMA_VERSION,
    updated: "2026-12-16T01:00:00.000Z",
    keepDays: 180,
    events: {
      "ev-1": {
        title: "Fed", cat: "聯準會與利率", url: "https://polymarket.com/event/fed", end: "2027-01-01",
        options: {
          "m-cut": { opt: "Cut", pts: [["2026-12-15", 0.5], ["2026-12-16", 0.6]] },
          "m-hold": { opt: "Hold", pts: [["2026-12-15", 0.5], ["2026-12-16", 0.4]] },
        },
      },
      "ev-r": {
        title: "Remote Only", cat: "美股與企業", url: "https://polymarket.com/event/r", end: "2027-01-01",
        options: { "m-r": { opt: "Yes", pts: [["2026-12-16", 0.3]] } },
      },
    },
    resolved: [],
  };
  const local = {
    version: SCHEMA_VERSION,
    updated: "2026-12-17T01:00:00.000Z",
    keepDays: 180,
    events: {
      "ev-1": {
        title: "Fed", cat: "聯準會與利率", url: "https://polymarket.com/event/fed", end: "2027-01-01",
        options: {
          "m-cut": { opt: "Cut", pts: [["2026-12-16", 0.61], ["2026-12-17", 0.72]] },
        },
      },
      "ev-l": {
        title: "Local Only", cat: "美股與企業", url: "https://polymarket.com/event/l", end: "2027-01-01",
        options: { "m-l": { opt: "Yes", pts: [["2026-12-17", 0.8]] } },
      },
    },
    resolved: [],
  };
  const merged = mergeHistoryData(remote, local, { now: "2026-12-17T01:00:00.000Z" });
  assert.deepEqual(merged.events["ev-1"].options["m-cut"].pts, [
    ["2026-12-15", 0.5],
    ["2026-12-16", 0.61],
    ["2026-12-17", 0.72],
  ]);
  assert.deepEqual(merged.events["ev-1"].options["m-hold"].pts, [
    ["2026-12-15", 0.5],
    ["2026-12-16", 0.4],
  ]);
  assert.ok(merged.events["ev-r"]);
  assert.ok(merged.events["ev-l"]);

  // 遠端若為 v1 舊混合檔，不可污染 v2
  const v1Remote = { version: 1, updated: "2026-12-18T00:00:00.000Z", events: { "ev-old": { pts: [["2026-12-18", 0.9]] } } };
  const mergedWithV1 = mergeHistoryData(v1Remote, local, { now: "2026-12-18T00:00:00.000Z" });
  assert.equal(mergedWithV1.events["ev-old"], undefined);
  assert.ok(mergedWithV1.events["ev-1"]);
});

// ==================== 2. 失敗保留（fail-closed）與並發 push ====================
test("main：抓取完整度不足或空事件時不覆寫舊檔（fail-closed）", async () => {
  let wrote = false;
  const r1 = await runHistoryMain({
    fetchActiveImpl: async () => ({ events: [{ id: "1", title: "Fed", markets: [{ id: "m1", yes: 0.5 }] }], okCount: 4, failCount: 7, totalTags: 11 }),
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
        events: [{ id: "1", title: "Fed cut?", cat: "聯準會與利率", url: "https://polymarket.com/event/f", markets: [{ id: "m1", label: "Yes", yes: 0.6 }] }],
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

test("pushMergedHistory：遠端並發寫入時重試並語意合併，完整 refspec 防選項注入，遠端損壞時停止寫回", async () => {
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
      version: SCHEMA_VERSION, updated: "2026-12-17T01:00:00.000Z", keepDays: 180,
      events: { "ev-1": { title: "Fed", cat: "聯準會與利率", url: "https://polymarket.com/event/f", end: "2027-01-01", options: { m1: { opt: "Yes", pts: [["2026-12-17", 0.7]] } } } },
      resolved: [],
    }));

    let raced = false;
    const res = await pushMergedHistory({
      cwd: w1, branch: "main", relPath: rel, sleepImpl: async () => {}, log: () => {},
      onBeforePush: async ({ attempt }) => {
        if (attempt === 1 && !raced) {
          raced = true;
          writeFileSync(join(w2, rel), JSON.stringify({
            version: SCHEMA_VERSION, updated: "2026-12-16T01:00:00.000Z", keepDays: 180,
            events: { "ev-r": { title: "Remote", cat: "美股與企業", url: "https://polymarket.com/event/r", end: "2027-01-01", options: { mr: { opt: "Yes", pts: [["2026-12-16", 0.4]] } } } },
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

    // 拒絕以 - 開頭的分支名
    await assert.rejects(
      () => pushMergedHistory({ cwd: w1, branch: "-h", relPath: rel, sleepImpl: async () => {}, log: () => {} }),
      /無效的分支名稱/
    );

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

// ==================== 3. 已結算回顧邏輯、台北時間換算、領先翻轉、slug 檢核 ====================
test("normClosedEvent 與 evaluateResolved：台北結算日換算、猜對／猜錯／五五波／領先翻轉、slug 檢核", () => {
  // UTC 2026-12-16T20:00:00Z = 台北 2026-12-17 04:00:00
  const closedYes = normClosedEvent({
    id: 101, title: "Will the Fed cut rates in December?", slug: "fed-dec", volume: 5e5,
    closedTime: "2026-12-16T20:00:00Z", endDate: "2026-12-16T15:59:59Z",
    markets: [{ id: "m101", question: "Fed cut?", outcomes: '["Yes","No"]', outcomePrices: '["1","0"]', closed: true }],
  });
  assert.equal(closedYes.resolvedAt, "2026-12-17", "UTC 20:00 換算為台北隔日");
  assert.equal(closedYes.end, "2026-12-16", "UTC 15:59 換算為台北當日");
  assert.equal(closedYes.outcome, "是");
  assert.equal(closedYes.outcomeYes, true);

  // 結算前 78% → 猜對
  const hitRes = evaluateResolved(closedYes, { options: { m101: { opt: "是", pts: [["2026-12-15", 0.72], ["2026-12-16", 0.78], ["2026-12-17", 1]] } } });
  assert.equal(hitRes.preProb, 0.78);
  assert.equal(hitRes.preDate, "2026-12-16");
  assert.equal(hitRes.hit, true);

  // 結算前 30% → 猜錯
  const missRes = evaluateResolved(closedYes, { options: { m101: { opt: "是", pts: [["2026-12-16", 0.3]] } } });
  assert.equal(missRes.hit, false);

  // 結算前剛好 50% → 五五波（hit = null）
  const tieRes = evaluateResolved(closedYes, { options: { m101: { opt: "是", pts: [["2026-12-16", 0.5]] } } });
  assert.equal(tieRes.hit, null);

  // 無結算前歷史快照或舊 v1 無 options 格式 → preProb=null, hit=null（資料不足）
  const noHist = evaluateResolved(closedYes, null);
  assert.equal(noHist.preProb, null);
  assert.equal(noHist.hit, null);
  const legacyHist = evaluateResolved(closedYes, { opt: "是", pts: [["2026-12-16", 0.78]] });
  assert.equal(legacyHist.preProb, null);

  // 多選項事件 + 領先翻轉：Day 1 cut 領先 (0.62)，Day 2 No change 翻轉領先 (0.68)，最終 cut 勝出 → 市場猜錯（以結算前最終領先選項對應）
  const multiCutWins = normClosedEvent({
    id: 102, title: "Fed Decision in December?", slug: "fed-dec-multi", volume: 9e5,
    closedTime: "2026-12-16T19:00:00Z", // 台北 2026-12-17
    markets: [
      { id: "m-cut", question: "25 bps cut?", groupItemTitle: "25 bps cut", outcomes: '["Yes","No"]', outcomePrices: '["1","0"]', closed: true },
      { id: "m-hold", question: "No change?", groupItemTitle: "No change", outcomes: '["Yes","No"]', outcomePrices: '["0","1"]', closed: true },
    ],
  });
  assert.equal(multiCutWins.resolvedAt, "2026-12-17");
  assert.equal(multiCutWins.outcome, "25 bps cut");
  assert.equal(multiCutWins.outcomeId, "m-cut");
  assert.equal(multiCutWins.isSingleBinary, false);

  const flipHistory = {
    options: {
      "m-cut": { opt: "25 bps cut", pts: [["2026-12-15", 0.62], ["2026-12-16", 0.32]] },
      "m-hold": { opt: "No change", pts: [["2026-12-15", 0.38], ["2026-12-16", 0.68]] },
    },
  };
  const flipMiss = evaluateResolved(multiCutWins, flipHistory);
  assert.equal(flipMiss.preOpt, "No change");
  assert.equal(flipMiss.preOptId, "m-hold");
  assert.equal(flipMiss.preProb, 0.68);
  assert.equal(flipMiss.hit, false);

  // 若最終 No change 勝出 → 市場猜對
  const multiHoldWins = normClosedEvent({
    id: 103, title: "Fed Decision in December?", slug: "fed-dec-multi", volume: 9e5,
    closedTime: "2026-12-16T19:00:00Z",
    markets: [
      { id: "m-cut", question: "25 bps cut?", groupItemTitle: "25 bps cut", outcomes: '["Yes","No"]', outcomePrices: '["0","1"]', closed: true },
      { id: "m-hold", question: "No change?", groupItemTitle: "No change", outcomes: '["Yes","No"]', outcomePrices: '["1","0"]', closed: true },
    ],
  });
  const flipHit = evaluateResolved(multiHoldWins, flipHistory);
  assert.equal(flipHit.preOpt, "No change");
  assert.equal(flipHit.preProb, 0.68);
  assert.equal(flipHit.hit, true);

  // slug 編碼檢核
  assert.equal(polyEventUrl("fed-oct-2026"), "https://polymarket.com/event/fed-oct-2026");
  assert.equal(polyEventUrl("../admin"), "https://polymarket.com");
  assert.equal(polyEventUrl("foo/bar?x=1#y"), "https://polymarket.com");
  assert.equal(polyEventUrl("bad slug <script>"), "https://polymarket.com");
  const badSlugEv = normEvent({
    id: 99, title: "Fed?", slug: "../evil?x=1", volume: 1e6,
    markets: [{ id: "m99", question: "Cut?", outcomes: '["Yes","No"]', outcomePrices: '["0.6","0.4"]' }],
  });
  assert.equal(badSlugEv.url, "https://polymarket.com");
  assert.equal(badSlugEv.markets[0].id, "m99");
});

// ==================== 4. 前端走勢圖（分選項與領先翻轉）、已結算回顧、追蹤提醒與 XSS ====================
test("mxPolyTrendData 與 mxPolyTrendHtml：分選項對應、領先翻轉不混線、舊 v1 停用、XSS 與 Object.hasOwn", () => {
  const emptyHtml = MX.mxPolyTrendHtml({ id: "ev-0", markets: [{ id: "m0", label: "Yes", yes: 0.5 }] }, null);
  assert.match(emptyHtml, /機率走勢累積中/);
  assert.doesNotMatch(emptyHtml, /<svg/);

  // 舊版 v1 混合資料不得渲染成單一選項走勢圖
  const legacyHtml = MX.mxPolyTrendHtml(
    { id: "ev-1", markets: [{ id: "m1", label: "Yes", yes: 0.5 }] },
    { version: 1, events: { "ev-1": { opt: "Yes", pts: [["2026-12-15", 0.4], ["2026-12-16", 0.5]] } } }
  );
  assert.match(legacyHtml, /舊版混合快照已停用/);
  assert.doesNotMatch(legacyHtml, /<svg/);

  const onePtHtml = MX.mxPolyTrendHtml(
    { id: "ev-1", markets: [{ id: "m1", label: "Yes", yes: 0.5 }] },
    { version: 2, events: { "ev-1": { options: { m1: { opt: "Yes", pts: [["2026-12-16", 0.5]] } } } } }
  );
  assert.match(onePtHtml, /目前已有 1 天快照/);
  assert.doesNotMatch(onePtHtml, /<svg/);

  // 領先翻轉測試：選項 A 從 0.62 跌到 0.32，選項 B 從 0.38 升到 0.68
  const flipEv = {
    id: "ev-flip",
    markets: [
      { id: "opt-b", label: "Option B", yes: 0.68 },
      { id: "opt-a", label: '<img src=x onerror="alert(1)">' , yes: 0.32 },
    ],
  };
  const flipHist = {
    version: 2,
    events: {
      "ev-flip": {
        options: {
          "opt-a": {
            opt: '<img src=x onerror="alert(1)">',
            pts: [
              ["2026-12-15", 0.62],
              ["2026-12-10", 0.4],
              ["invalid", 0.5],
              ["2026-12-12", 1.5], // 超出 0~1 被過濾
              ["2026-12-12", 0.55],
            ],
          },
          "opt-b": {
            opt: "Option B",
            pts: [
              ["2026-12-10", 0.6],
              ["2026-12-12", 0.45],
              ["2026-12-15", 0.38],
            ],
          },
        },
      },
    },
  };
  // 預設（optIdx = -1）抓領先選項 opt-b
  const tdB = MX.mxPolyTrendData(flipEv, flipHist, -1);
  assert.equal(tdB.opt, "Option B");
  assert.equal(tdB.lastVal, 0.38);
  assert.ok(Math.abs(tdB.delta - (-0.22)) < 1e-6);

  // 指定 optIdx = 1（opt-a）抓 opt-a 自己資料，不混 opt-b
  const tdA = MX.mxPolyTrendData(flipEv, flipHist, 1);
  assert.equal(tdA.count, 3);
  assert.equal(tdA.firstDate, "2026-12-10");
  assert.equal(tdA.lastDate, "2026-12-15");
  assert.equal(tdA.min, 0.4);
  assert.equal(tdA.max, 0.62);
  assert.ok(Math.abs(tdA.delta - 0.22) < 1e-6);

  const svgHtml = MX.mxPolyTrendHtml(flipEv, flipHist, 1);
  assert.match(svgHtml, /<svg class="pm-trend-svg"/);
  assert.match(svgHtml, /<polyline /);
  assert.match(svgHtml, /12\/10/);
  assert.match(svgHtml, /12\/15/);
  assert.doesNotMatch(svgHtml, /<img/);
  assert.match(svgHtml, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);

  // Object.hasOwn 原型鍵防護
  const protoTd = MX.mxPolyTrendData({ id: "toString", markets: [{ id: "constructor", label: "x", yes: 0.5 }] }, { version: 2, events: {} });
  assert.equal(protoTd.pts.length, 0);
});

test("mxPolyResolvedHtml：多選項顯示領先選項名、https 白名單與分類過濾", () => {
  const empty = MX.mxPolyResolvedHtml(null, {}, "");
  assert.match(empty, /尚無已結算事件回顧資料/);

  const hist = {
    version: 2,
    resolved: [
      { id: "r1", title: "Fed cut?", cat: "聯準會與利率", url: "https://polymarket.com/event/r1", resolvedAt: "2026-12-15", isSingleBinary: false, outcome: "25 bps cut", outcomeYes: true, preProb: 0.78, preDate: "2026-12-14", preOpt: "25 bps cut", hit: true },
      { id: "r2", title: '<script>alert(1)</script>Oil spike?', cat: "原物料與加密貨幣", url: "http://polymarket.com/event/insecure", resolvedAt: "2026-12-14", isSingleBinary: true, outcome: "否", outcomeYes: false, preProb: 0.65, preDate: "2026-12-13", preOpt: "是", hit: false },
      { id: "r3", title: "Evil host", cat: "美股與企業", url: "https://evil.example/event/r3", resolvedAt: "2026-12-13", isSingleBinary: true, outcome: "是", outcomeYes: true, preProb: null, preDate: null, hit: null },
      { id: "r4", title: "JS url", cat: "美股與企業", url: "javascript:alert(1)", resolvedAt: "2026-12-12", outcome: "是", preProb: null, hit: null },
    ],
  };
  const html = MX.mxPolyResolvedHtml(hist, {}, "");
  assert.match(html, /市場猜對/);
  assert.match(html, /領先「25 bps cut」/);
  assert.match(html, /市場猜錯/);
  assert.match(html, /結算前機率資料不足/);
  assert.match(html, /資料不足/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /javascript:/);
  assert.doesNotMatch(html, /http:\/\/polymarket\.com/);
  assert.doesNotMatch(html, /evil\.example/);

  const filtered = MX.mxPolyResolvedHtml(hist, {}, "聯準會與利率");
  assert.match(filtered, /Fed cut\?/);
  assert.doesNotMatch(filtered, /Evil host/);
});

test("追蹤清單 localStorage、上限 50 提示、異動選項名／原現機率／24 小時與歷史日期間隔驗證", () => {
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

  // 追蹤上限 50 提示
  const fullState = { v: 1, ids: Array.from({ length: 50 }, (_, i) => `id-${i}`), threshold: 0.1 };
  const over = MX.mxPolyWatchToggle(fullState, "id-51");
  assert.equal(over.ids.length, 50);
  assert.equal(over.limitHit, true);
  const fullHtml = MX.mxPolyWatchHtml([], over, null, {}, false);
  assert.match(fullHtml, /50\/50 件（已達上限）/);
  assert.match(fullHtml, /追蹤清單已達上限 50 件/);

  // 提醒門檻與日期間隔驗證
  const events = [
    { id: "ev-a", title: "Event A", markets: [{ id: "ma", label: "25 bps cut", yes: 0.62, d1: 0.12 }] },
    { id: "ev-b", title: "Event B", markets: [{ id: "mb", label: "Yes", yes: 0.5, d1: 0.04 }] },
    { id: "ev-c", title: "Event C (1-day hist)", markets: [{ id: "mc", label: "Hold", yes: 0.62, d1: null }] },
    { id: "ev-gap", title: "Event Gap (3-day hist)", markets: [{ id: "mg", label: "Hike", yes: 0.7, d1: null }] },
  ];
  const hist = {
    version: 2,
    events: {
      "ev-c": { options: { mc: { opt: "Hold", pts: [["2026-12-16", 0.52], ["2026-12-17", 0.62]] } } },
      "ev-gap": { options: { mg: { opt: "Hike", pts: [["2026-12-14", 0.5], ["2026-12-17", 0.7]] } } },
    },
  };
  const alerts10 = MX.mxPolyWatchAlerts(events, { v: 1, ids: ["ev-a", "ev-b", "ev-c", "ev-gap"], threshold: 0.1 }, hist);
  assert.deepEqual(Array.from(alerts10, a => a.ev.id), ["ev-gap", "ev-a", "ev-c"]);

  const gapDelta = MX.mxPolyEventDelta(events[3], hist);
  assert.equal(gapDelta.dayGap, 3);
  assert.equal(gapDelta.isSingleDay, false);
  assert.equal(gapDelta.periodLabel, "近 3 日");

  const watchHtml = MX.mxPolyWatchHtml(events, { v: 1, ids: ["ev-a", "ev-c"], threshold: 0.1 }, hist, {}, false);
  assert.match(watchHtml, /24 小時/);
  assert.match(watchHtml, /選項「25 bps cut」/);
  assert.match(watchHtml, /50% → 62%/);
  assert.match(watchHtml, /12\.0 個百分點/);

  // 多日間隔歷史不可標單日或 24 小時
  const gapOnlyHtml = MX.mxPolyWatchHtml(events, { v: 1, ids: ["ev-gap"], threshold: 0.1 }, hist, {}, false);
  assert.match(gapOnlyHtml, /近 3 日/);
  assert.doesNotMatch(gapOnlyHtml, /24 小時/);
  assert.doesNotMatch(gapOnlyHtml, /單日/);
});

// ==================== 5. Workflow 權限最小化與 sched-alert 檢查 ====================
test("poly-history.yml：頂層 contents: read、僅 main 寫回 job 取得 write；sched-alert.yml 包含 poly-history", () => {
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

  const sched = readFileSync(new URL("../.github/workflows/sched-alert.yml", import.meta.url), "utf8");
  assert.match(sched, /\bpoly-history\b/);
});

// ==================== 6. R2 審查修正：oneDayPriceChange 四情境、已結算完整度、P3 邊界 ====================
test("oneDayPriceChange 四情境：null / undefined / 空字串不得轉 0 而走歷史 fallback，數值 0 不走 fallback", () => {
  const mkRaw = val => ({
    id: "ev-d1",
    title: "Fed cut rates?",
    slug: "fed-cut-rates",
    volume: 100000,
    volume24hr: 20000,
    tags: [{ label: "Fed" }],
    markets: [{
      id: "m-d1",
      question: "25 bps cut?",
      groupItemTitle: "25 bps cut",
      outcomes: '["Yes","No"]',
      outcomePrices: '["0.62","0.38"]',
      oneDayPriceChange: val,
      volumeNum: 50000,
    }],
  });
  const hist = {
    version: 2,
    events: {
      "ev-d1": {
        options: {
          "m-d1": { opt: "25 bps cut", pts: [["2026-12-16", 0.5], ["2026-12-17", 0.62]] },
        },
      },
    },
  };

  for (const [name, val] of [["null", null], ["undefined", undefined], ["空字串", ""], ["空白字串", "   "]]) {
    const ev = normEvent(mkRaw(val));
    assert.equal(ev.markets[0].d1, null, `${name} 的 d1 應為 null`);
    const delta = MX.mxPolyEventDelta(ev, hist);
    assert.ok(delta, `${name} 應走歷史 fallback`);
    assert.equal(delta.src, "hist", `${name} 應標記來自歷史`);
    assert.equal(delta.delta, 0.12);
  }

  // 直接傳入空字串給前端 mxPolyEventDelta 也不得轉 0
  const directEmpty = MX.mxPolyEventDelta({ id: "ev-d1", markets: [{ id: "m-d1", label: "25 bps cut", yes: 0.62, d1: "" }] }, hist);
  assert.equal(directEmpty.src, "hist");
  assert.equal(directEmpty.delta, 0.12);

  // 明確為 0 時保留 0，不走歷史 fallback
  const evZero = normEvent(mkRaw(0));
  assert.equal(evZero.markets[0].d1, 0);
  const deltaZero = MX.mxPolyEventDelta(evZero, hist);
  assert.equal(deltaZero.src, "d1");
  assert.equal(deltaZero.delta, 0);
});

test("已結算抓取完整度：記錄成功/失敗分類數、全失敗告警 log 且不阻擋進行中快照", async () => {
  let calls = 0;
  const partial = await fetchClosedEvents({
    fetchImpl: async () => {
      const idx = ++calls;
      if (idx % 3 === 0) throw new Error("network err");
      return {
        ok: true,
        json: async () => idx === 1 ? [{
          id: "c1",
          title: "Will the Fed cut rates in December?",
          slug: "fed-cut",
          closed: true,
          closedTime: "2026-12-16T20:00:00Z",
          volume: 100000,
          tags: [{ label: "Fed" }],
          markets: [{ id: "mc1", question: "Yes?", outcomes: '["Yes","No"]', outcomePrices: '["1","0"]' }],
        }] : [],
      };
    },
  });
  assert.ok(partial.totalTags > 0);
  assert.ok(partial.okCount > 0 && partial.failCount > 0);
  assert.equal(partial.okCount + partial.failCount, partial.totalTags);
  assert.equal(partial.events.length, 1);

  const logs = [];
  let written = null;
  const prevData = {
    version: SCHEMA_VERSION,
    updated: "2026-12-16T00:00:00.000Z",
    keepDays: 180,
    events: {},
    resolved: [{ id: "keep-r1", title: "Old resolved", cat: "美股與企業", url: "https://polymarket.com/event/old", resolvedAt: "2026-12-15", outcome: "是", hit: true }],
  };
  const res = await runHistoryMain({
    fetchActiveImpl: async () => ({
      events: [{ id: "a1", title: "Fed cut?", cat: "聯準會與利率", url: "https://polymarket.com/event/f", markets: [{ id: "m1", label: "Yes", yes: 0.6 }] }],
      okCount: 11, failCount: 0, totalTags: 11,
    }),
    fetchClosedImpl: async () => ({ events: [], okCount: 0, failCount: 11, totalTags: 11 }),
    readFileImpl: async () => JSON.stringify(prevData),
    writeFileImpl: async (_, content) => { written = JSON.parse(content); },
    now: "2026-12-17T01:00:00.000Z",
    log: msg => logs.push(msg),
  });
  assert.equal(res.updated, true, "已結算全失敗不應阻擋進行中快照");
  assert.ok(written?.events?.a1, "進行中快照應寫入");
  assert.equal(written?.resolved?.length, 1, "既有已結算回顧應保留");
  assert.ok(logs.some(m => /::warning::已結算事件分類全失敗（0\/11 成功，11 失敗）/.test(m)), "應輸出全失敗告警 log");
  assert.ok(logs.some(m => /已結算分類 0\/11 成功、11 失敗/.test(m)), "完成摘要應記錄成功/失敗分類數");
});

test("P3 修正：前端日期完整驗證、追蹤清單版本檢查降級、mxPolyOptId id 截斷 80 與後端一致", () => {
  // 1. 前端日期完整驗證（拒絕 2026-02-30、2026-13-01、2025-02-29）
  const pts = MX.mxPolyCleanPts([
    ["2026-02-30", 0.4],
    ["2026-13-01", 0.5],
    ["2025-02-29", 0.6],
    ["2026-12-16", 0.52],
    ["2026-12-17", 0.63],
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(pts)), [["2026-12-16", 0.52], ["2026-12-17", 0.63]]);

  // 2. 追蹤清單版本檢查降級（非 v: 1 一律降級回預設且不清除 localStorage）
  for (const badVer of ['{"v":2,"ids":["ev-1"],"threshold":0.2}', '{"ids":["ev-1"]}', '[{"v":1}]']) {
    const st = makeMemoryStorage({ "kline:polyWatch:v1": badVer, keepMe: "1" });
    const loaded = MX.mxPolyWatchLoad(st);
    assert.deepEqual(JSON.parse(JSON.stringify(loaded)), { v: 1, ids: [], threshold: 0.1 });
    assert.equal(st.getItem("kline:polyWatch:v1"), badVer, "降級時不得清除或覆寫原儲存鍵");
    assert.equal(st.getItem("keepMe"), "1");
  }

  // 3. mxPolyOptId id 截斷 80 與後端 resolveOptionId 一致
  const longId = "0x" + "a".repeat(95);
  const backId = resolveOptionId({ id: longId, label: "Yes" });
  const frontId = MX.mxPolyOptId({ id: longId, label: "Yes" });
  assert.equal(backId.length, 80);
  assert.equal(frontId, backId);

  const td = MX.mxPolyTrendData(
    { id: "ev-long", markets: [{ id: longId, label: "Yes", yes: 0.7 }] },
    { version: 2, events: { "ev-long": { options: { [backId]: { opt: "Yes", pts: [["2026-12-16", 0.5], ["2026-12-17", 0.7]] } } } } }
  );
  assert.equal(td.count, 2);
  assert.equal(td.lastVal, 0.7);
});
