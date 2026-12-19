// CPU 治理 B（伺服器快取與 single-flight）單元與整合測試：
// 1. CDN 快取標頭驗證、SWR 建構／正規化與 bypass 檢查（api/_lib/_cdn.js）
// 2. singleFlightByKey、白名單 canSingleFlight、flightKey codes/Origin 隔離（api/_lib/_retry.js、api/[route].js）
// 3. 高頻 API 回應欄位裁剪（含美股新鮮度與期貨 d / vNa）（api/_lib/_trim.js）
// 4. dispatch / handler 整合測試（併發合併、CDN bypass 不補 public、錯誤回應 no-store、真實 quote handler）
// 5. Middleware 與高頻路由標頭檢查
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { validateCdnCacheHeader, normalizeCdnCacheHeader, stripPublicCacheHeader, hasCdnBypassHeader, cdnCacheHeader, CDN_NO_STORE } from "../api/_lib/_cdn.js";
import { singleFlightByKey } from "../api/_lib/_retry.js";
import { trimQuoteItem, trimFuturesBar } from "../api/_lib/_trim.js";
import handler, { dispatch, flightKey, canSingleFlight, SINGLE_FLIGHT_ROUTES } from "../api/[route].js";
import { quoteReset } from "../api/_lib/quote.js";

// 這裡的 dispatch／handler 整合測試模擬沒帶 X-KL-Client 的請求，測的是快取與 single-flight，不是用戶端版本門檻（門檻在 tests/client-gate.test.mjs）：
// 整個檔案關掉門檻（clientGate 每次請求才讀環境變數），跑完還原
const savedClientGate = process.env.KL_CLIENT_GATE;
process.env.KL_CLIENT_GATE = "0";
after(() => { if (savedClientGate === undefined) delete process.env.KL_CLIENT_GATE; else process.env.KL_CLIENT_GATE = savedClientGate; });

function mockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: undefined,
    kind: null,
    setHeader(k, v) { headers[String(k)] = v; return this; },
    getHeader(k) {
      const lk = String(k).toLowerCase();
      for (const [hk, hv] of Object.entries(headers)) if (hk.toLowerCase() === lk) return hv;
      return undefined;
    },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.kind = "json"; this.body = b; return this; },
    send(b) { this.kind = "send"; this.body = b; return this; },
    end(b) { this.kind = "end"; this.body = b; return this; },
  };
}

test("CDN 快取標頭驗證：s-maxage 與 SWR 判斷正確", () => {
  const ok = validateCdnCacheHeader("s-maxage=5, stale-while-revalidate=15", { requireSwr: true });
  assert.equal(ok.cacheable, true);
  assert.equal(ok.sMaxAge, 5);
  assert.equal(ok.swr, 15);
  assert.deepEqual(ok.issues, []);

  const noSwr = validateCdnCacheHeader("s-maxage=30", { requireSwr: true });
  assert.equal(noSwr.cacheable, true);
  assert.ok(noSwr.issues.includes("missing_swr"));

  const priv = validateCdnCacheHeader("private, s-maxage=60, stale-while-revalidate=120");
  assert.equal(priv.cacheable, false);
  assert.ok(priv.issues.includes("private_blocks_cdn"));

  const ns = validateCdnCacheHeader("no-store, max-age=0");
  assert.equal(ns.cacheable, false);
  assert.equal(ns.noStore, true);

  const empty = validateCdnCacheHeader("");
  assert.equal(empty.cacheable, false);
  assert.ok(empty.issues.includes("missing_cache_control"));
});

