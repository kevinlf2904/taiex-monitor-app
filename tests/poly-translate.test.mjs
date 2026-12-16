// 預測市場標題翻譯（D+A）單元測試：hash 快取命中／變更、數字日期檢查、方向與否定詞檢查、分批組裝、檢查不過不寫入（全 mock，不連外、不呼叫付費 API）
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BATCH_MIN,
  BATCH_MAX,
  DEFAULT_BATCH_SIZE,
  MIN_FETCH_COMPLETENESS,
  GLOSSARY,
  RESPONSE_SCHEMA,
  titleHash,
  chunkItems,
  selectPending,
  buildPrompt,
  parseResponse,
  checkNumbersAndDates,
  checkDirection,
  checkNegation,
  validateTranslation,
  fetchEvents,
  isFetchComplete,
  mergeCacheData,
  pushMergedCache,
  translateEvents,
  callGeminiBatch,
  main,
} from "../scripts/translate-poly.mjs";

test("titleHash：正規化空白且標題變更時 hash 改變", () => {
  const h1 = titleHash("Will Fed cut rates in October 2026?");
  const h2 = titleHash("  Will   Fed  cut rates in October 2026?  ");
  const h3 = titleHash("Will Fed cut rates in December 2026?");
  assert.equal(h1.length, 16);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test("chunkItems：預設分批落在 20–40 且正確切分", () => {
  assert.ok(DEFAULT_BATCH_SIZE >= BATCH_MIN && DEFAULT_BATCH_SIZE <= BATCH_MAX);
  const items = Array.from({ length: 65 }, (_, i) => ({ id: String(i), title: `Event ${i}` }));
  const batches = chunkItems(items);
  assert.deepEqual(batches.map(b => b.length), [30, 30, 5]);
});

test("selectPending：快取命中略過、新增／hash 變更／空譯文進待翻", () => {
  const t1 = "Fed Decision in October 2026?";
  const t2Old = "Bitcoin above $100,000 in 2026?";
  const t2New = "Bitcoin above $120,000 in 2026?";
  const cache = {
    updated: "2026-12-15T00:00:00Z",
    items: {
      "1": { id: "1", hash: titleHash(t1), zh: "聯準會 2026 年 10 月利率決議？", translated_at: "2026-12-15T00:00:00Z", model: "mock" },
      "2": { id: "2", hash: titleHash(t2Old), zh: "比特幣 2026 年高於 10 萬美元？", translated_at: "2026-12-15T00:00:00Z", model: "mock" },
      "4": { id: "4", hash: titleHash("Nvidia ETF?"), zh: "   ", translated_at: "2026-12-15T00:00:00Z", model: "mock" },
    },
  };
  const events = [
    { id: "1", title: t1 },
    { id: "2", title: t2New },
    { id: "3", title: "Trump tariffs on China?" },
    { id: "4", title: "Nvidia ETF?" },
  ];
  const { hit, pending } = selectPending(events, cache);
  assert.deepEqual(hit.map(x => x.id), ["1"]);
  assert.deepEqual(pending.map(x => x.id), ["2", "3", "4"]);
});

test("buildPrompt 與 RESPONSE_SCHEMA：包含詞彙表、禁止翻轉規則與嚴格 {id, zh} schema", () => {
  const prompt = buildPrompt([{ id: "e1", title: "Will Fed cut rates?" }]);
  for (const term of ["聯準會", "輝達", "比特幣", "川普", "ETF"]) {
    assert.ok(prompt.includes(term), `prompt 應包含詞彙表項目 ${term}`);
  }
  assert.match(prompt, /不可翻轉方向詞/);
  assert.match(prompt, /不可翻轉否定詞/);
  assert.ok(GLOSSARY.length >= 10);
  assert.equal(RESPONSE_SCHEMA.type, "ARRAY");
  assert.deepEqual(RESPONSE_SCHEMA.items.required, ["id", "zh"]);
});

test("checkNumbersAndDates：年份、數值、大數換算與月份一致性檢查", () => {
  // 通過案例
  assert.equal(checkNumbersAndDates("Fed Decision in October 2026?", "聯準會 2026 年 10 月利率決議？").ok, true);
  assert.equal(checkNumbersAndDates("Bitcoin above $100,000 in 2026?", "比特幣 2026 年突破 100,000 美元？").ok, true);
  assert.equal(checkNumbersAndDates("Bitcoin above $100,000 in 2026?", "比特幣 2026 年突破 10 萬美元？").ok, true);
  assert.equal(checkNumbersAndDates("Bitcoin above $100k in 2026?", "比特幣 2026 年高於 10 萬美元？").ok, true);
  assert.equal(checkNumbersAndDates("Will CPI be below 2.5% in March?", "3 月 CPI 會低於 2.5% 嗎？").ok, true);
  assert.equal(checkNumbersAndDates("Nvidia market cap above $5T?", "輝達市值會超過 5 兆美元嗎？").ok, true);
  assert.equal(checkNumbersAndDates("OpenAI raises $500M?", "OpenAI 募資 5 億美元？").ok, true);
  assert.equal(checkNumbersAndDates("Deal worth $250M?", "交易金額達 2.5 億美元？").ok, true);
  assert.equal(checkNumbersAndDates("Deal worth $500M?", "交易金額達 6 億美元？").ok, false);

  // 失敗案例：年份缺少或竄改
  assert.equal(checkNumbersAndDates("Fed Decision in October 2026?", "聯準會 10 月利率決議？").ok, false);
  assert.equal(checkNumbersAndDates("Fed Decision in October 2026?", "聯準會 2025 年 10 月利率決議？").ok, false);
  assert.equal(checkNumbersAndDates("Fed rate cut?", "聯準會 2026 年降息？").ok, false);
  // 失敗案例：數值竄改
  assert.equal(checkNumbersAndDates("Will Fed cut 25 bps?", "聯準會會降息 50 個基點嗎？").ok, false);
  assert.equal(checkNumbersAndDates("Bitcoin above $100,000?", "比特幣會突破 20 萬美元嗎？").ok, false);
  // 失敗案例：月份竄改
  assert.equal(checkNumbersAndDates("Fed Decision in October 2026?", "聯準會 2026 年 11 月利率決議？").ok, false);
});

test("checkDirection：above/below、rise/fall、reach/hit/gain/lose/record high/low 與雙向句檢查", () => {
  assert.equal(checkDirection("Bitcoin above $100,000?", "比特幣高於 100,000 美元？").ok, true);
  assert.equal(checkDirection("CPI below 2.5%?", "CPI 低於 2.5%？").ok, true);
  assert.equal(checkDirection("Will Fed cut rates?", "聯準會會降息嗎？").ok, true);
  assert.equal(checkDirection("Will Fed cut or hike rates?", "聯準會會降息還是升息？").ok, true);
  assert.equal(checkDirection("Will Bitcoin reach $150,000 in 2026?", "比特幣 2026 年會達到 150,000 美元嗎？").ok, true);
  assert.equal(checkDirection("Will S&P 500 hit a record high in 2026?", "標普 500 2026 年會創下新高嗎？").ok, true);
  assert.equal(checkDirection("Will oil rise or fall in 2026?", "油價 2026 年會上漲還是下跌？").ok, true);
  assert.equal(checkDirection("Will GDP gain 3% in 2026?", "2026 年 GDP 會成長 3% 嗎？").ok, true);
  assert.equal(checkDirection("Will Nvidia lose market share?", "輝達會流失市占率嗎？").ok, true);
  // P2-1：over/under 作介系詞（非後接數值/金額）不誤判方向
  assert.equal(checkDirection("Will the Fed cut rates over next 3 months?", "聯準會未來 3 個月會降息嗎？").ok, true);
  assert.equal(checkDirection("Will tech stocks rise under new CEO?", "新任執行長上任後科技股會上漲嗎？").ok, true);
  assert.equal(checkDirection("Bitcoin over $100,000?", "比特幣低於 100,000 美元？").ok, false);
  assert.equal(checkDirection("CPI under 2.5%?", "CPI 超過 2.5%？").ok, false);

  // 翻轉與對抗反例應擋下
  assert.equal(checkDirection("Bitcoin above $100,000?", "比特幣低於 100,000 美元？").ok, false);
  assert.equal(checkDirection("CPI below 2.5%?", "CPI 超過 2.5%？").ok, false);
  assert.equal(checkDirection("Will Fed cut rates?", "聯準會會升息嗎？").ok, false);
  assert.equal(checkDirection("Will Fed hike rates?", "聯準會會降息嗎？").ok, false);
  assert.equal(checkDirection("Will oil prices rise?", "油價會下跌嗎？").ok, false);
  // 反例：reach 誤譯低於
  assert.equal(checkDirection("Will Bitcoin reach $150,000?", "比特幣會低於 150,000 美元嗎？").ok, false);
  assert.equal(checkDirection("Will Apple hit $250?", "蘋果會跌破 250 美元嗎？").ok, false);
  assert.equal(checkDirection("Will S&P 500 hit a record high?", "標普 500 會創下新低嗎？").ok, false);
  assert.equal(checkDirection("Will oil hit a record low?", "油價會創下新高嗎？").ok, false);
  assert.equal(checkDirection("Will GDP increase 3%?", "GDP 會減少 3% 嗎？").ok, false);
  assert.equal(checkDirection("Will unemployment decrease?", "失業率會增加嗎？").ok, false);
  // 反例：rise or fall 遺失方向或順序對調
  assert.equal(checkDirection("Will oil rise or fall?", "油價會下跌嗎？").ok, false);
  assert.equal(checkDirection("Will oil rise or fall?", "油價會下跌還是上漲？").ok, false);
  assert.equal(checkDirection("Will Fed cut or hike rates?", "聯準會會升息還是降息？").ok, false);
});

test("checkNegation：won't / not / no 等否定詞作用範圍檢查（不可含糊或遺失）", () => {
  assert.equal(checkNegation("Fed won't cut rates in 2026?", "聯準會 2026 年不會降息？").ok, true);
  assert.equal(checkNegation("Will US not enter recession in 2026?", "美國 2026 年未陷入經濟衰退？").ok, true);
  assert.equal(checkNegation("No rate cut in October?", "10 月沒有降息？").ok, true);

  // 否定遺失應擋下
  assert.equal(checkNegation("Fed won't cut rates in 2026?", "聯準會 2026 年會降息？").ok, false);
  assert.equal(checkNegation("Will US not enter recession in 2026?", "美國 2026 年會陷入經濟衰退？").ok, false);
  assert.equal(checkNegation("No rate cut in October?", "10 月會降息？").ok, false);
  // 反例：not cut 誤譯含「不確定」「不得不」或跨句尾「？不會。」
  assert.equal(checkNegation("Will Fed not cut rates?", "聯準會會降息嗎？不確定。").ok, false);
  assert.equal(checkNegation("Will Fed not cut rates?", "聯準會會降息，不確定是否影響市場？").ok, false);
  assert.equal(checkNegation("Will Fed not cut rates?", "聯準會不得不降息嗎？").ok, false);
  assert.equal(checkNegation("Will Fed not cut rates?", "聯準會會降息嗎？不會。").ok, false);
  // 對抗案例：否定詞後須出現對應核心動作詞（不會影響降息、市場不看好不算；作用範圍不明拒絕寫入）
  assert.equal(checkNegation("Will Fed not cut rates?", "聯準會不會影響降息嗎？").ok, false);
  assert.equal(checkNegation("Will Fed not cut rates?", "聯準會會降息，市場不看好").ok, false);
  assert.equal(checkNegation("Will Fed not cut rates?", "市場不看好聯準會降息").ok, false);
  assert.equal(checkNegation("Will Apple not foobar?", "蘋果不會怎樣？").ok, false);
  assert.equal(checkNegation("Bitcoin won't reach $150,000?", "比特幣不會達到 150,000 美元？").ok, true);
  assert.equal(checkNegation("Bitcoin won't reach $150,000?", "比特幣不會影響達到 150,000 美元？").ok, false);
  // not cut vs not/no change：不得以「維持不變」繞過 not cut，僅 not/no change 語意才對應維持不變／按兵不動
  assert.equal(checkNegation("Will Fed not cut rates?", "聯準會會降息，利率維持不變").ok, false);
  assert.equal(checkNegation("Will Fed not change rates?", "聯準會利率維持不變").ok, true);
  assert.equal(checkNegation("No rate change in October?", "10 月利率按兵不動？").ok, true);
  assert.equal(checkNegation("Will Fed not change rates?", "聯準會會改變利率？").ok, false);
  // P2-2：高頻動詞 IPO/be/remain/run 與放寬 between 上限（26 字元）
  assert.equal(checkNegation("SpaceX won't IPO in 2026?", "SpaceX 2026 年不會上市？").ok, true);
  assert.equal(checkNegation("SpaceX won't IPO in 2026?", "SpaceX 2026 年會上市？").ok, false);
  assert.equal(checkNegation("Trump won't be nominee?", "川普不會成為提名人？").ok, true);
  assert.equal(checkNegation("Powell will not remain Fed Chair?", "鮑爾不會留任聯準會主席？").ok, true);
  assert.equal(checkNegation("Trump won't run in 2028?", "川普 2028 年不會參選？").ok, true);
  assert.equal(checkNegation("Will Fed not cut rates in December 2026?", "聯準會不會在 2026 年 12 月 FOMC 會議上降息嗎？").ok, true);
  assert.equal(checkNegation("Will Fed not cut rates?", "聯準會不會在明年第一季或是第二季以及第三季與第四季的例行性利率決策會議上降息嗎？").ok, false);
});

test("validateTranslation：擋下純英文、空字串、HTML 注入", () => {
  assert.equal(validateTranslation("Fed Decision?", "Fed Decision?").ok, false);
  assert.equal(validateTranslation("Fed Decision?", "").ok, false);
  assert.equal(validateTranslation("Fed Decision?", '<img src=x onerror=alert(1)>聯準會決議').ok, false);
  assert.equal(validateTranslation("Fed Decision in October 2026?", "聯準會 2026 年 10 月利率決議？").ok, true);
});

test("translateEvents：完整管線 mock（快取命中不重翻、分批、檢查不過不寫入、舊 hash 失效不沿用）", async () => {
  const fixedNow = "2026-12-16T00:00:00.000Z";
  const cache = {
    updated: "2026-12-15T00:00:00.000Z",
    items: {
      "cached-1": { id: "cached-1", hash: titleHash("Cached Fed event 2026?"), zh: "快取聯準會 2026 年事件？", translated_at: "2026-12-15T00:00:00.000Z", model: "gemini-mock" },
      "changed-fail": { id: "changed-fail", hash: titleHash("Old title 2025?"), zh: "舊譯文 2025？", translated_at: "2026-12-15T00:00:00.000Z", model: "gemini-mock" },
    },
  };
  const events = [
    { id: "cached-1", title: "Cached Fed event 2026?" },
    { id: "ok-1", title: "Bitcoin above $100,000 in 2026?" },
    { id: "bad-dir", title: "CPI below 2.5% in October?" },
    { id: "bad-neg", title: "Fed won't cut rates in 2026?" },
    { id: "changed-fail", title: "Nvidia above $200 in 2026?" },
  ];
  const seenBatches = [];
  const { data, stats } = await translateEvents(events, cache, {
    batchSize: 2,
    now: fixedNow,
    translateBatch: async batch => {
      seenBatches.push(batch.map(x => x.id));
      const replies = {
        "ok-1": "比特幣 2026 年高於 100,000 美元？",
        "bad-dir": "10 月 CPI 高於 2.5%？", // 方向翻轉
        "bad-neg": "聯準會 2026 年會降息？", // 否定詞遺失
        "changed-fail": "輝達 2025 年高於 200 美元？", // 年份錯誤
      };
      return {
        model: "gemini-3.5-flash-lite",
        rows: batch.map(x => ({ id: x.id, zh: replies[x.id] })),
      };
    },
  });

  // cached-1 不送翻，其餘 4 筆依 batchSize=2 拆成 2 批
  assert.deepEqual(seenBatches, [["ok-1", "bad-dir"], ["bad-neg", "changed-fail"]]);
  assert.equal(stats.hit, 1);
  assert.equal(stats.pending, 4);
  assert.equal(stats.batches, 2);
  assert.equal(stats.translated, 1);
  assert.equal(stats.rejected, 3);

  // 通過檢查的寫入完整欄位（含 source_title）
  assert.deepEqual(data.items["ok-1"], {
    id: "ok-1",
    hash: titleHash("Bitcoin above $100,000 in 2026?"),
    source_title: "Bitcoin above $100,000 in 2026?",
    zh: "比特幣 2026 年高於 100,000 美元？",
    translated_at: fixedNow,
    model: "gemini-3.5-flash-lite",
  });
  // 快取命中保留並補齊 source_title
  assert.equal(data.items["cached-1"].zh, "快取聯準會 2026 年事件？");
  assert.equal(data.items["cached-1"].source_title, "Cached Fed event 2026?");
  // 檢查不過的皆不寫入（含 hash 變更後翻譯失敗者，不得沿用舊譯文）
  assert.equal(data.items["bad-dir"], undefined);
  assert.equal(data.items["bad-neg"], undefined);
  assert.equal(data.items["changed-fail"], undefined);
});

test("callGeminiBatch 與 parseResponse：使用 mock geminiJSON 傳入 responseSchema 並解析 JSON", async () => {
  let gotExtra = null;
  const res = await callGeminiBatch([{ id: "a1", title: "Fed rate cut?" }], "fake-key", {
    geminiJSONImpl: async (parts, key, deadline, extra) => {
      assert.equal(key, "fake-key");
      gotExtra = extra;
      return { text: '```json\n[{"id":"a1","zh":"聯準會降息？"}]\n```', model: "gemini-mock" };
    },
  });
  assert.deepEqual(gotExtra.responseSchema, RESPONSE_SCHEMA);
  assert.equal(res.model, "gemini-mock");
  assert.deepEqual(res.rows, [{ id: "a1", zh: "聯準會降息？" }]);
  assert.deepEqual(parseResponse("invalid json"), []);
});

test("fetchEvents 與完整性門檻：回傳成功／失敗數，低於門檻不寫入保留舊資料", async () => {
  let calls = 0;
  const res = await fetchEvents({
    fetchImpl: async () => {
      calls++;
      if (calls <= 4) return { ok: false, status: 503 };
      return { ok: true, json: async () => [] };
    },
  });
  assert.equal(res.failCount, 4);
  assert.equal(res.okCount, res.totalTags - 4);
  assert.equal(isFetchComplete(res, MIN_FETCH_COMPLETENESS), false);

  let wrote = false;
  const mainRes = await main({
    env: { GEMINI_API_KEY: "fake-key" },
    fetchEventsImpl: async () => ({
      events: [{ id: "e1", title: "Fed cut?" }],
      okCount: 5,
      failCount: 6,
      totalTags: 11,
    }),
    readFileImpl: async () => JSON.stringify({ updated: "2026-12-15T00:00:00Z", items: {} }),
    writeFileImpl: async () => { wrote = true; },
    log: () => {},
  });
  assert.equal(mainRes.updated, false);
  assert.equal(mainRes.reason, "incomplete_fetch");
  assert.equal(wrote, false);
});

test("mergeCacheData：合併遠端與本機紀錄，保留新增與較新譯文", () => {
  const remote = {
    updated: "2026-12-16T01:00:00Z",
    items: {
      "r-only": { id: "r-only", source_title: "Remote only", zh: "遠端新增", translated_at: "2026-12-16T01:00:00Z" },
      "both": { id: "both", source_title: "Both", zh: "遠端較新", translated_at: "2026-12-16T02:00:00Z" },
      "local-newer": { id: "local-newer", source_title: "LN", zh: "舊版", translated_at: "2026-12-15T00:00:00Z" },
    },
  };
  const local = {
    updated: "2026-12-16T00:30:00Z",
    items: {
      "l-only": { id: "l-only", source_title: "Local only", zh: "本機新增", translated_at: "2026-12-16T00:30:00Z" },
      "both": { id: "both", source_title: "Both", zh: "本機較舊", translated_at: "2026-12-16T00:30:00Z" },
      "local-newer": { id: "local-newer", source_title: "LN", zh: "本機較新", translated_at: "2026-12-16T00:30:00Z" },
    },
  };
  const merged = mergeCacheData(remote, local);
  assert.equal(merged.items["r-only"].zh, "遠端新增");
  assert.equal(merged.items["l-only"].zh, "本機新增");
  assert.equal(merged.items["both"].zh, "遠端較新");
  assert.equal(merged.items["local-newer"].zh, "本機較新");

  // 套用 30 天保留期與 MAX_ITEMS 修剪（避免只增不減）
  const pruned = mergeCacheData(
    {
      updated: "2026-12-16T00:00:00Z",
      items: {
        "expired": { id: "expired", zh: "超過30天", translated_at: "2026-11-10T00:00:00Z" },
        "keep-old": { id: "keep-old", zh: "30天內較舊", translated_at: "2026-12-01T00:00:00Z" },
      },
    },
    {
      updated: "2026-12-16T01:00:00Z",
      items: {
        "keep-mid": { id: "keep-mid", zh: "30天內居中", translated_at: "2026-12-10T00:00:00Z" },
        "keep-new": { id: "keep-new", zh: "最新", translated_at: "2026-12-16T01:00:00Z" },
      },
    },
    { now: "2026-12-16T01:00:00Z", keepDays: 30, maxItems: 2 }
  );
  assert.deepEqual(Object.keys(pruned.items), ["keep-new", "keep-mid"]);
});

test("pushMergedCache：雙排程交錯寫回整合測試（fetch→commit→遠端再更新→重試合併→push 保留雙方新增）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "poly-race-"));
  try {
    const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const remote = join(dir, "remote.git");
    const workA = join(dir, "workA");
    const workB = join(dir, "workB");
    git(dir, "init", "-q", "--bare", "-b", "main", remote);
    git(dir, "clone", "-q", remote, workA);
    git(dir, "clone", "-q", remote, workB);
    for (const w of [workA, workB]) {
      git(w, "config", "user.name", "t");
      git(w, "config", "user.email", "t@example.com");
      git(w, "checkout", "-q", "-b", "main");
    }

    const relPath = "learner/data/poly-zh.json";
    mkdirSync(join(workA, "learner/data"), { recursive: true });
    const baseData = {
      updated: "2026-12-16T00:00:00Z",
      items: {
        "base": { id: "base", source_title: "Base?", zh: "基礎？", translated_at: "2026-12-16T00:00:00Z" },
      },
    };
    writeFileSync(join(workA, relPath), JSON.stringify(baseData, null, 2) + "\n");
    git(workA, "add", relPath);
    git(workA, "commit", "-qm", "init");
    git(workA, "push", "-q", "origin", "main");
    git(workB, "pull", "-q", "origin", "main");

    // 排程 A 產出本機新增 a-new（以及較舊時間的 shared）
    const localA = {
      updated: "2026-12-16T01:00:00Z",
      items: {
        ...baseData.items,
        "a-new": { id: "a-new", source_title: "A new?", zh: "排程 A 新增？", translated_at: "2026-12-16T01:00:00Z" },
        "shared": { id: "shared", source_title: "Shared?", zh: "A 舊版", translated_at: "2026-12-16T01:00:00Z" },
      },
    };
    writeFileSync(join(workA, relPath), JSON.stringify(localA, null, 2) + "\n");

    let remoteUpdated = false;
    const res = await pushMergedCache({
      cwd: workA,
      branch: "main",
      relPath,
      sleepImpl: async () => {},
      log: () => {},
      onBeforePush: async ({ attempt }) => {
        if (attempt !== 1 || remoteUpdated) return;
        remoteUpdated = true;
        // 模擬排程 A 已 fetch→commit 後，排程 B 搶先寫回遠端 main（新增 b-new 與較新的 shared）
        const bData = {
          updated: "2026-12-16T02:00:00Z",
          items: {
            ...baseData.items,
            "b-new": { id: "b-new", source_title: "B new?", zh: "排程 B 新增？", translated_at: "2026-12-16T02:00:00Z" },
            "shared": { id: "shared", source_title: "Shared?", zh: "B 較新", translated_at: "2026-12-16T02:00:00Z" },
          },
        };
        writeFileSync(join(workB, relPath), JSON.stringify(bData, null, 2) + "\n");
        git(workB, "add", relPath);
        git(workB, "commit", "-qm", "B update [skip ci]");
        git(workB, "push", "-q", "origin", "main");
      },
    });

    assert.equal(res.pushed, true);
    assert.equal(res.attempts, 2);
    const finalRemote = JSON.parse(git(remote, "show", `main:${relPath}`));
    assert.equal(finalRemote.items["base"].zh, "基礎？");
    assert.equal(finalRemote.items["a-new"].zh, "排程 A 新增？");
    assert.equal(finalRemote.items["b-new"].zh, "排程 B 新增？");
    assert.equal(finalRemote.items["shared"].zh, "B 較新");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pushMergedCache：readRemote fail-closed（區分遠端檔不存在 vs JSON 損壞／git 失敗）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "poly-failclosed-"));
  try {
    const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const remote = join(dir, "remote.git");
    const work = join(dir, "work");
    git(dir, "init", "-q", "--bare", "-b", "main", remote);
    git(dir, "clone", "-q", remote, work);
    git(work, "config", "user.name", "t");
    git(work, "config", "user.email", "t@example.com");
    git(work, "checkout", "-q", "-b", "main");
    writeFileSync(join(work, "README.md"), "init\n");
    git(work, "add", "README.md");
    git(work, "commit", "-qm", "init");
    git(work, "push", "-q", "origin", "main");

    const relPath = "learner/data/poly-zh.json";
    mkdirSync(join(work, "learner/data"), { recursive: true });
    const localData = {
      updated: "2026-12-16T01:00:00Z",
      items: { "a1": { id: "a1", source_title: "A1?", zh: "甲一？", translated_at: "2026-12-16T01:00:00Z" } },
    };

    // 1. 遠端檔不存在：可正常初始化並推送
    writeFileSync(join(work, relPath), JSON.stringify(localData, null, 2) + "\n");
    const initRes = await pushMergedCache({ cwd: work, branch: "main", relPath, sleepImpl: async () => {}, log: () => {} });
    assert.equal(initRes.pushed, true);
    assert.equal(JSON.parse(git(remote, "show", `main:${relPath}`)).items["a1"].zh, "甲一？");

    // 2. 遠端 JSON 損壞：停止寫回不 push，遠端內容保持原樣
    const workBad = join(dir, "workBad");
    git(dir, "clone", "-q", remote, workBad);
    git(workBad, "config", "user.name", "t");
    git(workBad, "config", "user.email", "t@example.com");
    writeFileSync(join(workBad, relPath), "{broken json");
    git(workBad, "add", relPath);
    git(workBad, "commit", "-qm", "corrupt remote");
    git(workBad, "push", "-q", "origin", "main");
    const headBeforeCorrupt = git(remote, "rev-parse", "main");

    writeFileSync(join(work, relPath), JSON.stringify({
      updated: "2026-12-16T02:00:00Z",
      items: { "a2": { id: "a2", source_title: "A2?", zh: "甲二？", translated_at: "2026-12-16T02:00:00Z" } },
    }, null, 2) + "\n");
    await assert.rejects(
      () => pushMergedCache({ cwd: work, branch: "main", relPath, sleepImpl: async () => {}, log: () => {} }),
      /JSON 損壞/
    );
    assert.equal(git(remote, "rev-parse", "main"), headBeforeCorrupt);
    assert.equal(git(remote, "show", `main:${relPath}`), "{broken json");

    // 3. git 讀取遠端失敗：停止寫回不 push
    await assert.rejects(
      () => pushMergedCache({
        cwd: work,
        branch: "main",
        relPath,
        sleepImpl: async () => {},
        log: () => {},
        execFileSyncImpl: (cmd, args, opts) => {
          if (args[0] === "ls-tree" || args[0] === "show") throw new Error("simulated git failure");
          return execFileSync(cmd, args, opts);
        },
      }),
      /simulated git failure/
    );
    assert.equal(git(remote, "rev-parse", "main"), headBeforeCorrupt);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pushMergedCache：readRemote schema 驗證（items CORRUPTED／[]／缺 items 停止寫回且遠端 HEAD 不變）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "poly-schema-"));
  try {
    const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const remote = join(dir, "remote.git");
    const work = join(dir, "work");
    const workBad = join(dir, "workBad");
    git(dir, "init", "-q", "--bare", "-b", "main", remote);
    git(dir, "clone", "-q", remote, work);
    git(work, "config", "user.name", "t");
    git(work, "config", "user.email", "t@example.com");
    git(work, "checkout", "-q", "-b", "main");
    writeFileSync(join(work, "README.md"), "init\n");
    git(work, "add", "README.md");
    git(work, "commit", "-qm", "init");
    git(work, "push", "-q", "origin", "main");

    git(dir, "clone", "-q", remote, workBad);
    git(workBad, "config", "user.name", "t");
    git(workBad, "config", "user.email", "t@example.com");

    const relPath = "learner/data/poly-zh.json";
    mkdirSync(join(work, "learner/data"), { recursive: true });
    mkdirSync(join(workBad, "learner/data"), { recursive: true });

    const cases = [
      { name: "items CORRUPTED", payload: { updated: "2026-12-16T01:00:00Z", items: "CORRUPTED" } },
      { name: "items []", payload: { updated: "2026-12-16T01:00:00Z", items: [] } },
      { name: "缺 items", payload: { updated: "2026-12-16T01:00:00Z" } },
    ];

    for (const c of cases) {
      git(workBad, "pull", "-q", "--ff-only", "origin", "main");
      writeFileSync(join(workBad, relPath), JSON.stringify(c.payload, null, 2) + "\n");
      git(workBad, "add", relPath);
      git(workBad, "commit", "-qm", `bad schema: ${c.name}`);
      git(workBad, "push", "-q", "origin", "main");
      const headBefore = git(remote, "rev-parse", "main");

      writeFileSync(join(work, relPath), JSON.stringify({
        updated: "2026-12-16T02:00:00Z",
        items: { "a2": { id: "a2", source_title: "A2?", zh: "甲二？", translated_at: "2026-12-16T02:00:00Z" } },
      }, null, 2) + "\n");

      await assert.rejects(
        () => pushMergedCache({ cwd: work, branch: "main", relPath, sleepImpl: async () => {}, log: () => {} }),
        /格式異常.*停止寫回/,
        `${c.name} 應拒絕寫回`
      );
      assert.equal(git(remote, "rev-parse", "main"), headBefore, `${c.name} 遠端 HEAD 應保持不變`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("main：全批次翻譯失敗時拒絕寫入並拋錯以觸發非零結束碼", async () => {
  let wrote = false;
  await assert.rejects(
    () => main({
      env: { GEMINI_API_KEY: "fake-key" },
      fetchEventsImpl: async () => ({
        events: [{ id: "e1", title: "Fed cut rates in 2026?" }],
        okCount: 11,
        failCount: 0,
        totalTags: 11,
      }),
      readFileImpl: async () => JSON.stringify({ updated: null, items: {} }),
      writeFileImpl: async () => { wrote = true; },
      translateBatchImpl: async () => { throw new Error("Gemini 503"); },
      log: () => {},
    }),
    /所有翻譯批次皆失敗/
  );
  assert.equal(wrote, false);
});

test("poly-translate.yml：has_cache 依 git status --porcelain 判斷", () => {
  const yml = readFileSync(new URL("../.github/workflows/poly-translate.yml", import.meta.url), "utf8");
  assert.match(yml, /git status --porcelain -- learner\/data\/poly-zh\.json/);
});
