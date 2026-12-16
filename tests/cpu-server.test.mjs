// CPU 治理 B（伺服器快取與 single-flight）單元測試：
// 1. CDN 快取標頭驗證、SWR 檢查與正規化（api/_lib/_cdn.js）
// 2. singleFlightByKey 與路由層 flightKey / canSingleFlight（api/_lib/_retry.js、api/[route].js）
// 3. 高頻 API 回應欄位裁剪（api/_lib/_trim.js）
// 4. Middleware 檢查（確認無不必要 Edge Middleware）
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { validateCdnCacheHeader, normalizeCdnCacheHeader, hasCdnBypassHeader } from "../api/_lib/_cdn.js";
import { singleFlightByKey } from "../api/_lib/_retry.js";
import { trimQuoteItem, trimFuturesBar } from "../api/_lib/_trim.js";
import { flightKey, canSingleFlight } from "../api/[route].js";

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

test("CDN 快取標頭正規化：可快取自動補 public，no-store / private 維持原樣", () => {
  assert.equal(normalizeCdnCacheHeader("s-maxage=5, stale-while-revalidate=15"), "public, s-maxage=5, stale-while-revalidate=15");
  assert.equal(normalizeCdnCacheHeader("public, s-maxage=60, stale-while-revalidate=180"), "public, s-maxage=60, stale-while-revalidate=180");
  assert.equal(normalizeCdnCacheHeader("no-store"), "no-store");
  assert.equal(normalizeCdnCacheHeader("private, max-age=10"), "private, max-age=10");
});

test("CDN 繞過標頭偵測：Set-Cookie 與 Vary:* 會被標記", () => {
  assert.equal(hasCdnBypassHeader({ "Content-Type": "application/json" }), false);
  assert.equal(hasCdnBypassHeader({ "Set-Cookie": "sid=abc" }), true);
  assert.equal(hasCdnBypassHeader({ Vary: "*" }), true);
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

  // 同 key 併發 5 次 → 只執行 1 次
  const p1 = Promise.all([sf("quote:2330"), sf("quote:2330"), sf("quote:2330"), sf("quote:2330"), sf("quote:2330")]);
  // 不同 key 同時進來 → 各自執行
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

  // 完成後再次呼叫同 key → 應重新執行
  const p3 = sf("quote:2330");
  await Promise.resolve();
  assert.equal(calls, 3);
  gates.get("quote:2330:3").reject(new Error("upstream boom"));
  await assert.rejects(p3, /upstream boom/);

  // 失敗後不應卡住 inflight，下一次可正常重試
  const p4 = sf("quote:2330");
  await Promise.resolve();
  assert.equal(calls, 4);
  gates.get("quote:2330:4").resolve({ ok: true, recovered: true });
  assert.deepEqual(await p4, { ok: true, recovered: true });
});

test("路由 single-flight：flightKey 參數排序正規化與 canSingleFlight 排除條件", () => {
  assert.equal(flightKey("quote", { src: "mis", codes: "2330,2317" }), flightKey("quote", { codes: "2330,2317", src: "mis" }));
  assert.equal(flightKey("market", {}), "market");

  assert.equal(canSingleFlight("quote", { method: "GET", query: { codes: "2330" } }), true);
  assert.equal(canSingleFlight("quote", { method: "POST", query: {} }), false);
  assert.equal(canSingleFlight("sync", { method: "GET", query: {} }), false);
  assert.equal(canSingleFlight("status", { method: "GET", query: { bench: "1" } }), false);
  assert.equal(canSingleFlight("status", { method: "GET", query: {} }), true);
  assert.equal(canSingleFlight("podcast", { method: "GET", query: { tok: "abc" } }), false);
  assert.equal(canSingleFlight("podcast", { method: "GET", query: { act: "audio" } }), false);
});

test("回應欄位裁剪：trimQuoteItem 與 trimFuturesBar 只保留前端必要欄位", () => {
  const q = trimQuoteItem({
    code: "2330", name: "台積電", price: 1050, prev: 1040, chg: 10, chgPct: 0.96,
    dataDate: "2026-12-16", sourceTime: "10:00:00", fetchedAt: "2026-12-16T02:00:00.000Z",
    source: "MIS", updateMode: "live", isFallback: false,
    bids: [{ p: 1045, v: 10 }], asks: [{ p: 1050, v: 5 }],
    currency: undefined, _src: "internal", _fb: true, rawMeta: { huge: "blob" },
  });
  assert.equal(q.code, "2330");
  assert.equal(q.price, 1050);
  assert.equal(q.isFallback, false);
  assert.ok(!("_src" in q) && !("_fb" in q) && !("rawMeta" in q) && !("currency" in q));

  const bar = trimFuturesBar({ t: "08:45", o: 23000, h: 23050, l: 22980, c: 23020, v: 1200, s: "day", at: 1765845900000, extra: "drop" });
  assert.deepEqual(bar, { t: "08:45", o: 23000, h: 23050, l: 22980, c: 23020, v: 1200, s: "day" });
});

test("Middleware 與高頻快取標頭檢查：無 Edge Middleware、quote 美股快取命中必帶 CDN 標頭", () => {
  for (const f of ["middleware.js", "middleware.ts", "middleware.mjs", "api/middleware.js"]) {
    assert.equal(existsSync(new URL("../" + f, import.meta.url)), false, `不應存在不必要的 ${f}`);
  }
  const quoteSrc = readFileSync(new URL("../api/_lib/quote.js", import.meta.url), "utf8");
  assert.match(quoteSrc, /if \(hitU && .*\) \{ res\.setHeader\("Cache-Control", "s-maxage=15, stale-while-revalidate=60"\);/, "美股記憶體快取命中也要設 CDN Cache-Control");
});
