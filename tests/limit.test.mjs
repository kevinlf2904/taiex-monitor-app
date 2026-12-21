// AI 限流機制深度測試 (Phase 2 P1: 記憶體限流、容量飽和 fail-closed、過期重置、防洪水攻擊繞過、併發與 KV 異常降級)
import test from "node:test";
import assert from "node:assert/strict";
import { aiLimit, aiKilled, resetAiKillCache, AI_KILL_KEY, AI_KILL_CACHE_MS, AI_KILL_ERR_CACHE_MS, limitsOf, memIncr, mem, MAX_MEM, ipOf } from "../api/_lib/_limit.js";
import { dispatch } from "../api/[route].js";

const req = (ip, headers = {}) => ({ headers: { "x-forwarded-for": `${ip}, 10.0.0.1`, ...headers } });

test("同一使用者達到限制後會被拒絕，不同使用者不受影響", async () => {
  mem.clear();
  const t = Date.parse("2026-10-27T10:00:00Z");

  // chat 本機記憶體限額為 20 (AI_LIMITS.chat[0] = 40，記憶體上限為一半 = 20)
  for (let i = 0; i < 20; i++) {
    const res = await aiLimit(req("192.168.1.10"), "chat", t);
    assert.equal(res, null, `第 ${i + 1} 次應成功通過`);
  }

  // 第 21 次應被拒絕
  const blocked = await aiLimit(req("192.168.1.10"), "chat", t);
  assert.match(blocked, /使用太頻繁了（每小時最多 20 次）/);

  // 不同使用者在同一時段不受影響
  const otherUser = await aiLimit(req("192.168.1.20"), "chat", t);
  assert.equal(otherUser, null, "不同使用者計數互不干擾，應成功通過");
});

test("過期計數可以正常重置", async () => {
  mem.clear();
  const t = Date.parse("2026-10-27T10:00:00Z");

  // 使用者達到上限
  for (let i = 0; i < 20; i++) {
    await aiLimit(req("192.168.1.30"), "chat", t);
  }
  assert.ok(await aiLimit(req("192.168.1.30"), "chat", t) !== null);

  // 跨過一小時（下一個小時）
  const nextHour = t + 3601 * 1000;
  const afterExpired = await aiLimit(req("192.168.1.30"), "chat", nextHour);
  assert.equal(afterExpired, null, "跨小時後限流計數應自動重置並允許請求");
});

test("容量達上限時優先清理過期計數；無過期項時拒絕新 key (fail-closed)，且絕不抹除既有有效計數", async () => {
  mem.clear();
  const now = 1700000000000;

  // 1. 建立 100 個即將過期的鍵 (expire 在 now + 10 秒)
  for (let i = 0; i < 100; i++) {
    await memIncr(`exp:${i}`, 10, now);
  }

  // 2. 建立 4,900 個常規有效鍵 (expire 在 1 小時後)
  for (let i = 0; i < 4900; i++) {
    await memIncr(`active:${i}`, 3600, now);
  }

  assert.equal(mem.size, 5000, "當前總數應達到容量上限 5000");

  // 3. 時間推進 15 秒（前 100 個已過期）
  const futureNow = now + 15000;

  // 4. 新增第 5001 個鍵，應觸發過期清理並成功寫入新鍵
  await memIncr("newKey:1", 3600, futureNow);

  // 驗證過期項已被刪除，但有效項目完整保留
  assert.ok(!mem.has("exp:0"), "已過期的鍵應被清除");
  assert.ok(mem.has("active:0"), "未過期的有效限流資料不得被清除");
  assert.ok(mem.has("active:4899"), "未過期的有效鍵必須完整保留");
  assert.ok(mem.has("newKey:1"), "觸發清理後的新鍵必須存在");
  assert.ok(mem.size <= 5000, "Map 容量保持在健康範圍內");

  // 5. 測試容量飽和且無過期項目時：拒絕新增 key (fail-closed)，不得抹除有效計數
  mem.clear();
  for (let i = 0; i < 5000; i++) {
    await memIncr(`full:${i}`, 3600, now);
  }
  assert.equal(mem.size, 5000);

  // 新增第 5001 個未過期鍵時，應拋出 CAPACITY_FULL 錯誤
  await assert.rejects(
    async () => {
      await memIncr("overflow_new_key", 3600, now);
    },
    err => {
      assert.equal(err.code, "CAPACITY_FULL");
      return true;
    }
  );

  // 既有有效鍵全部被保護，絕不被淘汰
  assert.ok(mem.has("full:0"), "最舊的有效計數必須完整保留");
  assert.ok(mem.has("full:4999"), "最新的有效計數必須完整保留");
  assert.equal(mem.size, 5000, "Map 容量精確維持 5000");

  // 透過 aiLimit 呼叫時，回傳友善且安全的繁忙訊息
  const blockedMsg = await aiLimit(req("192.168.99.99"), "chat", now);
  assert.equal(blockedMsg, "系統繁忙（限流容量已滿），請稍後再試");
});

