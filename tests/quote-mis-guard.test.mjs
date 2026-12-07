// #454：週末／國定假日證交所 MIS 回傳系統測試報價（date 為休市日、週末、未來日期或格式無效）時，
// /api/quote 必須丟棄該筆 MIS 報價並退回備援來源（富果指數＋Yahoo）取得最近交易日收盤，避免覆蓋收盤價或與頂部 #mktChip 矛盾。
// 全部使用固定假資料與 mock fetch／Date.now，絕不連外、不呼叫付費 API。
import test from "node:test";
import assert from "node:assert/strict";
import handler, {
  isTwNonTradingDate,
  isMisNonTradingQuote,
  filterMisQuotes,
  quoteReset,
} from "../api/_lib/quote.js";
import { holLoad, holState } from "../api/_lib/calendar.js";

const at = (d, hm) => +new Date(`${d}T${hm}:00+08:00`);
const epochSec = (d, hm) => Math.floor(at(d, hm) / 1000);
const jsonRes = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => "" },
  json: async () => data,
});
const makeRes = () => {
  const headers = {};
  let statusCode = 200, body = null;
  return {
    setHeader(k, v) { headers[k] = v; },
    status(c) { statusCode = c; return this; },
    json(j) { body = j; return this; },
    get out() { return { statusCode, headers, body }; },
  };
};
const misItem = (code, { date = "20261204", time = "13:33:00", z = "40963", y = "42042", ex = "tse", n = "" } = {}) => ({
  c: code,
  ex,
  n: n || (code === "T00" ? "加權指數" : code === "O00" ? "櫃買指數" : `股${code}`),
  d: date,
  t: time,
  z: String(z),
  pz: String(z),
  y: String(y),
  o: String(z),
  h: String(z),
  l: String(z),
  v: code === "T00" || code === "O00" ? "" : "15000",
  a: "-",
  f: "-",
  b: "-",
  g: "-",
});
const fugleQuote = ({ date = "2026-12-04", lastPrice = 40963, previousClose = 42042, change = -1079, changePercent = -2.57, name = "加權指數" } = {}) => ({
  date,
  name,
  lastPrice,
  previousClose,
  openPrice: previousClose,
  highPrice: previousClose,
  lowPrice: lastPrice,
  change,
  changePercent,
  lastUpdated: at(date, "13:33") * 1000,
});
const yahooChart = ({ date = "2026-12-04", price = 40963, prev = 42042, vol = 25000000 } = {}) => ({
  chart: {
    result: [{
      meta: {
        regularMarketPrice: price,
        chartPreviousClose: prev,
        regularMarketTime: epochSec(date, "13:30"),
        regularMarketVolume: vol,
        exchangeTimezoneName: "Asia/Taipei",
        gmtoffset: 28800,
      },
      indicators: { quote: [{ open: [prev] }] },
    }],
  },
});

async function withEnv({ nowMs, fugleKey = "", fetchImpl }, fn) {
  const origFetch = globalThis.fetch;
  const origNow = Date.now;
  const origKey = process.env.FUGLE_API_KEY;
  quoteReset();
  Date.now = () => nowMs;
  if (fugleKey) process.env.FUGLE_API_KEY = fugleKey;
  else delete process.env.FUGLE_API_KEY;
  globalThis.fetch = async (url, init) => {
    const out = await fetchImpl(String(url), init);
    if (!out) throw new Error(`未預期外部請求：${url}`);
    return out;
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = origFetch;
    Date.now = origNow;
    if (origKey === undefined) delete process.env.FUGLE_API_KEY;
    else process.env.FUGLE_API_KEY = origKey;
    quoteReset();
  }
}

