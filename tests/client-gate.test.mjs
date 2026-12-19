// CPU 止血 P0-A：用戶端版本門檻
// 1. api/[route].js 的 clientGate：高頻路由沒帶 X-KL-Client 回「不是 JSON 的 404」（text/plain、no-store），低頻與 POST AI 路由不擋，KL_CLIENT_GATE=0 關閉，門檻在 canonUrl（308）之前
// 2. learner/core.js 包 window.fetch：同源 /api/* 才加標頭，原本的 headers（物件、Headers、Request）都保留
// 3. 舊版 watch.html 的 getJ()、index.html 的 liveTick() 收到這個 404 會進入 W.off／LIVE.off（把現行程式的函式抽出來在沙盒跑）
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { dispatch, clientGate, clientGateOn, CLIENT_GATE_ROUTES, CLIENT_GATE_BODY, SINGLE_FLIGHT_ROUTES } from "../api/[route].js";

function mockRes() {
  const headers = {};
  return {
    statusCode: 200, headers, body: undefined, kind: null,
    setHeader(k, v) { headers[String(k).toLowerCase()] = v; return this; },
    getHeader(k) { return headers[String(k).toLowerCase()]; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.kind = "json"; this.body = b; return this; },
    send(b) { this.kind = "send"; this.body = b; return this; },
    end(b) { this.kind = "end"; this.body = b; return this; },
  };
}
// 假路由：記錄被叫到幾次，回 200 JSON
function fakeRoutes(names) {
  const calls = {};
  const routes = Object.fromEntries(names.map(n => [n, async () => ({ default: async (req, res) => { calls[n] = (calls[n] || 0) + 1; res.setHeader("Cache-Control", "no-store"); return res.status(200).json({ ok: true, route: n }); } })]));
  return { routes, calls };
}
async function withEnv(vars, fn) {
  const saved = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await fn(); } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
const ON = { KL_CLIENT_GATE: "1", KL_CLIENT_MIN: undefined, VERCEL: undefined };

test("clientGate：路由清單固定是 11 個高頻路由（SINGLE_FLIGHT_ROUTES 加 flow）", () => {
  assert.deepEqual([...CLIENT_GATE_ROUTES].sort(), ["flow", "futures", "global", "hot", "intraday", "market", "mktstats", "quote", "screen", "tpexinsti", "usmarket"]);
  for (const n of SINGLE_FLIGHT_ROUTES) assert.ok(CLIENT_GATE_ROUTES.has(n), `${n} 應該在門檻清單`);
  for (const n of ["company", "kline", "chat", "chart-read", "import", "podcast", "confai", "sync", "status", "calendar", "annual", "yield"]) assert.ok(!CLIENT_GATE_ROUTES.has(n), `${n} 不該被擋`);
});

test("clientGate：沒帶標頭的 quote → 404、text/plain、no-store，內容不能被 JSON.parse 解析，處理程式沒被叫到", async () => {
  const { routes, calls } = fakeRoutes(["quote"]), res = mockRes();
  await withEnv(ON, () => dispatch({ method: "GET", query: { route: "quote", codes: "2330" }, headers: {} }, res, { routes }));
  assert.equal(res.statusCode, 404);
  assert.match(res.headers["content-type"], /^text\/plain/);
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(res.body, CLIENT_GATE_BODY);
  assert.throws(() => JSON.parse(res.body));
  assert.equal(calls.quote, undefined);
});

test("clientGate：11 個高頻路由沒帶標頭都擋；標頭小於最低世代、不是數字也擋", async () => {
  await withEnv(ON, async () => {
    for (const n of CLIENT_GATE_ROUTES) {
      const res = mockRes();
      assert.equal(clientGate(n, { method: "GET", headers: {} }, res), true, n);
      assert.equal(res.statusCode, 404, n);
    }
    for (const v of ["1", "0", "abc", "", "2.5x"]) assert.equal(clientGate("quote", { method: "GET", headers: { "x-kl-client": v } }, mockRes()), true, `X-KL-Client: ${v}`);
  });
  // KL_CLIENT_MIN 可以調高門檻
  await withEnv({ ...ON, KL_CLIENT_MIN: "3" }, () => {
    assert.equal(clientGate("quote", { method: "GET", headers: { "X-KL-Client": "2" } }, mockRes()), true);
    assert.equal(clientGate("quote", { method: "GET", headers: { "X-KL-Client": "3" } }, mockRes()), false);
  });
});

