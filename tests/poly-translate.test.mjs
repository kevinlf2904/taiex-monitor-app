// 預測市場標題翻譯（D+A）單元測試：hash 快取命中／變更、數字日期檢查、方向與否定詞檢查、分批組裝、檢查不過不寫入（全 mock，不連外、不呼叫付費 API）
import test from "node:test";
import assert from "node:assert/strict";
import {
  BATCH_MIN,
  BATCH_MAX,
  DEFAULT_BATCH_SIZE,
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
  translateEvents,
  callGeminiBatch,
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

test("checkDirection：above/below、rise/fall、rate cut/hike 方向翻轉檢查", () => {
  assert.equal(checkDirection("Bitcoin above $100,000?", "比特幣高於 100,000 美元？").ok, true);
  assert.equal(checkDirection("CPI below 2.5%?", "CPI 低於 2.5%？").ok, true);
  assert.equal(checkDirection("Will Fed cut rates?", "聯準會會降息嗎？").ok, true);
  assert.equal(checkDirection("Will Fed cut or hike rates?", "聯準會會降息還是升息？").ok, true);

  // 翻轉應擋下
  assert.equal(checkDirection("Bitcoin above $100,000?", "比特幣低於 100,000 美元？").ok, false);
  assert.equal(checkDirection("CPI below 2.5%?", "CPI 超過 2.5%？").ok, false);
  assert.equal(checkDirection("Will Fed cut rates?", "聯準會會升息嗎？").ok, false);
  assert.equal(checkDirection("Will Fed hike rates?", "聯準會會降息嗎？").ok, false);
  assert.equal(checkDirection("Will oil prices rise?", "油價會下跌嗎？").ok, false);
});

test("checkNegation：won't / not / no 等否定詞不得譯成肯定", () => {
  assert.equal(checkNegation("Fed won't cut rates in 2026?", "聯準會 2026 年不會降息？").ok, true);
  assert.equal(checkNegation("Will US not enter recession in 2026?", "美國 2026 年未陷入經濟衰退？").ok, true);
  assert.equal(checkNegation("No rate cut in October?", "10 月沒有降息？").ok, true);

  // 否定遺失應擋下
  assert.equal(checkNegation("Fed won't cut rates in 2026?", "聯準會 2026 年會降息？").ok, false);
  assert.equal(checkNegation("Will US not enter recession in 2026?", "美國 2026 年會陷入經濟衰退？").ok, false);
  assert.equal(checkNegation("No rate cut in October?", "10 月會降息？").ok, false);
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

  // 通過檢查的寫入完整欄位
  assert.deepEqual(data.items["ok-1"], {
    id: "ok-1",
    hash: titleHash("Bitcoin above $100,000 in 2026?"),
    zh: "比特幣 2026 年高於 100,000 美元？",
    translated_at: fixedNow,
    model: "gemini-3.5-flash-lite",
  });
  // 快取命中保留
  assert.equal(data.items["cached-1"].zh, "快取聯準會 2026 年事件？");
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