// 1. 冷啟動（休市日表還沒拿到、且抓取失敗）：週末仍靠星期擋下 MIS 測試報價（排在所有 holLoad 之前）
test("冷啟動且休市日表抓不到時：週日 2026-12-06 收到當日 MIS 測試報價仍會丟棄，改用富果指數回 12/04 收盤且不重試／不開斷路器", async () => {
  assert.equal(holState("2026-12-06"), "unknown", "前置：伺服器休市日表尚未載入");
  let misCalls = 0, fugleCalls = 0;
  await withEnv({
    nowMs: at("2026-12-06", "11:20"), // 週日
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("holidaySchedule")) return jsonRes({}, 503);
      if (url.includes("mis.twse.com.tw/stock/api/getStockInfo.jsp")) {
        misCalls++;
        return jsonRes({ msgArray: [misItem("T00", { date: "20261206", time: "11:19:00", z: "43032.48", y: "40963" })] });
      }
      if (url.includes("api.fugle.tw/marketdata/v1.0/stock/intraday/quote/IX0001")) {
        fugleCalls++;
        return jsonRes(fugleQuote({ date: "2026-12-04", lastPrice: 40963, previousClose: 42042, change: -1079, changePercent: -2.57 }));
      }
      return null;
    },
  }, async () => {
    const res = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, res);
    const { body } = res.out;
    assert.equal(body.ok, true);
    assert.equal(body.session, "closed");
    assert.equal(body.today, "2026-12-06");
    assert.equal(body.isFallback, true);
    assert.match(body.backup, /非交易日測試資料（2026-12-06）/);
    assert.equal(body.quotes.length, 1);
    assert.equal(body.quotes[0].code, "T00");
    assert.equal(body.quotes[0].price, 40963, "與頂部 #mktChip 富果收盤一致，不被 43,032.48 覆蓋");
    assert.equal(body.quotes[0].date, "2026-12-04");
    assert.equal(body.quotes[0].dataDate, "2026-12-04");
    assert.equal(misCalls, 1, "收到測試資料直接丟棄，不對 MIS 重試");
    assert.equal(fugleCalls, 1);

    // 確認沒有觸發 MIS 斷路器：清快取後查不同代號仍會正常查 MIS
    quoteReset();
    const res2 = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, res2);
    assert.equal(misCalls, 2, "斷路器未開啟");
    assert.equal(res2.out.body.quotes[0].date, "2026-12-04");
  });
});