test("clientGate：帶 X-KL-Client: 2 → 照常處理（物件與 Headers 形式、大小寫不拘）", async () => {
  const { routes, calls } = fakeRoutes(["quote", "futures"]);
  await withEnv(ON, async () => {
    const r1 = mockRes(); await dispatch({ method: "GET", query: { route: "quote", codes: "2330" }, headers: { "X-KL-Client": "2" } }, r1, { routes });
    assert.equal(r1.statusCode, 200); assert.equal(r1.body?.ok, true);
    const r2 = mockRes(); await dispatch({ method: "GET", query: { route: "futures" }, headers: new Headers({ "x-kl-client": "2" }) }, r2, { routes });
    assert.equal(r2.statusCode, 200);
  });
  assert.equal(calls.quote, 1); assert.equal(calls.futures, 1);
});

test("clientGate：低頻路由（company）沒帶標頭 → 不擋", async () => {
  const { routes, calls } = fakeRoutes(["company"]), res = mockRes();
  await withEnv(ON, () => dispatch({ method: "GET", query: { route: "company", code: "2330" }, headers: {} }, res, { routes }));
  assert.equal(res.statusCode, 200); assert.equal(calls.company, 1);
});

test("clientGate：KL_CLIENT_GATE=0 → 不擋；沒設時一律開啟（不看 VERCEL）", async () => {
  const { routes, calls } = fakeRoutes(["quote"]);
  await withEnv({ KL_CLIENT_GATE: "0", VERCEL: "1" }, async () => {
    const res = mockRes(); await dispatch({ method: "GET", query: { route: "quote", codes: "2330" }, headers: {} }, res, { routes });
    assert.equal(res.statusCode, 200);
  });
  assert.equal(calls.quote, 1);
  assert.equal(clientGateOn({}), true, "沒設 KL_CLIENT_GATE、也沒有 VERCEL 時門檻是開的（不依賴 Vercel 系統變數，#545 審查 P1）");
  assert.equal(clientGateOn({ VERCEL: "1" }), true);
  assert.equal(clientGateOn({ KL_CLIENT_GATE: "" }), true, "設成空字串也算沒設");
  assert.equal(clientGateOn({ KL_CLIENT_GATE: "1" }), true);
  assert.equal(clientGateOn({ KL_CLIENT_GATE: " 0 " }), false);
  assert.equal(clientGateOn({ VERCEL: "1", KL_CLIENT_GATE: "0" }), false);
  await withEnv({ KL_CLIENT_GATE: undefined, VERCEL: "1" }, () => assert.equal(clientGate("quote", { method: "GET", headers: {} }, mockRes()), true));
  await withEnv({ KL_CLIENT_GATE: undefined, VERCEL: undefined }, () => assert.equal(clientGate("quote", { method: "GET", headers: {} }, mockRes()), true));
});

test("clientGate：POST 的 AI 路由不受影響", async () => {
  const { routes, calls } = fakeRoutes(["chat"]), res = mockRes();
  await withEnv(ON, () => dispatch({ method: "POST", query: { route: "chat" }, headers: {}, body: { messages: [] } }, res, { routes }));
  assert.equal(res.statusCode, 200); assert.equal(calls.chat, 1);
  for (const n of ["chat", "chart-read", "import", "podcast", "confai"]) await withEnv(ON, () => assert.equal(clientGate(n, { method: "POST", headers: {} }, mockRes()), false, n));
});

test("clientGate：門檻在 canonUrl 之前（舊分頁帶多餘參數直接 404，不先拿 308）；新版帶標頭照常 308", async () => {
  const { routes, calls } = fakeRoutes(["quote"]);
  await withEnv(ON, async () => {
    const old = mockRes(); await dispatch({ method: "GET", query: { route: "quote", codes: "2330", _: "123" }, headers: {} }, old, { routes });
    assert.equal(old.statusCode, 404); assert.equal(old.headers.location, undefined);
    const neu = mockRes(); await dispatch({ method: "GET", query: { route: "quote", codes: "2330", _: "123" }, headers: { "x-kl-client": "2" } }, neu, { routes });
    assert.equal(neu.statusCode, 308); assert.equal(neu.headers.location, "/api/quote?codes=2330");
  });
  assert.equal(calls.quote, undefined);
});

// ---------- learner/core.js 的 fetch 包裝（vm 沙盒模擬 fetch） ----------
const CORE = readFileSync(new URL("../learner/core.js", import.meta.url), "utf8");
function sandbox(origin = "https://kline-school.vercel.app") {
  const seen = [];
  const c = { URL, Headers, Request, Response, console, setTimeout, clearTimeout, addEventListener() {}, location: { href: origin + "/learner/watch.html", origin } };
  c.fetch = async (input, init) => { seen.push({ input, init }); return new Response("{}", { status: 200 }); };
  c.window = c; c.globalThis = c; vm.createContext(c); vm.runInContext(CORE, c, { filename: "core.js" });
  return { c, seen };
}
const hdr = s => (s.init?.headers ? new Headers(s.init.headers) : s.input instanceof Request ? s.input.headers : new Headers());