test("CDN 快取標頭建構與正規化：統一 public + SWR，no-store / private 維持原樣", () => {
  assert.equal(cdnCacheHeader(15, 60), "public, s-maxage=15, stale-while-revalidate=60");
  assert.equal(cdnCacheHeader(5), "public, s-maxage=5, stale-while-revalidate=10");
  assert.equal(cdnCacheHeader(0), CDN_NO_STORE);
  assert.equal(normalizeCdnCacheHeader("s-maxage=5, stale-while-revalidate=15"), "public, s-maxage=5, stale-while-revalidate=15");
  assert.equal(normalizeCdnCacheHeader("public, s-maxage=60, stale-while-revalidate=180"), "public, s-maxage=60, stale-while-revalidate=180");
  assert.equal(normalizeCdnCacheHeader("no-store"), "no-store");
  assert.equal(normalizeCdnCacheHeader("private, max-age=10"), "private, max-age=10");
  assert.equal(stripPublicCacheHeader("public, s-maxage=30, stale-while-revalidate=60"), "s-maxage=30, stale-while-revalidate=60");
  assert.equal(stripPublicCacheHeader("s-maxage=30, PUBLIC, stale-while-revalidate=60"), "s-maxage=30, stale-while-revalidate=60");
  assert.equal(stripPublicCacheHeader("s-maxage=30, stale-while-revalidate=60"), "s-maxage=30, stale-while-revalidate=60");
});

test("CDN 繞過標頭偵測：Set-Cookie 與 Vary:*（含複合與陣列）會被標記", () => {
  assert.equal(hasCdnBypassHeader({ "Content-Type": "application/json" }), false);
  assert.equal(hasCdnBypassHeader({ "Set-Cookie": "sid=abc" }), true);
  assert.equal(hasCdnBypassHeader({ "Set-Cookie": ["a=1"] }), true);
  assert.equal(hasCdnBypassHeader({ "Set-Cookie": "" }), false);
  assert.equal(hasCdnBypassHeader({ Vary: "*" }), true);
  assert.equal(hasCdnBypassHeader({ Vary: "Accept-Encoding, *" }), true);
  assert.equal(hasCdnBypassHeader([["Vary", "*"]]), true);
  assert.equal(hasCdnBypassHeader({ Vary: "Accept-Encoding" }), false);
});

test("singleFlightByKey：同 key 併發只打一次上游，不同 key 並行，完成與失敗後皆清除", async () => {
  let calls = 0;
  const gates = new Map();
  const sf = singleFlightByKey((key) => {
    calls++;
    const n = calls;
    return new Promise((resolve, reject) => {
      gates.set(key + ":" + n, { resolve, reject });
    });
  });

  const p1 = Promise.all([sf("quote:2330"), sf("quote:2330"), sf("quote:2330"), sf("quote:2330"), sf("quote:2330")]);
  const p2 = sf("quote:2317");
  await Promise.resolve();
  assert.equal(calls, 2, "同 key 併發只打一次，不同 key 獨立執行");

  gates.get("quote:2330:1").resolve({ ok: true, code: "2330" });
  gates.get("quote:2317:2").resolve({ ok: true, code: "2317" });
  const r1 = await p1;
  const r2 = await p2;
  assert.equal(r1.length, 5);
  assert.ok(r1.every(x => x.code === "2330"));
  assert.equal(r2.code, "2317");

  const p3 = sf("quote:2330");
  await Promise.resolve();
  assert.equal(calls, 3);
  gates.get("quote:2330:3").reject(new Error("upstream boom"));
  await assert.rejects(p3, /upstream boom/);

  const p4 = sf("quote:2330");
  await Promise.resolve();
  assert.equal(calls, 4);
  gates.get("quote:2330:4").resolve({ ok: true, recovered: true });
  assert.deepEqual(await p4, { ok: true, recovered: true });
});