// 1B. Codex P1：休市日表為 unknown（API 失敗或冷啟動逾時 > 1.5 秒）時，平日國定假日仍擋 MIS 當日測試報價，且正常交易日絕不誤殺
test("休市日表為 unknown（API 失敗／逾時）：平日國定假日以參考報價交叉確認休市並丟棄 MIS 測試報價；正常交易日不誤殺", async () => {
  assert.equal(holState("2026-12-25"), "unknown", "前置：HOL 尚未載入");

  // (a) 平日國定假日 2026-12-25 10:15（盤中時段），HOL API 503、有富果金鑰：
  //     交叉比對富果 T00（12/24 < 12/25）確認休市 → sess 轉 closed、丟棄假價、備援複用富果快取（總計只打 1 次富果）
  let fugleCalls = 0, yahoo2330Calls = 0;
  await withEnv({
    nowMs: at("2026-12-25", "10:15"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("holidaySchedule")) return jsonRes({}, 503);
      if (url.includes("mis.twse.com.tw")) {
        return jsonRes({
          msgArray: [
            misItem("T00", { date: "20261225", z: "44500", y: "41200" }),
            misItem("2330", { date: "20261225", z: "1250", y: "1050" }),
          ],
        });
      }
      if (url.includes("api.fugle.tw/marketdata/v1.0/stock/intraday/quote/IX0001")) {
        fugleCalls++;
        return jsonRes(fugleQuote({ date: "2026-12-24", lastPrice: 41200, previousClose: 41000, change: 200, changePercent: 0.49 }));
      }
      if (url.includes("query1.finance.yahoo.com") && url.includes("2330.TW")) {
        yahoo2330Calls++;
        return jsonRes(yahooChart({ date: "2026-12-24", price: 1050, prev: 1060 }));
      }
      return null;
    },
  }, async () => {
    const r1 = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, r1);
    assert.equal(r1.out.body.ok, true);
    assert.equal(r1.out.body.session, "closed", "交叉比對確認休市後，回應 session 轉為 closed");
    assert.equal(r1.out.body.isFallback, true);
    assert.match(r1.out.body.backup, /2026-12-25.*確認休市/);
    assert.equal(r1.out.body.quotes[0].price, 41200);
    assert.equal(r1.out.body.quotes[0].date, "2026-12-24");
    assert.equal(fugleCalls, 1, "交叉比對與備援共用富果 30 秒快取，只打 1 次");

    // 10 秒後查不同清單（T00,2330）：命中 unknownDayCache（closed）與 fugleIdx 快取，不重打富果
    Date.now = () => at("2026-12-25", "10:15") + 10000;
    const r2 = makeRes();
    await handler({ query: { codes: "T00,2330", src: "mis" } }, r2);
    assert.equal(r2.out.body.ok, true);
    assert.equal(r2.out.body.session, "closed");
    assert.deepEqual(r2.out.body.quotes.map(q => [q.code, q.date, q.price]), [["T00", "2026-12-24", 41200], ["2330", "2026-12-24", 1050]]);
    assert.equal(fugleCalls, 1);
    assert.equal(yahoo2330Calls, 1);
  });

  // (b) 平日國定假日 2026-12-25 15:00（盤後）、HOL API 冷啟動逾時（> 1.5 秒）、無富果金鑰、只查個股 2330：
  //     改用 Yahoo ^TWII 交叉比對（12/24 < 12/25）確認休市 → 丟棄 2330 假測試價並改用 Yahoo 2330.TW 12/24 收盤
  let slowHolTimer = null;
  await withEnv({
    nowMs: at("2026-12-25", "15:00"),
    fugleKey: "",
    fetchImpl: async url => {
      if (url.includes("holidaySchedule")) {
        await new Promise(r => { slowHolTimer = setTimeout(r, 1650); });
        return jsonRes({}, 503);
      }
      if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("2330", { date: "20261225", z: "1250", y: "1050" })] });
      if (url.includes("query1.finance.yahoo.com") && url.includes("%5ETWII")) return jsonRes(yahooChart({ date: "2026-12-24", price: 41200, prev: 41000 }));
      if (url.includes("query1.finance.yahoo.com") && url.includes("2330.TW")) return jsonRes(yahooChart({ date: "2026-12-24", price: 1050, prev: 1060 }));
      return null;
    },
  }, async () => {
    const r = makeRes();
    await handler({ query: { codes: "2330", src: "mis" } }, r);
    assert.equal(holState("2026-12-25"), "unknown", "holReady 1.5 秒逾時放行時仍為 unknown");
    assert.equal(r.out.body.ok, true);
    assert.equal(r.out.body.session, "closed");
    assert.equal(r.out.body.isFallback, true);
    assert.equal(r.out.body.quotes[0].code, "2330");
    assert.equal(r.out.body.quotes[0].price, 1050);
    assert.equal(r.out.body.quotes[0].date, "2026-12-24");
  });
  await new Promise(r => setTimeout(r, 250)); // 等慢速 holidaySchedule promise 收尾，不影響後續測試
  clearTimeout(slowHolTimer);

  // (c) 正常交易日（2026-12-04 盤中 10:30 與盤後 15:00），HOL 仍為 unknown：
  //     參考報價日期 === 2026-12-04 → 確認為交易日、照常採用 MIS（絕不誤殺），且當天快取不再重查富果
  let tradeFugleCalls = 0;
  await withEnv({
    nowMs: at("2026-12-04", "10:30"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("holidaySchedule")) return jsonRes({}, 503);
      if (url.includes("mis.twse.com.tw")) {
        return jsonRes({
          msgArray: [
            misItem("T00", { date: "20261204", z: "40963", y: "42042" }),
            misItem("2330", { date: "20261204", z: "1050", y: "1060" }),
          ],
        });
      }
      if (url.includes("api.fugle.tw/marketdata/v1.0/stock/intraday/quote/IX0001")) {
        tradeFugleCalls++;
        return jsonRes(fugleQuote({ date: "2026-12-04", lastPrice: 40963, previousClose: 42042 }));
      }
      return null; // 不該打 Yahoo
    },
  }, async () => {
    const r1 = makeRes(), r2 = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, r1);
    assert.equal(r1.out.body.ok, true);
    assert.equal(r1.out.body.source, "證交所 MIS");
    assert.equal(r1.out.body.isFallback, false);
    assert.equal(r1.out.body.quotes[0].price, 40963);
    assert.equal(tradeFugleCalls, 1);

    // 同日盤後 15:00 查其他代號：命中 unknownDayCache("trade")，0 次額外富果請求
    Date.now = () => at("2026-12-04", "15:00");
    await handler({ query: { codes: "2330", src: "mis" } }, r2);
    assert.equal(r2.out.body.ok, true);
    assert.equal(r2.out.body.source, "證交所 MIS");
    assert.equal(r2.out.body.isFallback, false);
    assert.equal(r2.out.body.quotes[0].price, 1050);
    assert.equal(tradeFugleCalls, 1, "已確認為交易日後，當天不再重複查詢富果");
  });

  // (d) 正常交易日盤後 15:00、無富果金鑰、HOL unknown：Yahoo ^TWII 回 12/04 → 保留 MIS 收盤
  await withEnv({
    nowMs: at("2026-12-04", "15:00"),
    fugleKey: "",
    fetchImpl: async url => {
      if (url.includes("holidaySchedule")) return jsonRes({}, 503);
      if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("T00", { date: "20261204", z: "40963", y: "42042" })] });
      if (url.includes("query1.finance.yahoo.com") && url.includes("%5ETWII")) return jsonRes(yahooChart({ date: "2026-12-04", price: 40963, prev: 42042 }));
      return null;
    },
  }, async () => {
    const r = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, r);
    assert.equal(r.out.body.ok, true);
    assert.equal(r.out.body.source, "證交所 MIS");
    assert.equal(r.out.body.isFallback, false);
  });

  // (e) 正常交易日開盤初期（無富果金鑰 09:15 < 09:30，或盤前 08:45）不提前比對、不誤殺；參考來源全故障時維持原狀並冷卻 60 秒
  for (const [label, hm, key] of [["盤前 08:45", "08:45", "mock-fugle-key"], ["無富果 09:15 避開 Yahoo 延遲", "09:15", ""]]) {
    await withEnv({
      nowMs: at("2026-12-04", hm),
      fugleKey: key,
      fetchImpl: async url => {
        if (url.includes("holidaySchedule")) return jsonRes({}, 503);
        if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("T00", { date: "20261204", z: "40963", y: "42042" })] });
        return null; // 不該打富果或 Yahoo
      },
    }, async () => {
      const r = makeRes();
      await handler({ query: { codes: "T00", src: "mis" } }, r);
      assert.equal(r.out.body.ok, true, label);
      assert.equal(r.out.body.source, "證交所 MIS", label);
    });
  }

  let refFails = 0;
  await withEnv({
    nowMs: at("2026-12-04", "15:00"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("holidaySchedule")) return jsonRes({}, 503);
      if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("T00", { date: "20261204", z: "40963", y: "42042" }), misItem("2330", { date: "20261204", z: "1050", y: "1060" })] });
      if (url.includes("api.fugle.tw") || url.includes("query1.finance.yahoo.com")) { refFails++; return jsonRes({}, 503); }
      return null;
    },
  }, async () => {
    const r1 = makeRes(), r2 = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, r1);
    assert.equal(r1.out.body.ok, true);
    assert.equal(r1.out.body.source, "證交所 MIS", "參考來源全失敗時不誤殺正常交易日 MIS");
    const failsAfterFirst = refFails;
    Date.now = () => at("2026-12-04", "15:00") + 10000;
    await handler({ query: { codes: "2330", src: "mis" } }, r2);
    assert.equal(r2.out.body.source, "證交所 MIS");
    assert.equal(refFails, failsAfterFirst, "參考來源失敗後 60 秒冷卻，不連打備援");
  });
});

