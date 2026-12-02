// 雲端同步與 Telegram API 深度測試 (Phase 3 P1/P2: 授權、頻率限制、暴力破解防護、過期資料與機密安全)
import test from "node:test";
import assert from "node:assert/strict";
import handler, { tg, hashId, bindTok, okId, ipOf, sanitizeTelegramError, redactTelegramSecrets, incrTtl, waitlistCleanup } from "../api/_lib/sync.js";

// 建立模擬的 HTTP Request 與 Response 物件
function mockHttp({ method = "POST", body = {}, query = {}, headers = {} } = {}) {
  const req = {
    method,
    body: typeof body === "string" ? body : JSON.stringify(body),
    query,
    headers: { "x-forwarded-for": "203.0.113.195", ...headers }
  };
  let statusCode = 200;
  let responseData = null;
  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    json(data) {
      responseData = data;
      return res;
    },
    setHeader() {
      return res;
    }
  };
  return {
    req,
    res,
    get status() { return statusCode; },
    get data() { return responseData; }
  };
}

// 模擬 KV 儲存空間
function createMockKv() {
  const store = new Map();
  return async function mockKv(cmd, ...args) {
    if (cmd === "INCR") {
      const k = args[0];
      const cur = +(store.get(k) || 0) + 1;
      store.set(k, String(cur));
      return cur;
    }
    if (cmd === "EXPIRE") {
      return 1;
    }
    if (cmd === "GET") {
      const k = args[0];
      return store.get(k) || null;
    }
    if (cmd === "SET") {
      const [k, v] = args;
      store.set(k, String(v));
      return "OK";
    }
    if (cmd === "DEL") {
      const k = args[0];
      store.delete(k);
      return 1;
    }
    if (cmd === "SADD" || cmd === "SREM") {
      return 1;
    }
    if (cmd === "HSET") {
      return 1;
    }
    return null;
  };
}

test("未授權/非 POST 方法或無效同步碼請求遭拒絕", async () => {
  // 1. GET 請求非 cfg/mon 操作遭拒絕
  const getReq = mockHttp({ method: "GET", body: { op: "pull", id: "valid_id_123456789012345" } });
  await handler(getReq.req, getReq.res);
  assert.equal(getReq.status, 405);
  assert.equal(getReq.data.ok, false);
  assert.match(getReq.data.error, /請用 POST/);

  // 2. 無效同步碼 (過短、特殊符號) 遭拒絕
  for (const badId of ["short", "bad#id*with$symbols", "", null, "a".repeat(100)]) {
    const postBad = mockHttp({
      method: "POST",
      body: { op: "pull", id: badId }
    });
    process.env.KV_REST_API_URL = "https://mock-kv.upstash.io";
    process.env.KV_REST_API_TOKEN = "mock_token";
    await handler(postBad.req, postBad.res);
    assert.equal(postBad.status, 400);
    assert.equal(postBad.data.ok, false);
    assert.match(postBad.data.error, /同步碼格式不對/);
  }
});