test("core.js fetch：同源 /api/x 加 X-KL-Client: 2；version.json、raw.githubusercontent.com、跨網域都不加", async () => {
  const { c, seen } = sandbox();
  await c.fetch("/api/quote?codes=2330");
  await c.fetch("https://kline-school.vercel.app/api/futures");
  await c.fetch(new URL("/api/market", "https://kline-school.vercel.app"));
  await c.fetch("version.json", { cache: "no-store" });
  await c.fetch("https://raw.githubusercontent.com/kevinlf2904/taiex-monitor-app/main/learner/data/x.json");
  await c.fetch("https://evil.example/api/quote");
  await c.fetch("/learner/api-notes.html");
  assert.deepEqual(seen.map(s => hdr(s).get("X-KL-Client")), ["2", "2", "2", null, null, null, null]);
  assert.deepEqual(seen[3].init, { cache: "no-store" }, "非 /api 請求的 init 原封不動");
  assert.equal(seen[4].init, undefined);
});

test("core.js fetch：原本傳入的 headers（物件、Headers、Request）與其他選項都保留", async () => {
  const { c, seen } = sandbox(), ac = new AbortController();
  await c.fetch("/api/sync", { method: "POST", headers: { "Content-Type": "application/json", "X-Foo": "a" }, body: "{}", signal: ac.signal });
  let h = hdr(seen[0]);
  assert.equal(h.get("content-type"), "application/json"); assert.equal(h.get("x-foo"), "a"); assert.equal(h.get("x-kl-client"), "2");
  assert.equal(seen[0].init.method, "POST"); assert.equal(seen[0].init.body, "{}"); assert.equal(seen[0].init.signal, ac.signal);

  await c.fetch("/api/quote", { headers: new Headers({ Accept: "application/json" }) });
  h = hdr(seen[1]); assert.equal(h.get("accept"), "application/json"); assert.equal(h.get("x-kl-client"), "2");

  await c.fetch("/api/quote", { headers: [["X-Bar", "b"]] });
  h = hdr(seen[2]); assert.equal(h.get("x-bar"), "b"); assert.equal(h.get("x-kl-client"), "2");

  // Request 自帶的 headers：沒給 init.headers 時要從 Request 複製過來（fetch 的 init.headers 會整份取代 Request 的）
  const req = new Request("https://kline-school.vercel.app/api/chat", { method: "POST", headers: { "X-Req": "r", "Content-Type": "text/plain" }, body: "hi" });
  await c.fetch(req);
  const merged = new Request(seen[3].input, seen[3].init);
  assert.equal(merged.headers.get("x-req"), "r"); assert.equal(merged.headers.get("content-type"), "text/plain"); assert.equal(merged.headers.get("x-kl-client"), "2");
  assert.equal(merged.method, "POST"); assert.equal(await merged.text(), "hi");

  // 呼叫端自己帶了 X-KL-Client 就不覆寫
  await c.fetch("/api/quote", { headers: { "X-KL-Client": "7" } });
  assert.equal(hdr(seen[4]).get("x-kl-client"), "7");
});

test("core.js fetch：重複載入不會包兩層；沒有 window.fetch 的 Node 沙盒不出錯", async () => {
  const { c, seen } = sandbox();
  const once = c.fetch, i = CORE.indexOf("(function klClientFetch("), j = CORE.indexOf("})(typeof window", i);
  vm.runInContext(CORE.slice(i, CORE.indexOf("\n", j)), c); // 同一個頁面再跑一次包裝（例如 core.js 被載入兩次）
  assert.equal(c.fetch, once);
  await c.fetch("/api/quote"); assert.equal(seen.length, 1);
  const bare = { URL, console, addEventListener() {} }; bare.window = bare; vm.createContext(bare);
  assert.doesNotThrow(() => vm.runInContext(CORE, bare));
  assert.equal(bare.fetch, undefined);
});

// ---------- 舊分頁收到門檻的 404 會停止輪詢 ----------
// 從頁面原始碼抽出整個函式（大括號配對），在沙盒裡用假 fetch 回門檻的 404 跑一次
function extractFn(src, head) {
  const i = src.indexOf(head); assert.ok(i >= 0, `找不到 ${head}`);
  let d = 0, j = src.indexOf("{", i);
  for (; j < src.length; j++) { const ch = src[j]; if (ch === "{") d++; else if (ch === "}" && --d === 0) break; }
  return src.slice(i, j + 1);
}
const gateResponse = () => { const res = mockRes(); clientGate("quote", { method: "GET", headers: {} }, res, { KL_CLIENT_GATE: "1" }); return new Response(res.body, { status: res.statusCode, headers: { "Content-Type": res.headers["content-type"] } }); };