// 2. 純函式邊界驗證
test("isTwNonTradingDate / isMisNonTradingQuote / filterMisQuotes：週末、國定假日、未來日期、無效與缺日期邊界", () => {
  const isHol = d => d === "2026-12-25" || d === "2026-10-09";
  assert.equal(isTwNonTradingDate("2026-12-05", { isHoliday: isHol }), true, "週六");
  assert.equal(isTwNonTradingDate("2026-12-06", { isHoliday: isHol }), true, "週日");
  assert.equal(isTwNonTradingDate("2026-12-25", { isHoliday: isHol }), true, "國定假日");
  assert.equal(isTwNonTradingDate("2026-12-04", { isHoliday: isHol }), false, "正常交易日");
  assert.equal(isTwNonTradingDate("2026-02-30", { isHoliday: isHol }), false, "不存在的日曆日期");
  assert.equal(isTwNonTradingDate(null, { isHoliday: isHol }), false);

  assert.equal(isMisNonTradingQuote({ code: "T00", date: "2026-12-06" }, { today: "2026-12-06", isHoliday: isHol }), true, "週日當日測試");
  assert.equal(isMisNonTradingQuote({ code: "T00", date: "2026-12-05" }, { today: "2026-12-07", isHoliday: isHol }), true, "週一開盤前殘留週六測試");
  assert.equal(isMisNonTradingQuote({ code: "T00", date: "2026-12-07" }, { today: "2026-12-06", isHoliday: isHol }), true, "週末預演未來交易日");
  assert.equal(isMisNonTradingQuote({ code: "T00", date: "2026-12-25" }, { today: "2026-12-25", isHoliday: isHol }), true, "國定假日當日測試");
  assert.equal(isMisNonTradingQuote({ code: "T00", date: "2026-12-25" }, { today: "2026-12-28", isHoliday: isHol }), true, "假日隔日開盤前殘留假日測試");
  assert.equal(isMisNonTradingQuote({ code: "T00", date: "2026-02-30" }, { today: "2026-12-04", isHoliday: isHol }), true, "非法日曆日期");
  assert.equal(isMisNonTradingQuote({ code: "T00", date: null }, { today: "2026-12-06", isHoliday: isHol }), true, "休市日缺日期不採用");
  assert.equal(isMisNonTradingQuote({ code: "T00", date: null }, { today: "2026-12-25", isHoliday: isHol }), true, "假日缺日期不採用");
  assert.equal(isMisNonTradingQuote({ code: "T00", date: null }, { today: "2026-12-04", isHoliday: isHol }), false, "正常交易日不誤殺缺日期");
  assert.equal(isMisNonTradingQuote({ code: "T00", date: "2026-12-04" }, { today: "2026-12-06", isHoliday: isHol }), false, "週末正常回週五收盤");
  assert.equal(isMisNonTradingQuote({ code: "T00", date: "2026-12-24" }, { today: "2026-12-25", isHoliday: isHol }), false, "假日正常回前一日收盤");

  const r = filterMisQuotes(
    ["T00", "2330", "O00", "9999"],
    [
      { code: "T00", date: "2026-12-06", price: 43032 },
      { code: "2330", date: "2026-12-06", price: 1200 },
      { code: "2330", date: "2026-12-04", price: 1050 },
      { code: "O00", date: "2026-12-04", price: 260 },
    ],
    { today: "2026-12-06", isHoliday: isHol }
  );
  assert.deepEqual(r.quotes.map(q => [q.code, q.date]), [["2330", "2026-12-04"], ["O00", "2026-12-04"]], "同代號有有效列就優先留有效列，9999 不進 rejected");
  assert.deepEqual(r.rejected, ["T00"]);
  assert.deepEqual(r.rejectedDates, ["2026-12-06"]);
});