test("路由 single-flight：白名單、請求隔離與 flightKey codes 順序/大小寫/Origin 正規化", () => {
  // 參數順序與同序 codes 空白／去重／大小寫正規化（僅 quote 轉大寫；反向順序不合併）
  assert.equal(
    flightKey("quote", { src: "mis", codes: "2330,2317" }),
    flightKey("quote", { codes: "2330, 2317,2330", src: "mis" }),
  );
  assert.notEqual(
    flightKey("quote", { src: "mis", codes: "2330,2317" }),
    flightKey("quote", { src: "mis", codes: "2317,2330" }),
  );
  assert.equal(
    flightKey("quote", { codes: "t00,2330" }),
    flightKey("quote", { codes: "T00,2330" }),
  );
  assert.notEqual(
    flightKey("hot", { market: "tw", type: "rows", codes: "all" }),
    flightKey("hot", { market: "tw", type: "rows", codes: "ALL" }),
  );
  assert.equal(flightKey("market", {}), "market");

  // Origin / Host 隔離納入 key
  const kA = flightKey("quote", { codes: "2330" }, { origin: "https://a.example", host: "kline.example" });
  const kB = flightKey("quote", { codes: "2330" }, { origin: "https://b.example", host: "kline.example" });
  const kC = flightKey("quote", { codes: "2330" }, { Origin: "HTTPS://A.EXAMPLE", Host: "KLINE.EXAMPLE" });
  assert.notEqual(kA, kB);
  assert.equal(kA, kC);

  // 白名單僅允許高頻公開 GET 路由
  for (const r of ["quote", "futures", "market", "hot", "intraday", "mktstats", "usmarket", "global", "flow", "screen", "tpexinsti"]) {
    assert.equal(SINGLE_FLIGHT_ROUTES.has(r), true, `${r} 應在白名單內`);
    assert.equal(canSingleFlight(r, { method: "GET", query: {} }), true, `${r} GET 應允許 single-flight`);
  }
  for (const r of ["sync", "status", "podcast", "chat", "chart-read", "import", "confai", "kline", "daily"]) {
    assert.equal(SINGLE_FLIGHT_ROUTES.has(r), false, `${r} 不應在白名單內`);
    assert.equal(canSingleFlight(r, { method: "GET", query: {} }), false, `${r} 不得合併`);
  }
  assert.equal(canSingleFlight("quote", { method: "POST", query: {} }), false);
  assert.equal(canSingleFlight("quote", { method: "GET", query: { codes: "2330" }, headers: { authorization: "Bearer x" } }), false);
  assert.equal(canSingleFlight("quote", { method: "GET", query: { codes: "2330" }, headers: { cookie: "sid=1" } }), false);
  assert.equal(canSingleFlight("quote", { method: "GET", query: { codes: "2330" }, headers: { "x-api-key": "k" } }), false);
});

test("回應欄位裁剪：保留美股新鮮度欄位與期貨 d / vNa，移除內部與無效欄位", () => {
  const q = trimQuoteItem({
    code: "AAPL", name: "蘋果", market: "NASDAQ", currency: "USD",
    price: 230.5, prev: 228.0, open: 229.0, high: 231.0, low: 228.5, vol: 50000000,
    chg: 2.5, chgPct: 1.1, time: "16:00:00", date: "2026-12-15",
    dataDate: "2026-12-15", sourceTime: "16:00:00",
    sourceTimeTW: "05:00:00", sourceDateTW: "2026-12-16",
    epochMs: 1765832400000, tz: "EST",
    fetchedAt: "2026-12-16T02:00:00.000Z", source: "Yahoo Finance", updateMode: "after_close",
    dataStatus: "confirmed", isStale: false, expectedDate: "2026-12-15", holiday: null,
    isFallback: false, bids: [], asks: [], estimated: false, us: true,
    session: { state: "closed", subState: "closed", tz: "EST", open: "09:30", close: "16:00" },
    ext: { label: "盤後", price: 231.2, chg: 0.7, chgPct: 0.3, time: "17:30" },
    delayed: undefined, _src: "internal", _fb: true, rawMeta: { huge: "blob" },
  });
  assert.equal(q.code, "AAPL");
  assert.equal(q.dataStatus, "confirmed");
  assert.equal(q.isStale, false);
  assert.equal(q.epochMs, 1765832400000);
  assert.equal(q.sourceTimeTW, "05:00:00");
  assert.equal(q.sourceDateTW, "2026-12-16");
  assert.equal(q.tz, "EST");
  assert.equal(q.expectedDate, "2026-12-15");
  assert.equal(q.holiday, null);
  assert.equal(q.ext.price, 231.2);
  assert.ok(!("_src" in q) && !("_fb" in q) && !("rawMeta" in q) && !("delayed" in q));

  const barNoVol = trimFuturesBar({
    at: 1765845900000, d: "2026-12-16", t: "08:45",
    o: 23000, h: 23050, l: 22980, c: 23020, v: 0, vNa: 1, s: "day", extra: "drop",
  });
  assert.deepEqual(barNoVol, { d: "2026-12-16", t: "08:45", o: 23000, h: 23050, l: 22980, c: 23020, v: 0, vNa: 1, s: "day" });

  const barWithVol = trimFuturesBar({
    at: 1765845960000, d: "2026-12-16", t: "08:46",
    o: 23020, h: 23040, l: 23010, c: 23030, v: 1200, s: "day",
  });
  assert.deepEqual(barWithVol, { d: "2026-12-16", t: "08:46", o: 23020, h: 23040, l: 23010, c: 23030, v: 1200, s: "day" });
  assert.ok(!("vNa" in barWithVol));
});