test("持續建立大量不同 key (洪水攻擊) 時，既有使用者的限流計數不會被淘汰或繞過", async () => {
  mem.clear();
  const now = 1700000000000;
  const victimIp = "192.168.1.88";

  // 1. 受限使用者正常累加至 19 次（接近上限 20 次）
  for (let i = 0; i < 19; i++) {
    const res = await aiLimit(req(victimIp), "chat", now);
    assert.equal(res, null);
  }

  // 2. 攻擊者試圖塞入大量偽造 key 填滿容量，企圖淘汰受限使用者的計數
  for (let i = 0; i < 5000; i++) {
    try {
      await memIncr(`flood:${i}`, 3600, now);
    } catch (e) {
      if (e.code === "CAPACITY_FULL") break;
    }
  }

  // 3. 驗證受限使用者的計數仍然被完整保留，並未被淘汰
  const res20 = await aiLimit(req(victimIp), "chat", now);
  assert.equal(res20, null, "第 20 次請求通過");

  // 第 21 次請求應準確被限流阻擋，攻擊者無法藉由灌水洗掉計數來繞過限制
  const res21 = await aiLimit(req(victimIp), "chat", now);
  assert.match(res21, /使用太頻繁了（每小時最多 20 次）/);
});

test("併發請求不會因競態條件錯誤計算", async () => {
  mem.clear();
  const k = "concurrent:test:user";
  const now = 1700000000000;

  // 同時發送 50 個併發累加請求
  const promises = Array.from({ length: 50 }, () => memIncr(k, 3600, now));
  const results = await Promise.all(promises);

  // 所有併發請求完成後，計數應精確為 50
  assert.equal(results.length, 50);
  assert.equal(Math.max(...results), 50, "最終計數值應精確反映所有併發增量");
  assert.equal(mem.get(k).count, 50, "記憶體內部計數應為 50");
});

test("KV 服務異常時採取明確且可觀測的安全降級策略", async () => {
  mem.clear();
  const t = Date.parse("2026-10-27T10:00:00Z");

  // 模擬 KV 拋出例外（網路中斷、超時、認證失效）
  let warnLogged = false;
  const originalWarn = console.warn;
  console.warn = (...args) => {
    warnLogged = true;
  };

  try {
    const brokenKV = async () => {
      throw new Error("KV connection timeout");
    };

    // 1. 預設模式：退回本機記憶體保守限制（每 IP 20 次）
    for (let i = 0; i < 20; i++) {
      const res = await aiLimit(req("192.168.1.99"), "chat", t, brokenKV);
      assert.equal(res, null);
    }
    const blocked = await aiLimit(req("192.168.1.99"), "chat", t, brokenKV);
    assert.match(blocked, /每小時最多 20 次/);
    assert.ok(warnLogged, "KV 異常時必須輸出可觀測的警示日誌");

    // 2. 嚴格模式 (AI_LIMIT_STRICT=1)：KV 異常時拒絕請求以保護 API 成本
    process.env.AI_LIMIT_STRICT = "1";
    const strictBlocked = await aiLimit(req("192.168.1.100"), "chat", t, brokenKV);
    assert.equal(strictBlocked, "限流服務暫時異常，請稍後再試");
    delete process.env.AI_LIMIT_STRICT;
  } finally {
    console.warn = originalWarn;
  }
});