// 3. 12 月載入明年休市表（自動補今年 12/25 行憲紀念日）與一般國定假日、開始交易日
test("平日國定假日（2026-12-25 行憲紀念日由 2027 表自動補入；2026-10-09 國慶補假）丟棄 MIS 測試報價；開始交易日正常採用", async () => {
  // 2026-12-25（週五）16:00（超過前面失敗的 10 分鐘冷卻）：證交所 12 月只回 2027 表，holReady + holFill 會補入 2026-12-25
  await withEnv({
    nowMs: at("2026-12-25", "16:00"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("holidaySchedule")) {
        return jsonRes([
          { Date: "1160101", Name: "開國紀念日", Description: "" },
          { Date: "1160104", Name: "國曆新年開始交易日", Description: "" },
        ]);
      }
      if (url.includes("mis.twse.com.tw")) {
        return jsonRes({ msgArray: [misItem("T00", { date: "20261225", z: "44500", y: "41200" })] });
      }
      if (url.includes("api.fugle.tw/marketdata/v1.0/stock/intraday/quote/IX0001")) {
        return jsonRes(fugleQuote({ date: "2026-12-24", lastPrice: 41200, previousClose: 41000, change: 200, changePercent: 0.49 }));
      }
      return null;
    },
  }, async () => {
    const res = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, res);
    assert.equal(res.out.body.ok, true);
    assert.equal(res.out.body.session, "closed");
    assert.equal(holState("2026-12-25"), "closed", "2027 表透過 holFill 補齊 2026-12-25");
    assert.equal(res.out.body.quotes[0].price, 41200);
    assert.equal(res.out.body.quotes[0].date, "2026-12-24");
    assert.match(res.out.body.backup, /非交易日測試資料（2026-12-25）/);
  });

  // 2026-10-09（週五國慶補假）：載入 2026 休市表
  assert.equal(holLoad([{ date: "2026-01-01", name: "開國紀念日" }, { date: "2026-10-09", name: "國慶補假" }], at("2026-10-09", "10:00")), true);
  await withEnv({
    nowMs: at("2026-10-09", "10:30"),
    fugleKey: "",
    fetchImpl: async url => {
      if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("T00", { date: "20261009", z: "39999", y: "38000" })] });
      if (url.includes("query1.finance.yahoo.com") && url.includes("%5ETWII")) return jsonRes(yahooChart({ date: "2026-10-08", price: 38000, prev: 37800 }));
      return null;
    },
  }, async () => {
    const res = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, res);
    assert.equal(res.out.body.ok, true);
    assert.equal(res.out.body.quotes[0].price, 38000);
    assert.equal(res.out.body.quotes[0].date, "2026-10-08");
    assert.match(res.out.body.source, /Yahoo Finance/);
  });

  // 2027-01-04（國曆新年開始交易日）：不是休市日，正常採用 MIS
  assert.equal(holLoad([
    { date: "2027-01-01", name: "開國紀念日", note: "" },
    { date: "2027-01-04", name: "國曆新年開始交易日", note: "" },
  ], at("2027-01-04", "10:00")), true);
  await withEnv({
    nowMs: at("2027-01-04", "10:00"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("T00", { date: "20270104", z: "41800", y: "41500" })] });
      return null; // 不該打富果或 Yahoo
    },
  }, async () => {
    const res = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, res);
    assert.equal(res.out.body.ok, true);
    assert.equal(res.out.body.session, "open");
    assert.equal(res.out.body.source, "證交所 MIS");
    assert.equal(res.out.body.isFallback, false);
    assert.equal(res.out.body.quotes[0].price, 41800);
    assert.equal(res.out.body.quotes[0].date, "2027-01-04");
  });
});