test("dispatch 整合測試：併發合併、codes/Origin 隔離、CDN bypass 不補 public、錯誤回應 no-store", async () => {
  let quoteCalls = 0, syncCalls = 0, gateResolve;
  const routes = {
    quote: async () => ({
      default: async (req, res) => {
        quoteCalls++;
        if (req.query.codes === "FAIL") {
          return res.status(200).json({ ok: false, error: "upstream fail" });
        }
        if (req.query.codes === "FAIL_OVERRIDE") {
          res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=180");
          return res.status(200).json({ ok: false, error: "upstream fail after header" });
        }
        if (req.query.codes === "BAD") {
          return res.status(400).json({ ok: false, error: "bad code" });
        }
        if (req.query.codes === "COOKIE") {
          res.setHeader("Set-Cookie", "sid=secret; HttpOnly");
          res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=60");
          return res.status(200).json({ ok: true, from: "cookie" });
        }
        if (req.query.codes === "COOKIE_PUB") {
          res.setHeader("Set-Cookie", "sid=secret; HttpOnly");
          res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
          return res.status(200).json({ ok: true, from: "cookie-pub" });
        }
        if (req.query.codes === "VARYSTAR") {
          res.setHeader("Vary", "*");
          res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
          return res.status(200).json({ ok: true, from: "vary" });
        }
        await new Promise(r => { gateResolve = r; });
        res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=60");
        return res.status(200).json({ ok: true, codes: req.query.codes, origin: req.headers?.origin || null });
      },
    }),
    sync: async () => ({
      default: async (_req, res) => {
        syncCalls++;
        return res.status(200).json({ ok: true, n: syncCalls, rawRes: res });
      },
    }),
  };

  // 1. 同序 codes（含空白／去重／大小寫）併發 → 只呼叫一次上游，replay 自動補 public
  const r1 = mockRes(), r2 = mockRes();
  const p1 = dispatch({ method: "GET", query: { route: "quote", codes: "2330,2317" }, headers: { origin: "https://a.example" } }, r1, { routes });
  const p2 = dispatch({ method: "GET", query: { route: "quote", codes: "2330, 2317,2330" }, headers: { origin: "https://a.example" } }, r2, { routes });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(quoteCalls, 1, "同 key（同序 codes 正規化 + 同 Origin）併發只打一次");
  gateResolve();
  await Promise.all([p1, p2]);
  assert.equal(r1.headers["Cache-Control"], "public, s-maxage=15, stale-while-revalidate=60");
  assert.equal(r2.headers["Cache-Control"], "public, s-maxage=15, stale-while-revalidate=60");
  assert.equal(r2.body.ok, true);

  // 1b. 反向順序 codes 併發 → 不得合併，各自保留原始順序
  let revResolves = [];
  const routesRev = {
    quote: async () => ({
      default: async (req, res) => {
        const order = String(req.query.codes || "").split(",");
        await new Promise(r => revResolves.push(r));
        res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=60");
        return res.status(200).json({ ok: true, quotes: order.map(code => ({ code })) });
      },
    }),
  };
  const rRev1 = mockRes(), rRev2 = mockRes();
  const pRev1 = dispatch({ method: "GET", query: { route: "quote", codes: "2330,2317" }, headers: { origin: "https://a.example" } }, rRev1, { routes: routesRev });
  const pRev2 = dispatch({ method: "GET", query: { route: "quote", codes: "2317,2330" }, headers: { origin: "https://a.example" } }, rRev2, { routes: routesRev });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(revResolves.length, 2, "反向順序 codes 併發不得共享 flight");
  for (const fn of revResolves) fn();
  await Promise.all([pRev1, pRev2]);
  assert.deepEqual(rRev1.body.quotes.map(q => q.code), ["2330", "2317"]);
  assert.deepEqual(rRev2.body.quotes.map(q => q.code), ["2317", "2330"]);

  // 2. 不同 Origin 隔離、帶 Cookie 不合併
  const rA = mockRes(), rB = mockRes(), rCk = mockRes();
  let resolves = [];
  const routesIso = {
    quote: async () => ({
      default: async (req, res) => {
        await new Promise(r => resolves.push(r));
        res.setHeader("Cache-Control", "s-maxage=15, stale-while-revalidate=60");
        return res.status(200).json({ ok: true, origin: req.headers?.origin || null });
      },
    }),
  };
  const pA = dispatch({ method: "GET", query: { route: "quote", codes: "2330" }, headers: { origin: "https://a.example" } }, rA, { routes: routesIso });
  const pB = dispatch({ method: "GET", query: { route: "quote", codes: "2330" }, headers: { origin: "https://b.example" } }, rB, { routes: routesIso });
  const pCk = dispatch({ method: "GET", query: { route: "quote", codes: "2330" }, headers: { origin: "https://a.example", cookie: "sid=1" } }, rCk, { routes: routesIso });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(resolves.length, 3, "不同 Origin 與帶 Cookie 請求不得共用 flight");
  for (const fn of resolves) fn();
  await Promise.all([pA, pB, pCk]);
  assert.equal(rA.body.origin, "https://a.example");
  assert.equal(rB.body.origin, "https://b.example");

  // 3. Set-Cookie / Vary:* 存在時，replay 不補 public 且若原有 public 則移除
  const rSetCk = mockRes(), rSetCkPub = mockRes(), rVary = mockRes();
  await dispatch({ method: "GET", query: { route: "quote", codes: "COOKIE" } }, rSetCk, { routes });
  await dispatch({ method: "GET", query: { route: "quote", codes: "COOKIE_PUB" } }, rSetCkPub, { routes });
  await dispatch({ method: "GET", query: { route: "quote", codes: "VARYSTAR" } }, rVary, { routes });
  assert.equal(rSetCk.headers["Cache-Control"], "s-maxage=30, stale-while-revalidate=60");
  assert.equal(rSetCkPub.headers["Cache-Control"], "s-maxage=30, stale-while-revalidate=60");
  assert.equal(rVary.headers["Cache-Control"], "s-maxage=30, stale-while-revalidate=60");

  // 4. 錯誤回應（200 ok:false、已先設 Cache-Control 再失敗、400、404）一律覆寫為 Cache-Control: no-store
  const rFail = mockRes(), rFailOv = mockRes(), rBad = mockRes(), r404 = mockRes();
  await dispatch({ method: "GET", query: { route: "quote", codes: "FAIL" } }, rFail, { routes });
  await dispatch({ method: "GET", query: { route: "quote", codes: "FAIL_OVERRIDE" } }, rFailOv, { routes });
  await dispatch({ method: "GET", query: { route: "quote", codes: "BAD" } }, rBad, { routes });
  await dispatch({ method: "GET", query: { route: "nope" } }, r404, { routes });
  assert.equal(rFail.headers["Cache-Control"], "no-store");
  assert.equal(rFailOv.headers["Cache-Control"], "no-store");
  assert.equal(rBad.statusCode, 400);
  assert.equal(rBad.headers["Cache-Control"], "no-store");
  assert.equal(r404.statusCode, 404);
  assert.equal(r404.headers["Cache-Control"], "no-store");

  // 5. 非白名單路由（sync）不走 single-flight 且維持原始 res（不經 capture res）
  const rs1 = mockRes(), rs2 = mockRes();
  await Promise.all([
    dispatch({ method: "GET", query: { route: "sync", op: "cfg" } }, rs1, { routes }),
    dispatch({ method: "GET", query: { route: "sync", op: "cfg" } }, rs2, { routes }),
  ]);
  assert.equal(syncCalls, 2);
  assert.equal(rs1.body.rawRes, rs1);
  assert.equal(rs2.body.rawRes, rs2);
});