test("舊版 watch.html getJ()：收到門檻的 404（純文字）→ W.off = true 並 pausePolling('off')", async () => {
  const src = readFileSync(new URL("../learner/watch.html", import.meta.url), "utf8"), paused = [];
  const c = { W: { off: false }, fetch: async () => gateResponse(), apiTtl: () => 0, apiCacheGet: async () => null, apiCachePut: () => {}, noteErr: () => {}, tmo: () => undefined, requestTimeoutMs: () => 0, pausePolling: why => paused.push(why), JSON, String, Error, Date };
  vm.createContext(c); vm.runInContext(extractFn(src, "async function getJ(") + ";this.getJ=getJ;", c);
  await assert.rejects(() => c.getJ("/api/quote?codes=2330"), /沒有資料服務/);
  assert.equal(c.W.off, true); assert.deepEqual(paused, ["off"]);
});

test("舊版 index.html liveTick()：收到門檻的 404（純文字）→ LIVE.off = true 並 livePause('off')", async () => {
  const src = readFileSync(new URL("../learner/index.html", import.meta.url), "utf8"), paused = [];
  const c = { LIVE: { off: false, busy: false, fails: 0 }, document: { visibilityState: "visible" }, liveElector: null, liveWantedCodes: () => ["2330"], fetch: async () => gateResponse(), tmo: () => undefined, livePause: why => paused.push(why), renderLiveBar: () => {}, intraLoad: () => {}, console: { warn() {}, error() {}, log() {} }, Set, Error, encodeURIComponent };
  vm.createContext(c); vm.runInContext(extractFn(src, "async function liveTick(") + ";this.liveTick=liveTick;", c);
  await c.liveTick().catch(() => {});
  assert.equal(c.LIVE.off, true); assert.ok(paused.includes("off"));
});

// ---------- 打正式站的 scripts 要帶標頭（#545 審查 P3）：否則部署後排程健檢、本機代理的高頻路由會被當成舊分頁擋下 ----------
test("scripts/health-check.mjs：預設 fetcher 打正式站時帶 X-KL-Client: 2", async () => {
  const { main } = await import("../scripts/health-check.mjs"), real = globalThis.fetch, seen = [];
  globalThis.fetch = async (url, init) => { seen.push({ url: String(url), h: new Headers(init?.headers) }); return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }); };
  try { await main({ now: new Date("2026-12-01T02:07:00Z"), log: () => {} }); } finally { globalThis.fetch = real; }
  assert.ok(seen.some(s => /\/api\/quote\b/.test(s.url)), "應該打到 /api/quote");
  for (const s of seen) assert.equal(s.h.get("x-kl-client"), "2", s.url);
});

test("scripts/probe-live.mjs：hit() 打正式站時帶 X-KL-Client: 2", async () => {
  const src = readFileSync(new URL("../scripts/probe-live.mjs", import.meta.url), "utf8"), seen = [];
  const c = { SITE: "https://site.example", Date, AbortSignal, fetch: async (url, init) => { seen.push({ url, h: new Headers(init?.headers) }); return new Response("{}", { status: 200 }); } };
  vm.createContext(c); vm.runInContext(extractFn(src, "async function hit(") + ";this.hit=hit;", c);
  const r = await c.hit("/api/quote?codes=T00");
  assert.equal(r.status, 200); assert.equal(seen[0].url, "https://site.example/api/quote?codes=T00");
  assert.equal(seen[0].h.get("x-kl-client"), "2");
});

test("scripts/dev.mjs：API_HOST 代理模式把 x-kl-client 轉給上游；沒帶就不加", async () => {
  const http = await import("node:http"), { createDevServer } = await import("../scripts/dev.mjs"), got = [];
  const listen = s => new Promise((ok, no) => { s.once("error", no); s.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${s.address().port}`)); });
  const close = s => new Promise(ok => s.close(() => ok()));
  const up = http.createServer((req, res) => { got.push(req.headers["x-kl-client"]); res.writeHead(200, { "content-type": "application/json" }); res.end('{"ok":true}'); });
  const upUrl = await listen(up), px = createDevServer({ proxyTarget: upUrl }), pxUrl = await listen(px);
  try {
    assert.equal((await fetch(`${pxUrl}/api/quote?codes=2330`, { headers: { "X-KL-Client": "2" } })).status, 200);
    assert.equal((await fetch(`${pxUrl}/api/quote?codes=2330`)).status, 200);
    assert.deepEqual(got, ["2", undefined]);
  } finally { await close(px); await close(up); }
});