// 4. 跨年邊界（2027-01-01 元旦）：前一年最後交易日 2026-12-31 應保留，元旦當日測試應丟棄
test("跨年邊界（2027-01-01 元旦）：MIS 回 2026-12-31 正常保留；回 2027-01-01 測試資料則丟棄退回備援", async () => {
  assert.equal(holLoad([{ date: "2027-01-01", name: "開國紀念日", note: "" }], at("2027-01-01", "10:00")), true);
  await withEnv({
    nowMs: at("2027-01-01", "10:00"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("T00", { date: "20261231", z: "41500", y: "41200" })] });
      return null; // 正常收盤不應打備援
    },
  }, async () => {
    const res = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, res);
    assert.equal(res.out.body.ok, true);
    assert.equal(res.out.body.source, "證交所 MIS");
    assert.equal(res.out.body.isFallback, false);
    assert.equal(res.out.body.quotes[0].date, "2026-12-31");
  });

  await withEnv({
    nowMs: at("2027-01-01", "10:00"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("T00", { date: "20270101", z: "49999", y: "41500" })] });
      if (url.includes("api.fugle.tw/marketdata/v1.0/stock/intraday/quote/IX0001")) {
        return jsonRes(fugleQuote({ date: "2026-12-31", lastPrice: 41500, previousClose: 41200, change: 300, changePercent: 0.73 }));
      }
      return null;
    },
  }, async () => {
    const res = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, res);
    assert.equal(res.out.body.ok, true);
    assert.equal(res.out.body.isFallback, true);
    assert.equal(res.out.body.quotes[0].date, "2026-12-31");
    assert.equal(res.out.body.quotes[0].price, 41500);
  });
});

// 5. 週末正常回傳週五收盤 → 照常採用 MIS、零備援請求；週末收到未來交易日／缺日期／無效日期、週一開盤前殘留週末測試 → 丟棄退備援
test("週末正常週五收盤不打備援；未來預演日期、缺日期、非法日期與週一開盤前殘留測試均丟棄", async () => {
  assert.equal(holLoad([{ date: "2026-01-01", name: "開國紀念日" }], at("2026-12-06", "10:00")), true);

  // 週末 MIS 正常回 12/04 收盤 → 不觸發任何備援請求
  await withEnv({
    nowMs: at("2026-12-06", "10:00"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("T00", { date: "20261204", z: "40963", y: "42042" })] });
      return null; // 打到富果或 Yahoo 就失敗
    },
  }, async () => {
    const res = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, res);
    assert.equal(res.out.body.ok, true);
    assert.equal(res.out.body.source, "證交所 MIS");
    assert.equal(res.out.body.isFallback, false);
    assert.equal(res.out.body.backup, undefined);
    assert.equal(res.out.body.quotes[0].price, 40963);
    assert.equal(res.out.body.quotes[0].date, "2026-12-04");
  });

  // 週日收到下週一（未來預演）、缺日期、無效日曆日期；週一開盤前收到週日殘留
  for (const [label, nowMs, badDate] of [
    ["週六測試", at("2026-12-05", "11:00"), "20261205"],
    ["週日未來預演下週一", at("2026-12-06", "11:00"), "20261207"],
    ["週日缺日期", at("2026-12-06", "11:00"), ""],
    ["無效日曆日期", at("2026-12-06", "11:00"), "20260230"],
    ["週一開盤前殘留週日測試", at("2026-12-07", "08:15"), "20261206"],
  ]) {
    await withEnv({
      nowMs,
      fugleKey: "",
      fetchImpl: async url => {
        if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("T00", { date: badDate, z: "43032.48", y: "40963" })] });
        if (url.includes("query1.finance.yahoo.com") && url.includes("%5ETWII")) return jsonRes(yahooChart({ date: "2026-12-04", price: 40963, prev: 42042 }));
        return null;
      },
    }, async () => {
      const res = makeRes();
      await handler({ query: { codes: "T00", src: "mis" } }, res);
      assert.equal(res.out.body.ok, true, label);
      assert.equal(res.out.body.isFallback, true, label);
      assert.equal(res.out.body.quotes[0].date, "2026-12-04", label);
      assert.equal(res.out.body.quotes[0].price, 40963, label);
    });
  }
});