test("IP 解析優先信任 x-real-ip，並防範 x-forwarded-for 偽造", () => {
  // 1. 邊緣代理注入的 x-real-ip 優先於客戶端偽造的 x-forwarded-for
  const spoofReq = {
    headers: {
      "x-forwarded-for": "1.2.3.4, 5.6.7.8",
      "x-real-ip": "203.0.113.195"
    }
  };
  assert.equal(ipOf(spoofReq), "203.0.113.195", "必須優先採用 x-real-ip");

  // 2. 當無 x-real-ip 時，回退至 x-forwarded-for
  const normalReq = {
    headers: {
      "x-forwarded-for": "198.51.100.22"
    }
  };
  assert.equal(ipOf(normalReq), "198.51.100.22");

  // 3. 無標頭時回退至 socket remoteAddress
  const socketReq = {
    headers: {},
    socket: { remoteAddress: "127.0.0.1" }
  };
  assert.equal(ipOf(socketReq), "127.0.0.1");
});

// NEW-01（#262／#264 A1）：嚴格模式原本只在「有 KV 但 KV 出錯」時生效；完全沒設定 KV 時直接退回記憶體計數，等於沒開
test("嚴格模式（AI_LIMIT_STRICT=1）且沒有設定 KV：一律拒絕，不退回記憶體計數；沒開嚴格模式時照舊", async () => {
  const KEYS = ["KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "AI_LIMIT_STRICT"];
  const saved = Object.fromEntries(KEYS.map(k => [k, process.env[k]])), warn = console.warn;
  let warned = 0; console.warn = () => { warned++; };
  try {
    for (const k of KEYS) delete process.env[k]; // 真的沒有 KV：不傳假的 store，走 kvOn() 的判斷
    mem.clear();
    const t = Date.parse("2026-11-11T02:00:00Z");
    // 沒開嚴格模式：照舊用記憶體的保守上限，第一次放行
    assert.equal(await aiLimit(req("10.9.0.1"), "chat", t), null);
    const before = mem.size;
    process.env.AI_LIMIT_STRICT = "1";
    for (const name of ["chat", "chart-read", "import", "podcast", "confai", "claude-fb", "podcast-file"]) {
      const r = await aiLimit(req("10.9.0.2"), name, t);
      assert.equal(r, "限流服務尚未設定，暫時無法使用 AI 功能", name);
    }
    assert.equal(mem.size, before, "被拒絕的請求不寫記憶體計數");
    assert.ok(warned >= 7, "每次拒絕都要有可觀測的警示日誌");
    assert.equal(await aiLimit(req("10.9.0.2"), "不存在的服務", t), null, "不在限流清單裡的名稱不受影響");
    // 只有其中一個 KV 變數也算沒設定
    process.env.KV_REST_API_URL = "https://example.invalid";
    assert.equal(await aiLimit(req("10.9.0.3"), "chat", t), "限流服務尚未設定，暫時無法使用 AI 功能");
    // "1" 以外的值不算開啟
    delete process.env.KV_REST_API_URL; process.env.AI_LIMIT_STRICT = "0";
    assert.equal(await aiLimit(req("10.9.0.4"), "chat", t), null);
    // 有共用計數器（測試用的 store）時嚴格模式不擋正常請求
    process.env.AI_LIMIT_STRICT = "1";
    const counts = new Map(), store = async k => { counts.set(k, (counts.get(k) || 0) + 1); return counts.get(k); };
    assert.equal(await aiLimit(req("10.9.0.5"), "chat", t, store), null);
  } finally {
    console.warn = warn; mem.clear();
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});

// ---------- P0-D-2：後端 AI 秒級緊急停用開關（aiKilled + api/[route].js） ----------
const KILL_ENV_KEYS = ["AI_DISABLED", "KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"];

async function withCleanKillEnv(overrides, fn) {
  const saved = Object.fromEntries(KILL_ENV_KEYS.map(k => [k, process.env[k]]));
  for (const k of KILL_ENV_KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(overrides || {})) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  resetAiKillCache();
  try {
    return await fn();
  } finally {
    resetAiKillCache();
    for (const k of KILL_ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
  }
}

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

test("aiKilled：AI_DISABLED=1 立即擋（不打 KV、不受快取影響）；其他值不由此條件擋", async () => {
  await withCleanKillEnv({}, async () => {
    const t = 1700000000000;
    let kvCalls = 0;
    const kvGet = async () => { kvCalls++; return null; };

    // 先讓快取記住 false
    assert.equal(await aiKilled({}, t, kvGet), false);
    assert.equal(kvCalls, 1);

    // AI_DISABLED=1 立即回 true，且不打 KV、不受既有 false 快取影響
    assert.equal(await aiKilled({ AI_DISABLED: "1" }, t + 1000, kvGet), true);
    assert.equal(kvCalls, 1);

    // 非 "1" 值不觸發環境變數停用
    for (const v of [undefined, "", "0", "true", " 1 "]) {
      resetAiKillCache();
      assert.equal(await aiKilled(v === undefined ? {} : { AI_DISABLED: v }, t), false, `AI_DISABLED=${JSON.stringify(v)}`);
    }
  });
});

test("aiKilled：KV ai:off 嚴格值判斷（僅 '1' / 1 / true 擋，其餘放行）與未設 KV 放行", async () => {
  await withCleanKillEnv({}, async () => {
    const t = 1700000000000;
    // 未設旗標且無 KV：直接放行
    assert.equal(await aiKilled({}, t), false);

    // 會觸發停用的嚴格值
    for (const val of ["1", 1, true]) {
      resetAiKillCache();
      let seenKey = null;
      const got = await aiKilled({}, t, async k => { seenKey = k; return val; });
      assert.equal(seenKey, AI_KILL_KEY, "必須讀取 ai:off 鍵");
      assert.equal(got, true, `值 ${JSON.stringify(val)} 應停用 AI`);
    }

    // 不應觸發停用的值
    for (const val of ["0", 0, false, null, undefined, "", "true", "yes", "2", " 1 "]) {
      resetAiKillCache();
      const got = await aiKilled({}, t, async () => val);
      assert.equal(got, false, `值 ${JSON.stringify(val)} 不應停用 AI`);
    }
  });
});

test("aiKilled：30 秒快取有效（30s 內只讀一次 kvGet，滿 30s 重讀並反映最新值）", async () => {
  await withCleanKillEnv({}, async () => {
    const t0 = 1700000000000;
    let calls = 0;
    let current = "1";
    const kvGet = async () => { calls++; return current; };

    assert.equal(AI_KILL_CACHE_MS, 30_000);
    assert.equal(await aiKilled({}, t0, kvGet), true);
    assert.equal(calls, 1);

    // 30 秒內即使遠端值變了仍命中快取，不重呼叫 kvGet
    current = null;
    assert.equal(await aiKilled({}, t0 + 1, kvGet), true);
    assert.equal(await aiKilled({}, t0 + 29_999, kvGet), true);
    assert.equal(calls, 1, "30 秒內只應呼叫一次 kvGet");

    // 滿 30 秒重讀，反映最新值 false
    assert.equal(await aiKilled({}, t0 + 30_000, kvGet), false);
    assert.equal(calls, 2, "過 30 秒應重讀 kvGet");

    // 再 29,999ms 內快取維持 false
    current = "1";
    assert.equal(await aiKilled({}, t0 + 59_999, kvGet), false);
    assert.equal(calls, 2);

    // 再過 30 秒重讀，重新開啟停用
    assert.equal(await aiKilled({}, t0 + 60_000, kvGet), true);
    assert.equal(calls, 3);
  });
});

test("aiKilled：KV 拋錯或逾時採 fail-open + 5 秒短快取（5s 內不重打 kvGet，滿 5s 自動重試恢復不鎖 30s）", async () => {
  await withCleanKillEnv({}, async () => {
    const t = 1700000000000;
    const warns = [];
    const origWarn = console.warn;
    console.warn = (...args) => { warns.push(args.join(" ")); };
    try {
      assert.equal(AI_KILL_ERR_CACHE_MS, 5_000);
      let calls = 0;
      let shouldFail = true;
      const timeoutErr = Object.assign(new Error("KV read timeout"), { name: "TimeoutError" });
      const kvGet = async () => {
        calls++;
        if (shouldFail) throw timeoutErr;
        return "1";
      };

      // 無先前快取時遇錯：fail-open 回 false 並記錄警示
      assert.equal(await aiKilled({}, t, kvGet), false, "無先前快取且 KV 異常應 fail-open 放行");
      assert.equal(calls, 1);
      assert.equal(warns.length, 1, "必須記錄一次錯誤警示日誌，不可靜默吞錯");
      assert.match(warns[0], /aiKilled/);
      assert.match(warns[0], /KV read timeout/);

      // 5 秒短快取內不重打 kvGet（避免故障期間每次請求連卡逾時）
      shouldFail = false;
      assert.equal(await aiKilled({}, t + 1, kvGet), false);
      assert.equal(await aiKilled({}, t + 4_999, kvGet), false);
      assert.equal(calls, 1, "錯誤 5 秒內不應重複呼叫 kvGet");

      // 滿 5 秒即重試（不鎖 30 秒），成功恢復並反映最新 ai:off="1"
      assert.equal(await aiKilled({}, t + 5_000, kvGet), true);
      assert.equal(calls, 2, "滿 5 秒應重新嘗試 kvGet 並恢復偵測");

      // 恢復成功後重新套用正常 30 秒快取
      assert.equal(await aiKilled({}, t + 34_999, kvGet), true);
      assert.equal(calls, 2);
    } finally {
      console.warn = origWarn;
    }
  });
});

test("aiKilled：stale-on-error（ai:off='1' 生效後滿 30s 遇 KV 拋錯維持回 true，5s 後重試並於恢復後可解除）", async () => {
  await withCleanKillEnv({}, async () => {
    const t0 = 1700000000000;
    const warns = [];
    const origWarn = console.warn;
    console.warn = (...args) => { warns.push(args.join(" ")); };
    try {
      let calls = 0;
      let state = "on"; // "on" | "err" | "off"
      const kvGet = async () => {
        calls++;
        if (state === "err") throw new Error("Upstash transient failure");
        return state === "on" ? "1" : null;
      };

      // 1. 正常讀到 ai:off="1"，開關生效（快取 30 秒）
      assert.equal(await aiKilled({}, t0, kvGet), true);
      assert.equal(calls, 1);

      // 2. 滿 30 秒重讀時 KV 瞬斷：沿用先前 true（stale-on-error），不可解除已啟動的停用開關
      state = "err";
      assert.equal(await aiKilled({}, t0 + 30_000, kvGet), true, "已啟動停用遇 KV 異常應沿用 true");
      assert.equal(calls, 2);
      assert.equal(warns.length, 1);
      assert.match(warns[0], /aiKilled/);
      assert.match(warns[0], /Upstash transient failure/);

      // 3. 錯誤 5 秒內命中短快取（仍回 true、不重打 kvGet）
      assert.equal(await aiKilled({}, t0 + 34_999, kvGet), true);
      assert.equal(calls, 2);

      // 4. 滿 5 秒再次嘗試，若 KV 仍失敗則繼續沿用 true 並再記一次警示
      assert.equal(await aiKilled({}, t0 + 35_000, kvGet), true);
      assert.equal(calls, 3);
      assert.equal(warns.length, 2);

      // 5. 再過 5 秒 KV 恢復且已 DEL ai:off（回 null）→ 解除停用回 false
      state = "off";
      assert.equal(await aiKilled({}, t0 + 40_000, kvGet), false);
      assert.equal(calls, 4);

      // 6. 原值為 false 後再過 30 秒遇 KV 失敗 → fail-open 回 false（不誤鎖）
      state = "err";
      assert.equal(await aiKilled({}, t0 + 70_000, kvGet), false);
      assert.equal(calls, 5);
      assert.equal(warns.length, 3);
    } finally {
      console.warn = origWarn;
    }
  });
});

test("aiKilled：真實 kv('GET', 'ai:off') 路徑（以 mock fetch 模擬 Upstash REST，不連外網）", async () => {
  const origFetch = globalThis.fetch;
  const origWarn = console.warn;
  const seen = [];
  const warns = [];
  let mode = "on";
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), body: JSON.parse(init.body) });
    if (mode === "err") return new Response(JSON.stringify({ error: "boom" }), { status: 500 });
    return new Response(JSON.stringify({ result: mode === "on" ? "1" : null }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  console.warn = (...a) => { warns.push(a.join(" ")); };
  try {
    await withCleanKillEnv({ KV_REST_API_URL: "https://kv.example.invalid", KV_REST_API_TOKEN: "tok" }, async () => {
      const t = 1700000000000;
      assert.equal(await aiKilled(process.env, t), true);
      assert.deepEqual(seen[0].body, ["GET", "ai:off"]);
      // 30 秒內不重打 fetch
      assert.equal(await aiKilled(process.env, t + 10_000), true);
      assert.equal(seen.length, 1);

      // 過期後回 null -> false
      mode = "off";
      assert.equal(await aiKilled(process.env, t + 30_000), false);
      assert.equal(seen.length, 2);

      // HTTP 500 -> fail-open + 記警示
      mode = "err";
      assert.equal(await aiKilled(process.env, t + 60_000), false);
      assert.equal(warns.length, 1);
    });
  } finally {
    globalThis.fetch = origFetch;
    console.warn = origWarn;
  }
});

test("api/[route].js dispatch：AI 停用時 POST AI 路由回 503 + no-store 且不扣 aiLimit；GET 與非 AI 路由不受影響", async () => {
  const AI_NAMES = ["chat", "chart-read", "import", "podcast", "confai"];
  const calls = {};
  const routes = Object.fromEntries([...AI_NAMES, "sync"].map(n => [
    n,
    async () => ({
      default: async (_req, res) => {
        calls[n] = (calls[n] || 0) + 1;
        return res.status(200).json({ ok: true, route: n });
      },
    }),
  ]));

  // 1. AI_DISABLED=1：所有 POST AI 路由回 503 + Cache-Control: no-store，不進 handler、不扣 aiLimit
  await withCleanKillEnv({ AI_DISABLED: "1" }, async () => {
    mem.clear();
    for (const n of AI_NAMES) {
      const r = mockRes();
      await dispatch({ method: "POST", query: { route: n }, headers: { "x-real-ip": "203.0.113.10" } }, r, { routes });
      assert.equal(r.statusCode, 503, `POST /api/${n} 應回 503`);
      assert.equal(r.headers["cache-control"], "no-store", `POST /api/${n} 必須設 Cache-Control: no-store`);
      assert.deepEqual(r.body, { ok: false, error: "AI 功能暫時關閉，請稍後再試" });
      assert.equal(calls[n], undefined, `POST /api/${n} 不應執行 handler`);
    }
    assert.equal(mem.size, 0, "被停用開關擋下時不得扣減 aiLimit 計數");

    // GET 請求（例如 confai 清單、podcast 搜尋）不受影響
    for (const q of [{ route: "confai", code: "2330" }, { route: "podcast", q: "台積電" }]) {
      const r = mockRes();
      await dispatch({ method: "GET", query: q, headers: {} }, r, { routes });
      assert.equal(r.statusCode, 200, `GET /api/${q.route} 不受 AI 停用影響`);
      assert.equal(r.body?.ok, true);
    }
    assert.equal(calls.confai, 1);
    assert.equal(calls.podcast, 1);

    // 非 AI 路由的 POST（例如 sync）不受影響
    const rSync = mockRes();
    await dispatch({ method: "POST", query: { route: "sync" }, headers: {} }, rSync, { routes });
    assert.equal(rSync.statusCode, 200);
    assert.equal(calls.sync, 1);
  });

  // 2. KV ai:off="1" 經 dispatch 生效：POST /api/chat 回 503 + no-store 且不扣 aiLimit，GET /api/confai 仍回 200
  const origFetch = globalThis.fetch;
  let kvHits = 0;
  globalThis.fetch = async (_url, init) => {
    const cmd = JSON.parse(init.body);
    assert.deepEqual(cmd, ["GET", "ai:off"], "只應讀 ai:off，不應呼叫 aiLimit 的 INCR");
    kvHits++;
    return new Response(JSON.stringify({ result: "1" }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    await withCleanKillEnv({ KV_REST_API_URL: "https://kv.example.invalid", KV_REST_API_TOKEN: "tok" }, async () => {
      mem.clear();
      const rPost = mockRes();
      await dispatch({ method: "POST", query: { route: "chat" }, headers: { "x-real-ip": "203.0.113.11" } }, rPost, { routes });
      assert.equal(rPost.statusCode, 503);
      assert.equal(rPost.headers["cache-control"], "no-store");
      assert.deepEqual(rPost.body, { ok: false, error: "AI 功能暫時關閉，請稍後再試" });
      assert.equal(calls.chat, undefined);
      assert.equal(kvHits, 1);
      assert.equal(mem.size, 0);

      const rGet = mockRes();
      await dispatch({ method: "GET", query: { route: "confai", code: "2330" }, headers: {} }, rGet, { routes });
      assert.equal(rGet.statusCode, 200);
      assert.equal(calls.confai, 2);
    });
  } finally {
    globalThis.fetch = origFetch;
    mem.clear();
  }
});