test("真實 handler 整合測試：/api/quote 美股保留新鮮度欄位與 CDN SWR 標頭、錯誤回應 no-store", async () => {
  quoteReset();
  const origFetch = globalThis.fetch;
  let fetchCount = 0;
  const nowSec = Math.floor(Date.now() / 1000) - 60;
  globalThis.fetch = async (url) => {
    fetchCount++;
    if (String(url).includes("finance.yahoo.com")) {
      return new Response(JSON.stringify({
        chart: {
          result: [{
            meta: {
              symbol: "AAPL",
              shortName: "Apple Inc.",
              exchangeName: "NMS",
              currency: "USD",
              exchangeTimezoneName: "America/New_York",
              gmtoffset: -18000,
              regularMarketPrice: 230.5,
              chartPreviousClose: 228.0,
              regularMarketDayHigh: 231.0,
              regularMarketDayLow: 228.5,
              regularMarketVolume: 12345678,
              regularMarketTime: nowSec,
            },
            timestamp: [nowSec],
            indicators: { quote: [{ open: [229.0], close: [230.5] }] },
          }],
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    // 1. 首次查詢美股 AAPL
    const r1 = mockRes();
    await handler({ method: "GET", query: { route: "quote", codes: "AAPL" } }, r1);
    assert.equal(r1.statusCode, 200);
    assert.equal(r1.body.ok, true);
    assert.equal(r1.headers["Cache-Control"], "public, s-maxage=15, stale-while-revalidate=60");
    const chk = validateCdnCacheHeader(r1.headers["Cache-Control"], { requireSwr: true });
    assert.equal(chk.cacheable, true);
    assert.equal(chk.hasPublic, true);
    assert.deepEqual(chk.issues, []);

    const q = r1.body.quotes[0];
    for (const k of ["dataStatus", "isStale", "epochMs", "sourceTimeTW", "sourceDateTW", "tz", "expectedDate", "holiday"]) {
      assert.ok(k in q, `美股報價應保留新鮮度欄位 ${k}`);
    }
    assert.equal(q.epochMs, nowSec * 1000);
    assert.ok(q.sourceTimeTW && q.sourceDateTW && q.tz && q.expectedDate);

    // 2. 第二次查詢命中美股記憶體快取 → 不重打上游且仍帶 CDN SWR 標頭
    const beforeCalls = fetchCount;
    const r2 = mockRes();
    await handler({ method: "GET", query: { route: "quote", codes: "AAPL" } }, r2);
    assert.equal(fetchCount, beforeCalls);
    assert.equal(r2.headers["Cache-Control"], "public, s-maxage=15, stale-while-revalidate=60");

    // 3. 缺代號 400 回應 → no-store
    const rErr = mockRes();
    await handler({ method: "GET", query: { route: "quote" } }, rErr);
    assert.equal(rErr.statusCode, 400);
    assert.equal(rErr.headers["Cache-Control"], "no-store");
  } finally {
    globalThis.fetch = origFetch;
    quoteReset();
  }
});

test("真實 handler 整合測試：/api/futures 分 K 保留 d 與 vNa、帶 CDN SWR 標頭、失敗回 no-store", async () => {
  const origFetch = globalThis.fetch;
  const origFugle = process.env.FUGLE_API_KEY;
  process.env.FUGLE_API_KEY = "";
  let failMode = false;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (failMode) throw new Error("network down");
    if (u.includes("getQuoteList")) {
      const reqBody = JSON.parse(opts?.body || "{}");
      if (reqBody.MarketType !== "0") return new Response(JSON.stringify({ RtData: { QuoteList: [] } }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({
        RtData: {
          QuoteList: [{
            SymbolID: "TXFL6-F", DispCName: "台指期", CLastPrice: "23020", CRefPrice: "23000",
            COpenPrice: "23000", CHighPrice: "23050", CLowPrice: "22980", CTotalVolume: "100",
            CDate: "20261216", CTime: "084600",
          }],
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("getChartData1M")) {
      return new Response(JSON.stringify({
        RtData: {
          Field: ["T", "O", "H", "L", "C", "V"],
          Ticks: [["084600", "23000", "23050", "22980", "23020", ""]],
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const rOk = mockRes();
    await handler({ method: "GET", query: { route: "futures" } }, rOk);
    assert.equal(rOk.statusCode, 200);
    assert.equal(rOk.body.ok, true);
    assert.equal(rOk.body.bars.length, 1);
    assert.equal(rOk.body.bars[0].d, "2026-12-16");
    assert.equal(rOk.body.bars[0].v, 0);
    assert.equal(rOk.body.bars[0].vNa, 1);
    assert.ok(!("at" in rOk.body.bars[0]));
    const chk = validateCdnCacheHeader(rOk.headers["Cache-Control"], { requireSwr: true });
    assert.equal(chk.cacheable, true);
    assert.equal(chk.hasPublic, true);
    assert.deepEqual(chk.issues, []);

    failMode = true;
    const rErr = mockRes();
    await handler({ method: "GET", query: { route: "futures" } }, rErr);
    assert.equal(rErr.statusCode, 200);
    assert.equal(rErr.body.ok, false);
    assert.equal(rErr.headers["Cache-Control"], "no-store");
  } finally {
    globalThis.fetch = origFetch;
    if (origFugle === undefined) delete process.env.FUGLE_API_KEY;
    else process.env.FUGLE_API_KEY = origFugle;
  }
});

test("Middleware 與高頻快取標頭檢查：無 Edge Middleware、quote 與 futures 使用統一 CDN/SWR 標頭", () => {
  for (const f of ["middleware.js", "middleware.ts", "middleware.mjs", "api/middleware.js"]) {
    assert.equal(existsSync(new URL("../" + f, import.meta.url)), false, `不應存在不必要的 ${f}`);
  }
  const quoteSrc = readFileSync(new URL("../api/_lib/quote.js", import.meta.url), "utf8");
  assert.match(quoteSrc, /cdnCacheHeader\(15,\s*60\)/);
  assert.match(quoteSrc, /if \(hitU && .*\) \{ res\.setHeader\("Cache-Control", US_CACHE_HEADER\);/, "美股記憶體快取命中也要設 CDN Cache-Control");

  const futuresSrc = readFileSync(new URL("../api/_lib/futures.js", import.meta.url), "utf8");
  assert.match(futuresSrc, /cdnCacheHeader\(60,\s*180\)/);
  assert.match(futuresSrc, /cdnCacheHeader\(5,\s*15\)/);

  const calendarSrc = readFileSync(new URL("../api/_lib/calendar.js", import.meta.url), "utf8");
  assert.match(calendarSrc, /s-maxage=300,\s*stale-while-revalidate=600/);
  const podcastSrc = readFileSync(new URL("../api/_lib/podcast.js", import.meta.url), "utf8");
  assert.match(podcastSrc, /res\.setHeader\("Cache-Control",\s*"s-maxage=86400,\s*stale-while-revalidate=604800"\);\s*return res\.status\(200\)\.json\(\{ ok: true, shows: \[ch\] \}\)/);
});