// 6. 部分測試資料（上市測試、上櫃有效收盤）：保留有效 MIS、只對被丟棄代號打備援、維持順序；備援失敗時絕不洩漏測試價
test("部分 MIS 測試資料：保留上櫃有效收盤、只補齊被丟棄的上市代號，且備援失敗時僅回有效收盤並將測試代號列入 missing", async () => {
  assert.equal(holLoad([{ date: "2026-01-01", name: "開國紀念日" }], at("2026-12-06", "12:00")), true);
  const askedBackup = [];
  await withEnv({
    nowMs: at("2026-12-06", "12:00"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("mis.twse.com.tw")) {
        return jsonRes({
          msgArray: [
            misItem("T00", { date: "20261206", z: "43032.48", y: "40963", ex: "tse" }),
            misItem("O00", { date: "20261204", z: "260.5", y: "265", ex: "otc" }),
            misItem("2330", { date: "20261206", z: "1250", y: "1050", ex: "tse" }),
            misItem("6488", { date: "20261204", z: "480", y: "485", ex: "otc" }),
          ],
        });
      }
      if (url.includes("api.fugle.tw/marketdata/v1.0/stock/intraday/quote/IX0001")) {
        askedBackup.push("T00");
        return jsonRes(fugleQuote({ date: "2026-12-04", lastPrice: 40963, previousClose: 42042 }));
      }
      if (url.includes("query1.finance.yahoo.com") && url.includes("2330.TW")) {
        askedBackup.push("2330");
        return jsonRes(yahooChart({ date: "2026-12-04", price: 1050, prev: 1060 }));
      }
      return null; // 不該向備援查 O00 或 6488
    },
  }, async () => {
    const res = makeRes();
    await handler({ query: { codes: "T00,O00,2330,6488", src: "mis" } }, res);
    const { body } = res.out;
    assert.equal(body.ok, true);
    assert.equal(body.isFallback, true);
    assert.equal(body.source, "證交所 MIS（部分備援：富果指數＋Yahoo）");
    assert.deepEqual(askedBackup.sort(), ["2330", "T00"], "只對被丟棄的代號查備援");
    assert.deepEqual(body.quotes.map(q => q.code), ["T00", "O00", "2330", "6488"], "維持請求順序");
    assert.deepEqual(body.quotes.map(q => q.date), ["2026-12-04", "2026-12-04", "2026-12-04", "2026-12-04"]);
    assert.deepEqual(body.quotes.map(q => q.price), [40963, 260.5, 1050, 480]);
    assert.equal(body.quotes.find(q => q.code === "O00").source, "證交所 MIS");
    assert.equal(body.quotes.find(q => q.code === "O00").isFallback, false);
    assert.equal(body.quotes.find(q => q.code === "T00").isFallback, true);
    assert.deepEqual(body.missing, []);
  });

  // 部分測試資料且備援全部失敗 → 保留有效 MIS 收盤，被丟棄代號進 missing，不洩漏測試假價
  await withEnv({
    nowMs: at("2026-12-06", "12:00"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("mis.twse.com.tw")) {
        return jsonRes({
          msgArray: [
            misItem("T00", { date: "20261206", z: "43032.48", y: "40963", ex: "tse" }),
            misItem("O00", { date: "20261204", z: "260.5", y: "265", ex: "otc" }),
          ],
        });
      }
      if (url.includes("api.fugle.tw") || url.includes("query1.finance.yahoo.com")) return jsonRes({}, 503);
      return null;
    },
  }, async () => {
    const res = makeRes();
    await handler({ query: { codes: "T00,O00", src: "mis" } }, res);
    const { body } = res.out;
    assert.equal(body.ok, true);
    assert.deepEqual(body.quotes.map(q => q.code), ["O00"]);
    assert.deepEqual(body.missing, ["T00"]);
    assert.equal(body.isFallback, false);
    assert.equal(body.backup, undefined);
  });
});