test("超出資料大小限制與格式不對的請求遭拒絕", async () => {
  process.env.KV_REST_API_URL = "https://mock-kv.upstash.io";
  process.env.KV_REST_API_TOKEN = "mock_token";

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ result: 1 })
  });

  try {
    const validId = "valid_sync_token_1234567890";

    // 1. 資料不是物件（傳陣列或字串）
    const badData = mockHttp({
      method: "POST",
      body: { op: "push", id: validId, data: ["not", "an", "object"] }
    });
    await handler(badData.req, badData.res);
    assert.equal(badData.status, 400);
    assert.match(badData.data.error, /沒有資料或資料格式不對/);

    // 2. 資料超過 900KB
    const hugeData = mockHttp({
      method: "POST",
      body: { op: "push", id: validId, data: { big: "x".repeat(950 * 1024) } }
    });
    await handler(hugeData.req, hugeData.res);
    assert.equal(hugeData.status, 413);
    assert.match(hugeData.data.error, /資料太大/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("過期同步資料不會被當成有效資料", async () => {
  process.env.KV_REST_API_URL = "https://mock-kv.upstash.io";
  process.env.KV_REST_API_TOKEN = "mock_token";

  const originalFetch = globalThis.fetch;
  const mockKvStore = new Map();
  const validId = "valid_sync_token_expired_999";
  const h = hashId(validId);

  // 存入一筆 401 天前的過期資料 (KEEP = 400 天)
  const expiredAt = Date.now() - 401 * 86400 * 1000;
  mockKvStore.set(`sync:${h}`, JSON.stringify({ at: expiredAt, data: { test: 1 } }));

  globalThis.fetch = async (url, opts) => {
    const cmd = JSON.parse(opts.body);
    const op = cmd[0];
    if (op === "INCR") return { ok: true, json: async () => ({ result: 1 }) };
    if (op === "EXPIRE") return { ok: true, json: async () => ({ result: 1 }) };
    if (op === "GET") {
      const val = mockKvStore.get(cmd[1]) || null;
      return { ok: true, json: async () => ({ result: val }) };
    }
    return { ok: true, json: async () => ({ result: "OK" }) };
  };

  try {
    const pullReq = mockHttp({
      method: "POST",
      body: { op: "pull", id: validId }
    });
    await handler(pullReq.req, pullReq.res);
    assert.equal(pullReq.status, 200);
    assert.equal(pullReq.data.ok, false);
    assert.match(pullReq.data.error, /同步資料已過期/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("暴力嘗試同步碼與高頻率 Telegram 操作受到嚴格限制", async () => {
  process.env.KV_REST_API_URL = "https://mock-kv.upstash.io";
  process.env.KV_REST_API_TOKEN = "mock_token";
  process.env.TELEGRAM_BOT_TOKEN = "fake_bot_token_123456";

  const originalFetch = globalThis.fetch;
  const counts = new Map();

  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("mock-kv")) {
      const cmd = JSON.parse(opts.body);
      if (cmd[0] === "INCR") {
        const k = cmd[1];
        const n = (counts.get(k) || 0) + 1;
        counts.set(k, n);
        return { ok: true, json: async () => ({ result: n }) };
      }
      if (cmd[0] === "GET") {
        const k = cmd[1];
        if (k.startsWith("pl:fail:")) return { ok: true, json: async () => ({ result: counts.get(k) || 0 }) };
        return { ok: true, json: async () => ({ result: null }) };
      }
      return { ok: true, json: async () => ({ result: 1 }) };
    }
    return { ok: true, json: async () => ({ ok: true, result: [] }) };
  };

  try {
    const validId = "valid_sync_token_rate_test1";

    // 1. 暴力嘗試 pull: 失敗 15 次後應觸發 429
    for (let i = 0; i < 15; i++) {
      const r = mockHttp({ method: "POST", body: { op: "pull", id: validId } });
      await handler(r.req, r.res);
    }
    const pullBlocked = mockHttp({ method: "POST", body: { op: "pull", id: validId } });
    await handler(pullBlocked.req, pullBlocked.res);
    assert.equal(pullBlocked.status, 429);
    assert.match(pullBlocked.data.error, /錯誤嘗試次數過多/);

    // 2. tgtest 高頻操作限制（每 10 分鐘最多 3 次）
    counts.set(`tgt:h:${hashId(validId).slice(0, 16)}:${Math.floor(Date.now() / 600e3)}`, 3);
    const tgtestBlocked = mockHttp({ method: "POST", body: { op: "tgtest", id: validId } });
    await handler(tgtestBlocked.req, tgtestBlocked.res);
    assert.equal(tgtestBlocked.status, 429);
    assert.match(tgtestBlocked.data.error, /測試訊息發送太頻繁/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("錯誤鏈 (message, stack, cause, toJSON) 絕不洩漏 Telegram Bot Token", async () => {
  const secretToken = "123456789:ABCdefGHIjklMNO_secret_token";
  process.env.TELEGRAM_BOT_TOKEN = secretToken;

  const originalFetch = globalThis.fetch;

  // 情境 1: 網路底層錯誤 (TypeError: fetch failed 包含 URL 與 cause 鏈)
  globalThis.fetch = async url => {
    const rootErr = new TypeError(`getaddrinfo ENOTFOUND api.telegram.org at ${url}`);
    const fetchErr = new TypeError(`fetch failed at ${url}`);
    fetchErr.cause = rootErr;
    fetchErr.stack = `TypeError: fetch failed at ${url}\n    at node:internal/deps/undici/undici:13123:13`;
    throw fetchErr;
  };

  try {
    await assert.rejects(
      async () => {
        await tg("sendMessage", { chat_id: 12345 });
      },
      err => {
        // 1. 本體 message 與 stack 檢查
        assert.ok(!err.message.includes(secretToken), "error.message 不得包含真實 Token");
        assert.ok(err.message.includes("[REDACTED_TOKEN]"), "Token 必須被遮蔽為 [REDACTED_TOKEN]");
        if (err.stack) {
          assert.ok(!err.stack.includes(secretToken), "error.stack 不得包含真實 Token");
          assert.ok(err.stack.includes("[REDACTED_TOKEN]"), "error.stack 中的 Token 亦須被遮蔽");
        }

        // 2. 深度 cause 鏈檢查 (不可包含原始未脫敏物件)
        assert.ok(err.cause, "必須保留安全的 cause 診斷資訊");
        assert.ok(!err.cause.message.includes(secretToken), "cause.message 不得包含真實 Token");
        assert.ok(err.cause.message.includes("[REDACTED_TOKEN]"), "cause.message 中的 Token 亦須被遮蔽");
        if (err.cause.stack) {
          assert.ok(!err.cause.stack.includes(secretToken), "cause.stack 不得包含真實 Token");
        }

        // 3. JSON 序列化檢查
        const serialized = JSON.stringify(err);
        assert.ok(!serialized.includes(secretToken), "JSON.stringify 輸出不得包含真實 Token");

        // 4. 字串轉換檢查
        const stringified = String(err);
        assert.ok(!stringified.includes(secretToken), "String(err) 輸出不得包含真實 Token");
        return true;
      }
    );

    // 情境 2: Telegram API 回傳 4xx/5xx 與 API description 包含敏感字串
    globalThis.fetch = async () => ({
      ok: false,
      status: 401,
      json: async () => ({
        ok: false,
        error_code: 401,
        description: `Unauthorized: bot token ${secretToken} is invalid`
      })
    });

    await assert.rejects(
      async () => {
        await tg("getMe");
      },
      err => {
        assert.ok(!err.message.includes(secretToken), "API 錯誤訊息不得洩漏 Token");
        assert.ok(err.message.includes("[REDACTED_TOKEN]"), "Token 應替換為 [REDACTED_TOKEN]");
        return true;
      }
    );

    // 情境 3: Telegram API 回傳非 JSON 格式 (例如 502 Bad Gateway HTML)
    globalThis.fetch = async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError("Unexpected token < in JSON at position 0");
      }
    });

    await assert.rejects(
      async () => {
        await tg("getUpdates");
      },
      err => {
        assert.ok(err.message.includes("Telegram HTTP 502"), "應回傳乾淨的 HTTP 狀態錯誤");
        assert.ok(!err.message.includes(secretToken), "不得包含 Token");
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.TELEGRAM_BOT_TOKEN;
  }
});

test("IP 信任邊界：優先信任 x-real-ip，防止攻擊者藉由 x-forwarded-for 偽造 IP 繞過鎖定", async () => {
  // 1. 偽造 x-forwarded-for 企圖繞過 IP 辨識
  const spoofReq = {
    headers: {
      "x-forwarded-for": "100.100.100.100, 101.101.101.101",
      "x-real-ip": "203.0.113.195"
    }
  };
  assert.equal(ipOf(spoofReq), "203.0.113.195", "必須優先以 x-real-ip 作為判定來源");

  // 2. 只有 x-forwarded-for 時正常回退
  const fwdReq = {
    headers: {
      "x-forwarded-for": "198.51.100.55"
    }
  };
  assert.equal(ipOf(fwdReq), "198.51.100.55");

  // 3. 測試暴力嘗試防護在 x-real-ip 存在時不可被偽造標頭繞過
  process.env.KV_REST_API_URL = "https://mock-kv.upstash.io";
  process.env.KV_REST_API_TOKEN = "mock_token";

  const originalFetch = globalThis.fetch;
  const store = new Map();
  globalThis.fetch = async (url, opts) => {
    const cmd = JSON.parse(opts.body);
    const op = cmd[0];
    if (op === "INCR") {
      const k = cmd[1];
      const n = (store.get(k) || 0) + 1;
      store.set(k, n);
      return { ok: true, json: async () => ({ result: n }) };
    }
    if (op === "GET") {
      const k = cmd[1];
      return { ok: true, json: async () => ({ result: store.get(k) || null }) };
    }
    return { ok: true, json: async () => ({ result: 1 }) };
  };

  try {
    const attackerRealIp = "198.51.100.99";
    const validId = "valid_sync_token_ip_test99";

    // 攻擊者嘗試 15 次失敗，每次隨機偽造 x-forwarded-for
    for (let i = 0; i < 15; i++) {
      const r = mockHttp({
        method: "POST",
        body: { op: "pull", id: validId },
        headers: {
          "x-real-ip": attackerRealIp,
          "x-forwarded-for": `random.fake.ip.${i}`
        }
      });
      await handler(r.req, r.res);
    }

    // 第 16 次嘗試：即便更換偽造的 x-forwarded-for，仍因真實 x-real-ip 已被鎖定而遭 429 阻擋
    const blockedReq = mockHttp({
      method: "POST",
      body: { op: "pull", id: validId },
      headers: {
        "x-real-ip": attackerRealIp,
        "x-forwarded-for": "another.fake.ip.999"
      }
    });
    await handler(blockedReq.req, blockedReq.res);
    assert.equal(blockedReq.status, 429, "更換偽造的 x-forwarded-for 不得繞過 IP 失敗鎖定");
    assert.match(blockedReq.data.error, /錯誤嘗試次數過多/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("多裝置同步不互相蓋掉（稽核 F-06）：雲端比 base 新就回 409；force 才覆蓋；沒帶 base 的舊版照舊", async () => {
  process.env.KV_REST_API_URL = "https://mock-kv.upstash.io";
  process.env.KV_REST_API_TOKEN = "mock_token";
  const originalFetch = globalThis.fetch, store = new Map(), id = "conflict_sync_token_abc_123", key = `sync:${hashId(id)}`;
  globalThis.fetch = async (url, opts) => { const [op, k, v] = JSON.parse(opts.body); const R = result => ({ ok: true, json: async () => ({ result }) });
    if (op === "INCR") return R(1); if (op === "GET") return R(store.get(k) ?? null); if (op === "SET") { store.set(k, v); return R("OK"); } return R(1); };
  const push = async body => { const m = mockHttp({ body: { op: "push", id, data: { "kline:watch:x": "1" }, ...body } }); await handler(m.req, m.res); return m; };
  try {
    store.set(key, JSON.stringify({ at: 2000, dev: "iPhone", data: { "kline:watch:x": "iphone" } }));
    const a = await push({ base: 1000, dev: "iPad" });
    assert.equal(a.status, 409); assert.equal(a.data.conflict, true); assert.equal(a.data.at, 2000); assert.equal(a.data.dev, "iPhone");
    assert.equal(JSON.parse(store.get(key)).data["kline:watch:x"], "iphone", "衝突時雲端資料不變");
    const b = await push({ base: 2000 }); assert.equal(b.status, 200); assert.equal(b.data.ok, true, "base 等於雲端時間：可以上傳");
    assert.equal(JSON.parse(store.get(key)).at, b.data.at, "回傳的 at 和存進雲端的一樣，下次當 base 才對得上");
    store.set(key, JSON.stringify({ at: Date.now() + 1e6, dev: "iPhone", data: {} }));
    const c = await push({ base: 1, force: true }); assert.equal(c.data.ok, true, "force：使用者確認後覆蓋");
    store.set(key, JSON.stringify({ at: Date.now() + 1e6, dev: "iPhone", data: {} }));
    const d = await push({}); assert.equal(d.data.ok, true, "舊版網頁沒帶 base：照舊直接覆蓋（相容）");
  } finally { globalThis.fetch = originalFetch; }
});

test("計數器的過期時間（稽核 F-11）：第一次 EXPIRE 失敗，之後會補上，不會變成永久封鎖", async () => {
  process.env.KV_REST_API_URL = "https://mock-kv.upstash.io";
  process.env.KV_REST_API_TOKEN = "mock_token";
  const originalFetch = globalThis.fetch; let n = 0, ttl = -1, expireCalls = 0;
  globalThis.fetch = async (url, opts) => { const [op] = JSON.parse(opts.body); const R = result => ({ ok: true, json: async () => ({ result }) });
    if (op === "INCR") return R(++n); if (op === "TTL") return R(ttl);
    if (op === "EXPIRE") { expireCalls++; if (expireCalls === 1) return { ok: false, status: 500, json: async () => ({ error: "暫時失敗" }) }; ttl = 3600; return R(1); } return R(1); };
  try {
    await assert.rejects(incrTtl("wl:ip:x", 3600), "第一次 EXPIRE 失敗會丟錯（呼叫的地方照舊處理）");
    for (let i = 2; i <= 20; i++) await incrTtl("wl:ip:x", 3600);
    assert.equal(ttl, 3600, "第 20 次檢查到沒有過期時間，補上");
    const before = expireCalls; for (let i = 21; i <= 40; i++) await incrTtl("wl:ip:x", 3600);
    assert.equal(expireCalls, before, "已經有過期時間就不再重設");
  } finally { globalThis.fetch = originalFetch; }
});

// P1-03：沒有 KV／Telegram 時要明確說「沒設定」或「暫時連不到」，不能回報成功；KV 恢復後自動恢復
test("P1-03 同步：沒設定 KV 回 not_configured、KV 壞掉回 unavailable 且不是成功、KV 恢復後同一個請求就成功", async () => {
  const save = { u: process.env.KV_REST_API_URL, t: process.env.KV_REST_API_TOKEN, uu: process.env.UPSTASH_REDIS_REST_URL, ut: process.env.UPSTASH_REDIS_REST_TOKEN, g: process.env.TELEGRAM_BOT_TOKEN };
  const originalFetch = globalThis.fetch, id = "p103_sync_token_abcdefgh", push = async () => { const m = mockHttp({ body: { op: "push", id, data: { "kline:watch:x": "1" } } }); await handler(m.req, m.res); return m; };
  try {
    for (const k of ["KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "TELEGRAM_BOT_TOKEN"]) delete process.env[k];
    globalThis.fetch = async () => { throw new Error("沒設定時不該連外"); };
    const cfg = mockHttp({ method: "GET", query: { op: "cfg" } }); await handler(cfg.req, cfg.res);
    assert.deepEqual([cfg.data.kv, cfg.data.tg, cfg.data.limiter], [false, false, "per_instance"], "沒有 KV：限流只是每個執行個體各自計算");
    const a = await push(); assert.deepEqual([a.data.ok, a.data.reason], [false, "not_configured"]);
    // 有設定但 KV 連不到
    process.env.KV_REST_API_URL = "https://mock-kv.upstash.io"; process.env.KV_REST_API_TOKEN = "mock_token";
    let up = false; const store = new Map();
    globalThis.fetch = async (url, opts) => { if (!up) return { ok: false, status: 503, json: async () => ({ error: "暫停服務" }) };
      const [op, k, v] = JSON.parse(opts.body), R = result => ({ ok: true, json: async () => ({ result }) });
      if (op === "INCR") return R(1); if (op === "GET") return R(store.get(k) ?? null); if (op === "SET") { store.set(k, v); return R("OK"); } return R(1); };
    const b = await push(); assert.deepEqual([b.data.ok, b.data.reason], [false, "unavailable"], "KV 失敗不能回報成功"); assert.equal(store.size, 0);
    up = true; const c = await push(); assert.equal(c.data.ok, true, "KV 恢復後不用重新部署就能用"); assert.ok(store.get(`sync:${hashId(id)}`));
    const cfg2 = mockHttp({ method: "GET", query: { op: "cfg" } }); await handler(cfg2.req, cfg2.res); assert.equal(cfg2.data.limiter, "shared");
    // Telegram 沒設定：測試訊息明確回 tg_not_configured，不是「暫時連不到」，也沒有呼叫 Telegram
    store.set(`tg:${hashId(id)}`, "12345");
    let tgCalled = false; const f0 = globalThis.fetch; globalThis.fetch = async (url, opts) => { if (String(url).includes("telegram")) tgCalled = true; return f0(url, opts); };
    const t = mockHttp({ body: { op: "tgtest", id } }); await handler(t.req, t.res);
    assert.deepEqual([t.data.ok, t.data.reason, tgCalled], [false, "tg_not_configured", false]);
    const tb = mockHttp({ body: { op: "tgbind", id } }); await handler(tb.req, tb.res); assert.equal(tb.data.reason, "tg_not_configured");
  } finally {
    globalThis.fetch = originalFetch;
    for (const [k, v] of [["KV_REST_API_URL", save.u], ["KV_REST_API_TOKEN", save.t], ["UPSTASH_REDIS_REST_URL", save.uu], ["UPSTASH_REDIS_REST_TOKEN", save.ut], ["TELEGRAM_BOT_TOKEN", save.g]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test("P1-03 推播：送 Telegram 失敗時清掉「今天已送」記號，下次排程會重送；已送過的不重送", async () => {
  const { markThenSend } = await import("../scripts/alerts-push.mjs");
  const store = new Map(), K = async (op, k) => { if (op === "SET") { if (store.has(k)) return null; store.set(k, "1"); return "OK"; } if (op === "DEL") { store.delete(k); return 1; } };
  await assert.rejects(markThenSend("close:h:2026-10-28", 172800, async () => { throw new Error("Telegram 暫時失敗"); }, K));
  assert.equal(store.has("close:h:2026-10-28"), false, "失敗不能留下已送記號");
  let n = 0; assert.equal(await markThenSend("close:h:2026-10-28", 172800, async () => { n++; }, K), true);
  assert.equal(await markThenSend("close:h:2026-10-28", 172800, async () => { n++; }, K), false, "同一天第二次不重送");
  assert.equal(n, 1);
});

test("P1-03 AI 限流：沒有 KV 用保守的記憶體上限（不是全站統一），KV 失敗也不放行，KV 恢復後改回共用計數", async () => {
  const { aiLimit, limitsOf, mem } = await import("../api/_lib/_limit.js");
  const save = { u: process.env.KV_REST_API_URL, t: process.env.KV_REST_API_TOKEN };
  delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN; mem.clear();
  try {
    const [perIp] = limitsOf("podcast", false), req = { headers: { "x-real-ip": "198.51.100.7" } }, now = Date.parse("2026-10-28T02:00:00Z");
    assert.ok(perIp < limitsOf("podcast", true)[0], "記憶體模式的上限比共用模式低");
    for (let i = 0; i < perIp; i++) assert.equal(await aiLimit(req, "podcast", now), null);
    assert.match(await aiLimit(req, "podcast", now), /太頻繁/, "記憶體模式照樣擋");
    // 共用計數壞掉：退回記憶體，不放行
    const broken = async () => { throw new Error("KV down"); };
    assert.match(await aiLimit(req, "podcast", now, broken), /太頻繁/);
    // 共用計數恢復：用共用的計數
    let n = 0; const ok = async () => ++n;
    assert.equal(await aiLimit({ headers: { "x-real-ip": "198.51.100.8" } }, "podcast", now, ok), null); assert.ok(n >= 2, "有呼叫共用計數器");
  } finally { mem.clear(); if (save.u === undefined) delete process.env.KV_REST_API_URL; else process.env.KV_REST_API_URL = save.u; if (save.t === undefined) delete process.env.KV_REST_API_TOKEN; else process.env.KV_REST_API_TOKEN = save.t; }
});

// SEC-05（#262、#264 D2）：「檢查雲端版本 → 寫入」不是原子操作。兩台裝置同時上傳、都看到雲端還是 base，會兩個都通過檢查，後寫的悄悄蓋掉先寫的，
// 而且兩邊都收到 ok。現在要做版本檢查的上傳先拿一把短暫的鎖（SET NX EX）：同時只有一台能檢查並寫入，另一台拿到 409 busy，重試時會看到新版本而回 conflict。
test("並行上傳（SEC-05）：兩台同時帶同一個 base 上傳，只有一台成功，另一台 409 busy；重試時看到對方的新版本回 conflict；force 與舊版（沒帶 base）不受影響", async () => {
  process.env.KV_REST_API_URL = "https://mock-kv.upstash.io"; process.env.KV_REST_API_TOKEN = "mock_token";
  const originalFetch = globalThis.fetch, store = new Map(), id = "race_sync_token_abcdef_1234", key = `sync:${hashId(id)}`, lockKey = `sync:lock:${hashId(id)}`, tick = () => new Promise(r => setTimeout(r, 1));
  // 會讓出執行權的 KV（每個指令前後各 tick 一次，才會真的交錯）；SET 遵守 NX
  globalThis.fetch = async (url, opts) => { await tick(); const [op, k, v, ...rest] = JSON.parse(opts.body); const R = result => ({ ok: true, json: async () => ({ result }) }); let out;
    if (op === "INCR") out = R(1); else if (op === "GET") out = R(store.get(k) ?? null);
    else if (op === "SET") { if (rest.includes("NX") && store.has(k)) out = R(null); else { store.set(k, v); out = R("OK"); } }
    else if (op === "DEL") { store.delete(k); out = R(1); } else out = R(1);
    await tick(); return out; };
  const push = async body => { const m = mockHttp({ body: { op: "push", id, ...body } }); await handler(m.req, m.res); return m; };
  try {
    store.set(key, JSON.stringify({ at: 1000, dev: "old", data: { "kline:watch:x": "base" } }));
    const [a, b] = await Promise.all([push({ base: 1000, dev: "iPhone", data: { "kline:watch:x": "iphone" } }), push({ base: 1000, dev: "iPad", data: { "kline:watch:x": "ipad" } })]);
    const oks = [a, b].filter(m => m.data.ok), busy = [a, b].filter(m => m.data.busy);
    assert.equal(oks.length, 1, "只有一台上傳成功（沒有鎖時兩台都會回 ok、其中一台的資料被悄悄蓋掉）：" + JSON.stringify([a.data, b.data]));
    assert.equal(busy.length, 1); assert.equal(busy[0].status, 409); assert.match(busy[0].data.error, /另一台裝置正在上傳/);
    const winner = JSON.parse(store.get(key)); assert.equal(winner.dev, oks[0] === a ? "iPhone" : "iPad", "雲端是成功那台的資料");
    assert.equal(store.has(lockKey), false, "鎖用完就放掉");
    // 輸的那台稍後重試（還是帶舊的 base）：這次看到對方的新版本，回 conflict 讓使用者選，不是悄悄蓋掉
    const retry = await push({ base: 1000, dev: busy[0] === a ? "iPhone" : "iPad", data: { "kline:watch:x": "retry" } });
    assert.equal(retry.status, 409); assert.equal(retry.data.conflict, true); assert.equal(retry.data.at, winner.at);
    // 帶了新的 base 就能上傳
    const ok2 = await push({ base: winner.at, dev: "iPad", data: { "kline:watch:x": "second" } }); assert.equal(ok2.data.ok, true);
    // force、舊版沒帶 base：不做版本檢查，不用鎖，行為照舊
    assert.equal((await push({ base: 1, force: true, data: { "kline:watch:x": "f" } })).data.ok, true);
    assert.equal((await push({ data: { "kline:watch:x": "legacy" } })).data.ok, true);
    // 鎖被別人佔著（10 秒內）時：回 busy；鎖不是自己的就不放（不會把別人的鎖刪掉）
    store.set(lockKey, "someone-else"); const held = await push({ base: winner.at, data: { "kline:watch:x": "z" } }); assert.equal(held.data.busy, true); assert.equal(store.get(lockKey), "someone-else", "別人的鎖不能被刪");
    // 太大的資料：不會去拿鎖
    store.delete(lockKey); const big = await push({ base: 1, data: { "kline:watch:x": "x".repeat(950 * 1024) } }); assert.equal(big.status, 413); assert.equal(store.has(lockKey), false);
  } finally { globalThis.fetch = originalFetch; }
});

// 瀏覽器推播：cfg 回公鑰、wpsub 只收推播服務網址並送確認推播、存 wp 訂閱與推播清單、wptest 失效時清掉、wpoff 後沒有任何通道就移出清單
test("瀏覽器推播：wpsub／wptest／wpoff 與推播清單", async () => {
  const { createECDH } = await import("node:crypto");
  const S = createECDH("prime256v1"); S.generateKeys(); const UA = createECDH("prime256v1"); UA.generateKeys();
  Object.assign(process.env, { KV_REST_API_URL: "https://mock-kv.upstash.io", KV_REST_API_TOKEN: "mock_token", VAPID_PUBLIC_KEY: S.getPublicKey().toString("base64url"), VAPID_PRIVATE_KEY: Buffer.concat([Buffer.alloc(32 - S.getPrivateKey().length), S.getPrivateKey()]).toString("base64url") });
  delete process.env.TELEGRAM_BOT_TOKEN;
  const kv = createMockKv(), sets = new Map(), pushes = [], orig = globalThis.fetch; let pushStatus = 201;
  globalThis.fetch = async (url, o) => {
    if (String(url).startsWith("https://mock-kv")) { const [cmd, ...a] = JSON.parse(o.body); if (cmd === "SADD") (sets.get(a[0]) || sets.set(a[0], new Set()).get(a[0])).add(a[1]); if (cmd === "SREM") sets.get(a[0])?.delete(a[1]); return { ok: true, json: async () => ({ result: await kv(cmd, ...a) }) }; }
    pushes.push([String(url), o.headers]); return { status: pushStatus };
  };
  const id = "push_sync_token_1234567890", h = hashId(id), call = async body => { const m = mockHttp({ body: { id, ...body } }); await handler(m.req, m.res); return m; };
  const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/x1", keys: { p256dh: UA.getPublicKey().toString("base64url"), auth: Buffer.alloc(16, 3).toString("base64url") } };
  try {
    const c = mockHttp({ method: "GET", query: { op: "cfg" } }); await handler(c.req, c.res);
    assert.equal(c.data.wp, true); assert.equal(c.data.wpKey, process.env.VAPID_PUBLIC_KEY); assert.equal(c.data.tg, false);
    assert.match((await call({ op: "wpsub", sub })).data.error, /先上傳一次/, "雲端沒資料不綁");
    const data = { "kline:watch:alerts": JSON.stringify({ 2330: { up: 1200 } }) };
    assert.equal((await call({ op: "push", data })).data.wp, false);
    assert.equal((await call({ op: "wpsub", sub: { ...sub, endpoint: "https://evil.example.com/x" } })).status, 400, "不是推播服務的網址");
    let r = await call({ op: "wpsub", sub }); assert.deepEqual(r.data, { ok: true, sent: true });
    assert.equal(pushes.at(-1)[0], sub.endpoint); assert.match(pushes.at(-1)[1].Authorization, /^vapid t=/);
    assert.deepEqual(JSON.parse(await kv("GET", `wp:${h}`)), sub); assert.ok(sets.get("alerts")?.has(h), "只有推播、沒有 Telegram 也進推播清單");
    const doc = JSON.parse(await kv("GET", `alert:${h}`)); assert.deepEqual([doc.chat, doc.wp, doc.price], [null, true, [{ code: "2330", up: 1200, dn: null }]]);
    assert.equal((await call({ op: "push", data })).data.wp, true);
    assert.deepEqual((await call({ op: "wptest" })).data, { ok: true });
    pushStatus = 410; r = await call({ op: "wptest" }); assert.equal(r.data.gone, true); assert.equal(await kv("GET", `wp:${h}`), null, "失效的訂閱刪掉"); assert.ok(!sets.get("alerts").has(h));
    // 剛綁定、確認推播就回報失效：刪掉訂閱、移出推播清單，請使用者重新開啟（Codex 審查 #374 P2）
    pushStatus = 410; r = await call({ op: "wpsub", sub }); assert.deepEqual([r.data.ok, r.data.gone], [false, true]); assert.equal(await kv("GET", `wp:${h}`), null); assert.ok(!sets.get("alerts").has(h));
    pushStatus = 201; await call({ op: "wpsub", sub }); assert.ok(sets.get("alerts").has(h));
    assert.deepEqual((await call({ op: "wpoff" })).data, { ok: true }); assert.equal(await kv("GET", `wp:${h}`), null); assert.equal(await kv("GET", `alert:${h}`), null); assert.ok(!sets.get("alerts").has(h));
    delete process.env.VAPID_PUBLIC_KEY; assert.equal((await call({ op: "wptest" })).data.reason, "wp_not_configured");
  } finally { globalThis.fetch = orig; delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY; }
});

test("候補名單取消要帶登記時的取消憑證（#393 SEC-04、ChatGPT 審查 #416）：只知道 Email 不能取消別人、不能接管舊登記、狀態碼不洩漏名單", async () => {
  Object.assign(process.env, { KV_REST_API_URL: "https://mock-kv.upstash.io", KV_REST_API_TOKEN: "mock_token" });
  const H = new Map(), C = new Map(), orig = globalThis.fetch; let ip = 1;
  globalThis.fetch = async (url, o) => {
    const [cmd, ...a] = JSON.parse(o.body), ok = result => ({ ok: true, status: 200, json: async () => ({ result }) });
    if (cmd === "INCR") { C.set(a[0], (C.get(a[0]) || 0) + 1); return ok(C.get(a[0])); }
    if (cmd === "HGET") return ok(H.get(a[1]) ?? null);
    if (cmd === "HSET") { H.set(a[1], a[2]); return ok(1); }
    if (cmd === "HSETNX") { if (H.has(a[1])) return ok(0); H.set(a[1], a[2]); return ok(1); }
    if (cmd === "HDEL") { a.slice(1).forEach(k => H.delete(k)); return ok(1); }
    if (cmd === "HGETALL") return ok([...H].flat());
    if (cmd === "EVAL") { beforeEval?.(); beforeEval = null; const [script, , , field, arg] = a, v = H.get(field), hit = script.includes("== ARGV[2]") ? v === arg : !!v && v.includes(arg); if (hit) { H.delete(field); return ok(1); } return ok(0); } // 值沒變才刪（WL_DEL_EQ_LUA）／比對後刪除（WL_DEL_LUA）
    return ok(1);
  };
  let beforeEval = null; // 模擬「取消讀完之後、刪除之前」有人過期重登記
  const call = async body => { const m = mockHttp({ body: { op: "waitlist", ...body }, headers: { "x-real-ip": `198.51.100.${ip++}` } }); await handler(m.req, m.res); return m; };
  const TOK = /^[0-9a-f]{32}$/;
  try {
    const r1 = await call({ email: "Me@Example.com" }); assert.equal(r1.data.ok, true); assert.match(r1.data.tok, TOK, "登記拿到取消憑證");
    assert.doesNotMatch(H.get("me@example.com"), new RegExp(r1.data.tok), "名單裡只存雜湊，不存憑證本身");
    // 取消：沒帶、帶錯、名單裡沒有 → 同一個 403 與訊息（不能用狀態碼試探名單）
    const bad = [await call({ email: "me@example.com", remove: true }), await call({ email: "me@example.com", remove: true, tok: "0".repeat(32) }), await call({ email: "nobody@example.com", remove: true, tok: "0".repeat(32) }), await call({ email: "nobody@example.com", remove: true })];
    for (const m of bad) { assert.equal(m.status, 403); assert.equal(m.data.error, bad[0].data.error); }
    assert.ok(H.has("me@example.com"), "還在名單裡");
    // 重登記：一樣回一組憑證（外面分不出原本有沒有登記），但那組不能取消，也不覆蓋原本的登記
    const r2 = await call({ email: "me@example.com", plan: "team" }); assert.match(r2.data.tok, TOK); assert.notEqual(r2.data.tok, r1.data.tok);
    assert.equal(JSON.parse(H.get("me@example.com")).plan, "beta", "不會蓋掉原本的登記");
    assert.equal((await call({ email: "me@example.com", remove: true, tok: r2.data.tok })).status, 403, "重登記拿到的憑證不能取消");
    const r3 = await call({ email: "me@example.com", remove: true, tok: r1.data.tok }); assert.deepEqual(r3.data, { ok: true, removed: true }); assert.ok(!H.has("me@example.com"), "憑證對了才刪");
    // 舊版登記（沒有憑證）：重登記不補發、不覆蓋，拿到的憑證不能取消（P1：不能接管別人的舊登記）
    const legacy = JSON.stringify({ at: Date.now(), plan: "beta" }); H.set("old@example.com", legacy);
    const r4 = await call({ email: "old@example.com" }); assert.match(r4.data.tok, TOK); assert.equal(H.get("old@example.com"), legacy, "舊登記原封不動");
    assert.equal((await call({ email: "old@example.com", remove: true, tok: r4.data.tok })).status, 403); assert.ok(H.has("old@example.com"));
    // 過了保存期限：刪掉舊的、重新登記，拿到的憑證可以取消
    H.set("exp@example.com", JSON.stringify({ at: Date.now() - 400 * 86400e3, plan: "beta", th: "ab".repeat(32) }));
    const r5 = await call({ email: "exp@example.com" }); assert.equal((await call({ email: "exp@example.com", remove: true, tok: r5.data.tok })).data.removed, true);
    // ChatGPT 重審 #416：登記時帶著仍有效的憑證 → 回同一組；帶錯的 → 回不能用的
    const r6 = await call({ email: "keep@example.com" }); assert.equal((await call({ email: "keep@example.com", tok: r6.data.tok })).data.tok, r6.data.tok, "原本那組仍有效就回同一組");
    assert.notEqual((await call({ email: "keep@example.com", tok: "1".repeat(32) })).data.tok, "1".repeat(32));
    // 比對後刪除要原子：取消讀到舊登記後、刪除前，舊的被換成新的登記 → 不能刪到新的
    const r7 = await call({ email: "race@example.com" });
    beforeEval = () => H.set("race@example.com", JSON.stringify({ at: Date.now(), plan: "beta", th: "cd".repeat(32) }));
    assert.equal((await call({ email: "race@example.com", remove: true, tok: r7.data.tok })).status, 403); assert.ok(H.has("race@example.com"), "新的登記還在");
    // ChatGPT 重審 #416：過期替換——讀到過期資料後、刪除前，已被別人換成新登記 → 不刪新登記，這次照已登記處理
    const stale = JSON.stringify({ at: Date.now() - 400 * 86400e3, plan: "beta", th: "ab".repeat(32) }), fresh = JSON.stringify({ at: Date.now(), plan: "team", th: "ef".repeat(32) });
    H.set("re@example.com", stale); beforeEval = () => H.set("re@example.com", fresh);
    const r8 = await call({ email: "re@example.com" }); assert.match(r8.data.tok, TOK); assert.equal(H.get("re@example.com"), fresh, "別人剛寫入的新登記沒被刪也沒被蓋");
    // 定期清理：讀完清單後、刪除前有人重登記 → 新登記保留；其他過期的照樣清掉
    H.set("c1@example.com", stale); H.set("c2@example.com", stale);
    beforeEval = () => H.set("c1@example.com", fresh); await waitlistCleanup();
    assert.equal(H.get("c1@example.com"), fresh, "清理不會刪掉剛重登記的"); assert.ok(!H.has("c2@example.com"), "真正過期的有清掉");
  } finally { globalThis.fetch = orig; }
});