// 7. 非 src=mis 路徑（主來源失敗或無富果金鑰）、全來源失敗絕不洩漏測試價、休市日富果指數快取限流保護
test("非 src=mis 主來源失敗退 MIS 也擋測試報價；全來源失敗回 ok:false 不洩漏假價；休市日富果指數快取 30 秒內複用", async () => {
  assert.equal(holLoad([{ date: "2026-01-01", name: "開國紀念日" }], at("2026-12-06", "14:00")), true);

  // 非 src=mis：主來源富果 503 → MIS 週末測試被丟棄 → 備援（富果仍 503 → Yahoo ^TWII）
  await withEnv({
    nowMs: at("2026-12-06", "14:00"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("api.fugle.tw")) return jsonRes({}, 503);
      if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("T00", { date: "20261206", z: "43032.48", y: "40963" })] });
      if (url.includes("query1.finance.yahoo.com") && url.includes("%5ETWII")) return jsonRes(yahooChart({ date: "2026-12-04", price: 40963, prev: 42042 }));
      return null;
    },
  }, async () => {
    const res = makeRes();
    await handler({ query: { codes: "T00" } }, res);
    assert.equal(res.out.body.ok, true);
    assert.equal(res.out.body.quotes[0].price, 40963);
    assert.equal(res.out.body.quotes[0].date, "2026-12-04");
    assert.match(res.out.body.backup, /富果: HTTP 503/);
    assert.match(res.out.body.backup, /非交易日測試資料（2026-12-06）/);
  });

  // 全來源失敗（MIS 測試資料被丟棄且富果、Yahoo 均失敗）→ 回 ok:false，絕不回 43032.48
  await withEnv({
    nowMs: at("2026-12-06", "14:00"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("mis.twse.com.tw")) return jsonRes({ msgArray: [misItem("T00", { date: "20261206", z: "43032.48", y: "40963" })] });
      if (url.includes("api.fugle.tw") || url.includes("query1.finance.yahoo.com")) return jsonRes({}, 503);
      return null;
    },
  }, async () => {
    const res = makeRes();
    await handler({ query: { codes: "T00", src: "mis" } }, res);
    assert.equal(res.out.body.ok, false);
    assert.match(res.out.body.error, /非交易日測試資料（2026-12-06）/);
  });

  // 額度保護：休市日 30 秒內不同自選清單共用富果指數快取，不重複打 IX0001
  let fugleIdxCalls = 0;
  await withEnv({
    nowMs: at("2026-12-06", "14:00"),
    fugleKey: "mock-fugle-key",
    fetchImpl: async url => {
      if (url.includes("mis.twse.com.tw")) {
        return jsonRes({
          msgArray: [
            misItem("T00", { date: "20261206", z: "43032.48", y: "40963" }),
            misItem("2330", { date: "20261206", z: "1200", y: "1050" }),
            misItem("2317", { date: "20261206", z: "250", y: "210" }),
          ],
        });
      }
      if (url.includes("api.fugle.tw/marketdata/v1.0/stock/intraday/quote/IX0001")) {
        fugleIdxCalls++;
        return jsonRes(fugleQuote({ date: "2026-12-04", lastPrice: 40963, previousClose: 42042 }));
      }
      if (url.includes("2330.TW")) return jsonRes(yahooChart({ date: "2026-12-04", price: 1050, prev: 1060 }));
      if (url.includes("2317.TW")) return jsonRes(yahooChart({ date: "2026-12-04", price: 210, prev: 212 }));
      return null;
    },
  }, async () => {
    const r1 = makeRes(), r2 = makeRes();
    await handler({ query: { codes: "T00,2330", src: "mis" } }, r1);
    Date.now = () => at("2026-12-06", "14:00") + 15000; // 15 秒後、不同清單（miss handler cache，但 hit fugleIdx 30s 快取）
    await handler({ query: { codes: "T00,2317", src: "mis" } }, r2);
    assert.equal(r1.out.body.quotes[0].price, 40963);
    assert.equal(r2.out.body.quotes[0].price, 40963);
    assert.equal(fugleIdxCalls, 1, "休市日 30 秒內複用富果指數快取，避免重複消耗額度");
  });
});
