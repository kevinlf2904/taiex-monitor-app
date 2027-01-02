// CPU 治理 A（瀏覽器輪詢治理）單元測試：
// 1. 台北 08:30–13:35 交易時段與週末／休市日判斷、下一次開盤喚醒時間計算
// 2. Jitter ±0.5–1 秒範圍驗證
// 3. 失敗指數退避 5 / 10 / 20 / 40 秒上限驗證
// 4. BroadcastChannel 多分頁 leader 選舉、同時啟動競爭裁決、廣播結果、leader 關閉接手、租約過期接手、雙 leader 分裂收斂、隱藏讓位
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const sandbox = { setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, Map, Set, Number, String, Array, Object, Error, Intl, structuredClone };
sandbox.globalThis = sandbox;
vm.runInNewContext(readFileSync(new URL("../learner/poll.js", import.meta.url), "utf8"), sandbox, { filename: "learner/poll.js" });
const KL_POLL = sandbox.KL_POLL;

const at = (d, hm) => new Date(`${d}T${hm}:00+08:00`).getTime();

// 記憶體模擬 BroadcastChannel（所有同頻道實例互通，不送給自己）
function createMockBus() {
  const channels = new Map();
  class MockBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      this.closed = false;
      if (!channels.has(name)) channels.set(name, new Set());
      channels.get(name).add(this);
    }
    postMessage(data) {
      if (this.closed) return;
      const peers = channels.get(this.name) || new Set();
      const cloned = structuredClone(data);
      for (const p of peers) {
        if (p !== this && !p.closed && typeof p.onmessage === "function") {
          p.onmessage({ data: structuredClone(cloned) });
        }
      }
    }
    close() {
      this.closed = true;
      channels.get(this.name)?.delete(this);
    }
  }
  return MockBroadcastChannel;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (!fn()) {
    if (Date.now() >= deadline) break;
    await sleep(10);
  }
}

test("台股輪詢視窗：週一～週五 08:30–13:35 台北為 true，其餘與週末、國定假日為 false", () => {
  const tradeDay = () => "trade";
  // 2026-12-16 週三
  assert.equal(KL_POLL.isTwTradingWindow(at("2026-12-16", "08:29"), tradeDay), false, "08:29 尚未開盤");
  assert.equal(KL_POLL.isTwTradingWindow(at("2026-12-16", "08:30"), tradeDay), true, "08:30 試撮開始");
  assert.equal(KL_POLL.isTwTradingWindow(at("2026-12-16", "09:00"), tradeDay), true, "09:00 開盤");
  assert.equal(KL_POLL.isTwTradingWindow(at("2026-12-16", "13:35"), tradeDay), true, "13:35 收盤邊界");
  assert.equal(KL_POLL.isTwTradingWindow(at("2026-12-16", "13:36"), tradeDay), false, "13:36 收盤後");
  assert.equal(KL_POLL.isTwTradingWindow(at("2026-12-16", "21:00"), tradeDay), false, "晚間");
  // 2026-12-19 週六、2026-12-20 週日
  assert.equal(KL_POLL.isTwTradingWindow(at("2026-12-19", "10:00"), tradeDay), false, "週六");
  assert.equal(KL_POLL.isTwTradingWindow(at("2026-12-20", "10:00"), tradeDay), false, "週日");
  // 平日國定假日
  assert.equal(KL_POLL.isTwTradingWindow(at("2026-12-16", "10:00"), () => "closed"), false, "平日休市日");
  // 休市日表未載入（unknown）時在 08:30–13:35 仍允許進入視窗（由 schedule 降頻 30s）
  assert.equal(KL_POLL.isTwTradingWindow(at("2026-12-16", "10:00"), () => "unknown"), true, "unknown 平日盤中");
});

test("msUntilNextTwOpen：正確算出下一個交易日 08:30 台北（跨夜、跨週末、跳過國定假日）", () => {
  const tradeDay = () => "trade";
  assert.equal(KL_POLL.msUntilNextTwOpen(at("2026-12-16", "08:20"), tradeDay), 10 * 60e3, "同日開盤前 10 分鐘");
  assert.equal(KL_POLL.msUntilNextTwOpen(at("2026-12-16", "14:00"), tradeDay), 18.5 * 3600e3, "收盤後到隔日 08:30");
  // 週五 14:00 → 跳過週六日 → 週一 08:30 = 66.5 小時
  assert.equal(KL_POLL.msUntilNextTwOpen(at("2026-12-18", "14:00"), tradeDay), 66.5 * 3600e3, "週五收盤後跨週末到週一");
  // 週六 10:00 → 週一 08:30 = 46.5 小時
  assert.equal(KL_POLL.msUntilNextTwOpen(at("2026-12-19", "10:00"), tradeDay), 46.5 * 3600e3, "週六到週一");
  // 跳過週四休市日（2026-12-17）→ 週五 08:30
  const holThu = d => (new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10) === "2026-12-17" ? "closed" : "trade");
  assert.equal(KL_POLL.msUntilNextTwOpen(at("2026-12-16", "14:00"), holThu), (18.5 + 24) * 3600e3, "跳過平日休市日");
});

test("Jitter ±0.5–1 秒：每次抖動都在 [base-1000, base+1000] 且偏移量在 [500, 1000]", () => {
  let seed = 42;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let neg = 0, pos = 0;
  for (let i = 0; i < 200; i++) {
    const d = KL_POLL.applyJitter(5000, rand);
    const diff = d - 5000;
    assert.ok(Math.abs(diff) >= 500 && Math.abs(diff) <= 1000, `偏移量應在 500–1000ms，實際 ${diff}`);
    if (diff < 0) neg++; else pos++;
  }
  assert.ok(neg > 0 && pos > 0, "正負方向抖動都要出現");
  // 邊界：baseMs 很小時下限 1000ms
  assert.ok(KL_POLL.applyJitter(1000, () => 0) >= 1000);
});

test("失敗指數退避：5 / 10 / 20 / 40 秒（上限 40 秒）", () => {
  assert.equal(KL_POLL.backoffBase(0), 0);
  assert.equal(KL_POLL.backoffBase(1), 5000);
  assert.equal(KL_POLL.backoffBase(2), 10000);
  assert.equal(KL_POLL.backoffBase(3), 20000);
  assert.equal(KL_POLL.backoffBase(4), 40000);
  assert.equal(KL_POLL.backoffBase(10), 40000, "上限鎖在 40 秒");
  const d1 = KL_POLL.backoffDelay(1, () => 0.5);
  assert.ok(d1 >= 4000 && d1 <= 6000, `第 1 次退避含 jitter 應在 4–6 秒，實際 ${d1}`);
  const d4 = KL_POLL.backoffDelay(4, () => 0.5);
  assert.ok(d4 >= 39000 && d4 <= 41000, `第 4 次退避含 jitter 應在 39–41 秒，實際 ${d4}`);
});

test("多分頁選舉競爭：三個分頁同時啟動，決定性選出唯一 leader 並廣播資料給 follower", async () => {
  const MockBC = createMockBus();
  const got = { a: [], b: [], c: [] };
  const mk = id => KL_POLL.createLeaderElector({
    channelName: "test-race",
    tabId: id,
    BroadcastChannel: MockBC,
    leaseMs: 400,
    heartbeatMs: 120,
    electionWaitMs: 40,
    checkMs: 50,
    onData: payload => got[id].push(payload),
  });
  const A = mk("a"), B = mk("b"), C = mk("c");
  try {
    A.start(["2330"]);
    B.start(["2317"]);
    C.start(["2454"]);
    await sleep(160);
    const leaders = [A, B, C].filter(x => x.isLeader());
    assert.equal(leaders.length, 1, "只能有唯一一位 leader");
    assert.equal(leaders[0].tabId, "a", "同 epoch 時字典序最小 tabId 勝出");
    assert.equal(B.getRole(), "follower");
    assert.equal(C.getRole(), "follower");
    assert.deepEqual([...A.getPeerCodes()].sort(), ["2317", "2454"], "leader 收到所有 follower 需要的代號");

    assert.equal(A.broadcastData({ ok: true, price: 1050 }), true);
    assert.equal(B.broadcastData({ ok: true, price: 999 }), false, "follower 不得廣播");
    assert.equal(got.b.length, 1);
    assert.equal(got.b[0].price, 1050);
    assert.equal(got.c.length, 1);
    assert.equal(got.c[0].price, 1050);
  } finally {
    A.destroy(); B.destroy(); C.destroy();
  }
});

test("leader 關閉／隱藏（RESIGN）後，follower 自動接手成為新 leader", async () => {
  const MockBC = createMockBus();
  const A = KL_POLL.createLeaderElector({
    channelName: "test-resign",
    tabId: "tab-1",
    BroadcastChannel: MockBC,
    leaseMs: 500,
    heartbeatMs: 150,
    electionWaitMs: 35,
    checkMs: 40,
    rand: () => 0.1,
  });
  const B = KL_POLL.createLeaderElector({
    channelName: "test-resign",
    tabId: "tab-2",
    BroadcastChannel: MockBC,
    leaseMs: 500,
    heartbeatMs: 150,
    electionWaitMs: 35,
    checkMs: 40,
    rand: () => 0.1,
  });
  try {
    A.start();
    await sleep(160);
    assert.equal(A.isLeader(), true);
    B.start();
    await sleep(60);
    assert.equal(B.getRole(), "follower");

    // A 隱藏或關閉（發送 RESIGN）
    A.pause("hidden");
    assert.equal(A.getRole(), "idle");
    await sleep(200);
    assert.equal(B.isLeader(), true, "B 應自動接手成為 leader");
  } finally {
    A.destroy(); B.destroy();
  }
});

test("leader 無預警卡死（未送 RESIGN）時，follower 在租約過期後自動接手", async () => {
  const MockBC = createMockBus();
  let now = 10000;
  // 模擬 A 成為 leader 後直接斷線（不送 RESIGN，停止 heartbeat）
  const rawA = new MockBC("test-lease");
  const B = KL_POLL.createLeaderElector({
    channelName: "test-lease",
    tabId: "tab-b",
    BroadcastChannel: MockBC,
    leaseMs: 200,
    heartbeatMs: 80,
    electionWaitMs: 30,
    checkMs: 30,
    now: () => now,
  });
  try {
    rawA.onmessage = ev => {
      if (ev.data?.type === "HELLO") {
        rawA.postMessage({ type: "HEARTBEAT", tabId: "tab-a", epoch: 1, leaseMs: 200, ts: now });
      }
    };
    B.start();
    await sleep(50);
    assert.equal(B.getRole(), "follower", "B 收到 A 的 heartbeat 成為 follower");

    // A 停止回應（模擬當機），時間推進超過租約 200ms
    rawA.onmessage = null;
    now += 250;
    await sleep(120);
    assert.equal(B.isLeader(), true, "租約過期後 B 應自動接手成為 leader");
    assert.ok(B.getState().epoch >= 2, "接手後 epoch 遞增");
  } finally {
    rawA.close();
    B.destroy();
  }
});

test("無 BroadcastChannel 環境退化為單機模式（不拋錯、直接當 leader）", () => {
  const orig = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = undefined;
  try {
    const E = KL_POLL.createLeaderElector({ BroadcastChannel: null });
    E.start();
    assert.equal(E.isLeader(), true);
    E.pause("hidden");
    assert.equal(E.getRole(), "idle");
    E.destroy();
  } finally {
    globalThis.BroadcastChannel = orig;
  }
});

test("P1-2：destroy() 後呼叫 start() 可重建頻道並恢復選舉（bfcache 保護）", async () => {
  const MockBC = createMockBus();
  const A = KL_POLL.createLeaderElector({
    channelName: "test-rebuild",
    tabId: "tab-a",
    BroadcastChannel: MockBC,
    leaseMs: 400,
    heartbeatMs: 120,
    electionWaitMs: 30,
    checkMs: 40,
  });
  try {
    A.start(["2330"]);
    await waitUntil(() => A.isLeader());
    assert.equal(A.isLeader(), true);
    A.destroy();
    assert.equal(A.getRole(), "idle");
    assert.equal(A.isActive(), false);
    // 重建後可再次成為 leader 並正常廣播
    A.start(["2330"]);
    await waitUntil(() => A.isLeader());
    assert.equal(A.isLeader(), true, "destroy 後 start() 應能重建並再次成為 leader");
    assert.equal(A.broadcastData({ ok: true }), true, "重建後應可正常廣播");
  } finally {
    A.destroy();
  }
});

test("P1-3：follower WANT_CODES 持續續約，跨越 2 分鐘後 leader 仍保留 follower 代號", async () => {
  const MockBC = createMockBus();
  let now = 100000;
  let bCodes = ["2317", "2454"];
  const A = KL_POLL.createLeaderElector({
    channelName: "test-renew-2m",
    tabId: "a",
    BroadcastChannel: MockBC,
    leaseMs: 8000,
    heartbeatMs: 40,
    electionWaitMs: 25,
    checkMs: 40,
    now: () => now,
  });
  const B = KL_POLL.createLeaderElector({
    channelName: "test-renew-2m",
    tabId: "b",
    BroadcastChannel: MockBC,
    leaseMs: 8000,
    heartbeatMs: 40,
    electionWaitMs: 25,
    checkMs: 40,
    codesRenewMs: 35,
    getCodes: () => bCodes,
    now: () => now,
  });
  try {
    A.start(["2330"]);
    await waitUntil(() => A.isLeader());
    assert.equal(A.isLeader(), true);
    B.start(bCodes);
    await waitUntil(() => B.getRole() === "follower");
    assert.equal(B.getRole(), "follower");
    assert.deepEqual([...A.getPeerCodes()].sort(), ["2317", "2454"]);

    // 模擬 2 分鐘（120 秒）：分 12 段各推進 10 秒，每段等待續約計時器觸發
    for (let step = 0; step < 12; step++) {
      now += 10000;
      await sleep(50);
    }
    assert.deepEqual([...A.getPeerCodes()].sort(), ["2317", "2454"], "2 分鐘後 leader 仍應保有 follower 代號");
    assert.equal(A.isLeader(), true, "leader 應維持穩定");
    assert.equal(B.getRole(), "follower", "follower 應維持穩定");
  } finally {
    A.destroy(); B.destroy();
  }
});

test("P1-4：isEligible 變 false 時，leader 於心跳檢查主動讓位給 follower", async () => {
  const MockBC = createMockBus();
  let aEligible = true;
  const A = KL_POLL.createLeaderElector({
    channelName: "test-elig",
    tabId: "a",
    BroadcastChannel: MockBC,
    leaseMs: 400,
    heartbeatMs: 40,
    electionWaitMs: 25,
    checkMs: 30,
    isEligible: () => aEligible,
    rand: () => 0.1,
  });
  const B = KL_POLL.createLeaderElector({
    channelName: "test-elig",
    tabId: "b",
    BroadcastChannel: MockBC,
    leaseMs: 400,
    heartbeatMs: 40,
    electionWaitMs: 25,
    checkMs: 30,
    rand: () => 0.1,
  });
  try {
    A.start();
    await sleep(80);
    assert.equal(A.isLeader(), true);
    B.start();
    await sleep(50);
    assert.equal(B.getRole(), "follower");

    aEligible = false;
    await sleep(200);
    assert.equal(A.getRole(), "idle", "ineligible 的 leader 應讓位轉為 idle");
    assert.equal(B.isLeader(), true, "follower 應自動接手成為新 leader");
  } finally {
    A.destroy(); B.destroy();
  }
});

test("P2-1 / P2-2 / P2-3：HEARTBEAT 驗 epoch/tabId、RESIGN 只認目前 leader、CLAIM 不搶占健康 leader", async () => {
  const MockBC = createMockBus();
  let now = 50000;
  const A = KL_POLL.createLeaderElector({
    channelName: "test-p2",
    tabId: "b-leader",
    BroadcastChannel: MockBC,
    leaseMs: 5000,
    heartbeatMs: 200,
    electionWaitMs: 30,
    checkMs: 50,
    now: () => now,
  });
  const F = KL_POLL.createLeaderElector({
    channelName: "test-p2",
    tabId: "c-follower",
    BroadcastChannel: MockBC,
    leaseMs: 5000,
    heartbeatMs: 200,
    electionWaitMs: 30,
    checkMs: 50,
    now: () => now,
  });
  const rogue = new MockBC("test-p2");
  try {
    A.start();
    await sleep(90);
    assert.equal(A.isLeader(), true);
    F.start();
    await sleep(50);
    assert.equal(F.getRole(), "follower");
    assert.equal(F.getState().leaderId, "b-leader");
    const initEpoch = A.getState().epoch;

    // P2-3：新分頁發較高 epoch 的 CLAIM，不應搶占心跳正常的 leader A，也不應讓 follower F 變心
    rogue.postMessage({ type: "CLAIM", tabId: "a-intruder", epoch: initEpoch + 1, ts: now });
    await sleep(40);
    assert.equal(A.isLeader(), true, "健康 leader 不得被 CLAIM 搶占");
    assert.ok(A.getState().epoch > initEpoch + 1, "健康 leader 應拉高 epoch 重申領導權");
    assert.equal(F.getRole(), "follower");
    assert.equal(F.getState().leaderId, "b-leader", "租約有效期間 follower 不應轉向 claimant");

    // P2-1：過期 epoch 的 HEARTBEAT 不得劫持 follower F
    rogue.postMessage({ type: "HEARTBEAT", tabId: "a-stale", epoch: 1, leaseMs: 5000, ts: now });
    await sleep(30);
    assert.equal(F.getState().leaderId, "b-leader", "過期 epoch 的 HEARTBEAT 不得劫持 follower");

    // P2-2：非目前 leader 送出的 RESIGN 不得觸發 follower F 重新選舉
    rogue.postMessage({ type: "RESIGN", tabId: "z-not-leader", epoch: A.getState().epoch + 5, ts: now });
    await sleep(160);
    assert.equal(F.getRole(), "follower", "非目前 leader 的 RESIGN 不得讓 follower 發起選舉");
    assert.equal(F.getState().leaderId, "b-leader");
    assert.equal(A.isLeader(), true);
  } finally {
    rogue.close();
    A.destroy(); F.destroy();
  }
});

// 建立具備確定性 fake timer 的 poll.js 沙盒（不依賴真實牆上時間）
function loadPollWithFakeTimers() {
  let now = 1000000;
  let nextId = 1;
  const tasks = new Map();
  function fakeSetTimeout(fn, delay = 0) {
    const id = nextId++;
    tasks.set(id, { id, fn, at: now + Math.max(0, Number(delay) || 0), interval: null });
    return id;
  }
  function fakeClearTimeout(id) {
    tasks.delete(id);
  }
  function fakeSetInterval(fn, delay = 0) {
    const id = nextId++;
    const ms = Math.max(1, Number(delay) || 0);
    tasks.set(id, { id, fn, at: now + ms, interval: ms });
    return id;
  }
  function fakeClearInterval(id) {
    tasks.delete(id);
  }
  function advance(ms) {
    const target = now + ms;
    while (true) {
      let earliest = null;
      for (const t of tasks.values()) {
        if (t.at <= target && (!earliest || t.at < earliest.at || (t.at === earliest.at && t.id < earliest.id))) {
          earliest = t;
        }
      }
      if (!earliest) break;
      now = earliest.at;
      if (earliest.interval != null) {
        earliest.at = now + earliest.interval;
      } else {
        tasks.delete(earliest.id);
      }
      earliest.fn();
    }
    now = target;
  }
  const sb = {
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    setInterval: fakeSetInterval,
    clearInterval: fakeClearInterval,
    Date, Math, Map, Set, Number, String, Array, Object, Error, Intl, structuredClone,
  };
  sb.globalThis = sb;
  vm.runInNewContext(readFileSync(new URL("../learner/poll.js", import.meta.url), "utf8"), sb, { filename: "learner/poll.js" });
  return { KL_POLL: sb.KL_POLL, advance, getNow: () => now, timerCount: () => tasks.size };
}

test("R2-P1：同 leader HEARTBEAT（2.5s < 12s）不重設 codesTimer，fake timer 跨 45 秒仍持續續約", () => {
  const { KL_POLL: P, advance, getNow } = loadPollWithFakeTimers();
  const MockBC = createMockBus();
  let wantCount = 0;
  let hbCount = 0;
  class SpyBC extends MockBC {
    postMessage(data) {
      if (data?.type === "WANT_CODES") wantCount++;
      if (data?.type === "HEARTBEAT") hbCount++;
      super.postMessage(data);
    }
  }
  const A = P.createLeaderElector({
    channelName: "fake-renew",
    tabId: "a",
    BroadcastChannel: SpyBC,
    leaseMs: 8000,
    heartbeatMs: 2500,
    electionWaitMs: 150,
    checkMs: 1000,
    codesRenewMs: 12000,
    now: getNow,
  });
  const B = P.createLeaderElector({
    channelName: "fake-renew",
    tabId: "b",
    BroadcastChannel: SpyBC,
    leaseMs: 8000,
    heartbeatMs: 2500,
    electionWaitMs: 150,
    checkMs: 1000,
    codesRenewMs: 12000,
    getCodes: () => ["2317", "2454"],
    now: getNow,
  });
  try {
    A.start(["2330"]);
    advance(400);
    assert.equal(A.isLeader(), true);

    B.start(["2317", "2454"]);
    advance(50);
    assert.equal(B.getRole(), "follower");
    assert.deepEqual([...A.getPeerCodes()].sort(), ["2317", "2454"]);

    // 推進 45 秒（超過 30 秒 peerCodes 過期線）：期間 HEARTBEAT 每 2.5s 送一次，codesRenewMs 為 12s
    for (let i = 0; i < 90; i++) advance(500);
    assert.ok(hbCount >= 18, `應收到 >=18 次 HEARTBEAT，實際 ${hbCount}`);
    assert.ok(wantCount >= 3, `HEARTBEAT 不可重設 codesTimer，45 秒內應續約 >=3 次 WANT_CODES，實際 ${wantCount}`);
    assert.deepEqual([...A.getPeerCodes()].sort(), ["2317", "2454"], "45 秒後 leader 仍應保有 follower 代號");
  } finally {
    A.destroy(); B.destroy();
  }
});

test("R2-P2：msUntilNextUsOpen / msUntilNextFutOpen / msUntilNextMarketOpen 計算精確", () => {
  const tradeDay = () => "trade";
  const noUsHol = () => null;
  // 夏令 EDT（2026-10-27 美東 09:30 = 台北 21:30）
  assert.equal(KL_POLL.msUntilNextUsOpen(at("2026-10-27", "21:20"), noUsHol), 10 * 60e3, "EDT 開盤前 10 分鐘");
  // 冬令 EST（2026-12-16 美東 09:30 = 台北 22:30）
  assert.equal(KL_POLL.msUntilNextUsOpen(at("2026-12-16", "22:20"), noUsHol), 10 * 60e3, "EST 開盤前 10 分鐘");
  // 美股假日跳過（2026-12-25 聖誕節休市 → 週一 2026-12-28）
  const xmasHol = iso => (iso === "2026-12-25" ? "聖誕節" : null);
  assert.equal(KL_POLL.msUntilNextUsOpen(at("2026-12-25", "10:00"), xmasHol), at("2026-12-28", "22:30") - at("2026-12-25", "10:00"));

  // 台指期：08:45 日盤、15:00 夜盤
  assert.equal(KL_POLL.msUntilNextFutOpen(at("2026-12-16", "08:40"), tradeDay), 5 * 60e3, "期貨日盤前 5 分鐘");
  assert.equal(KL_POLL.msUntilNextFutOpen(at("2026-12-16", "14:50"), tradeDay), 10 * 60e3, "期貨夜盤前 10 分鐘");
  assert.equal(KL_POLL.msUntilNextFutOpen(at("2026-12-18", "16:00"), tradeDay), at("2026-12-21", "08:45") - at("2026-12-18", "16:00"), "週五夜盤後到週一日盤");

  // 綜合 min(台股, 美股, 期貨)
  assert.equal(
    KL_POLL.msUntilNextMarketOpen({ now: at("2026-12-16", "14:50"), dayStateFn: tradeDay, usHolFn: noUsHol, watchTw: true, watchUs: true, watchFut: true }),
    10 * 60e3,
    "14:50 看期貨時應取最近開盤 15:00（10 分鐘）"
  );
  assert.equal(
    KL_POLL.msUntilNextMarketOpen({ now: at("2026-10-27", "21:20"), dayStateFn: tradeDay, usHolFn: noUsHol, watchTw: true, watchUs: true, watchFut: false }),
    10 * 60e3,
    "21:20 看美股時應取最近開盤 21:30（10 分鐘）"
  );
});

test("R2-P2：RESIGN epoch 嚴格正整數、HEARTBEAT leaseMs 範圍驗證、WANT_CODES 格式數量去重驗證", async () => {
  const MockBC = createMockBus();
  let now = 200000;
  const A = KL_POLL.createLeaderElector({
    channelName: "test-r2-sec",
    tabId: "a-leader",
    BroadcastChannel: MockBC,
    leaseMs: 5000,
    heartbeatMs: 500,
    electionWaitMs: 30,
    checkMs: 50,
    now: () => now,
  });
  const F = KL_POLL.createLeaderElector({
    channelName: "test-r2-sec",
    tabId: "b-follower",
    BroadcastChannel: MockBC,
    leaseMs: 5000,
    heartbeatMs: 500,
    electionWaitMs: 30,
    checkMs: 50,
    now: () => now,
  });
  const bus = new MockBC("test-r2-sec");
  try {
    A.start();
    await sleep(80);
    F.start();
    await sleep(50);
    assert.equal(A.isLeader(), true);
    assert.equal(F.getRole(), "follower");
    const leaderEpoch = A.getState().epoch;

    // 1. RESIGN epoch 非嚴格正整數（0, -1, 1.5, NaN, "99", undefined）一律忽略
    for (const badEpoch of [0, -1, 1.5, NaN, "99", undefined, null]) {
      bus.postMessage({ type: "RESIGN", tabId: "a-leader", epoch: badEpoch, ts: now });
      await sleep(120);
      assert.equal(F.getRole(), "follower", `RESIGN epoch=${String(badEpoch)} 必須被忽略`);
      assert.equal(F.getState().leaderId, "a-leader");
    }

    // 2. HEARTBEAT leaseMs 異常範圍（負數、過小、過大、NaN、字串）應退回預設 leaseMs（5000）
    for (const badLease of [-500, 0, 10, 999999999, Infinity, NaN, "8000"]) {
      bus.postMessage({ type: "HEARTBEAT", tabId: "a-leader", epoch: leaderEpoch, leaseMs: badLease, ts: now });
      assert.equal(F.getState().leaseUntil, now + 5000, `異常 leaseMs=${String(badLease)} 應退回本地 5000ms`);
    }
    // 合法範圍內（例如 12000）可接受
    bus.postMessage({ type: "HEARTBEAT", tabId: "a-leader", epoch: leaderEpoch, leaseMs: 12000, ts: now });
    assert.equal(F.getState().leaseUntil, now + 12000);

    // 3. WANT_CODES 格式、去重、數量上限（40）驗證
    const fiftyCodes = Array.from({ length: 50 }, (_, i) => String(1100 + i));
    bus.postMessage({
      type: "WANT_CODES",
      tabId: "evil-peer",
      codes: ["2330", "2330", "nvda", "2330&evil=1", "../etc", "<script>", "BAD CODE", "", ...fiftyCodes],
      ts: now,
    });
    const peers = A.getPeerCodes();
    assert.equal(peers.length, 40, "單一 peer 最多 40 檔");
    assert.ok(peers.includes("2330") && peers.includes("NVDA"));
    assert.ok(!peers.some(c => c.includes("&") || c.includes("<") || c.includes("..")));
  } finally {
    bus.close();
    A.destroy(); F.destroy();
  }
});

test("R2-P3：leader 收到低 epoch DATA 忽略，收到高 epoch DATA 退位並套用資料", async () => {
  const MockBC = createMockBus();
  let now = 300000;
  const got = [];
  const A = KL_POLL.createLeaderElector({
    channelName: "test-data-epoch",
    tabId: "a-leader",
    BroadcastChannel: MockBC,
    leaseMs: 5000,
    heartbeatMs: 500,
    electionWaitMs: 30,
    checkMs: 50,
    now: () => now,
    onData: payload => got.push(payload),
  });
  const bus = new MockBC("test-data-epoch");
  try {
    A.start();
    await waitUntil(() => A.isLeader());
    assert.equal(A.isLeader(), true);
    const e = A.getState().epoch; // 1

    // 收到同 epoch 但字典序較輸（z-loser > a-leader）的 DATA → 忽略
    bus.postMessage({ type: "DATA", tabId: "z-loser", epoch: e, payload: { px: 111 }, ts: now });
    assert.equal(A.isLeader(), true);
    assert.equal(got.length, 0, "低優先權 DATA 應被忽略");

    // 收到較高 epoch 的 DATA → leader 退位為 follower 並套用資料
    bus.postMessage({ type: "DATA", tabId: "z-newer", epoch: e + 3, payload: { px: 999 }, ts: now });
    assert.equal(A.getRole(), "follower", "收到高 epoch DATA 應退位成 follower");
    assert.equal(A.getState().leaderId, "z-newer");
    assert.equal(A.getState().epoch, e + 3);
    assert.deepEqual(got, [{ px: 999 }]);
  } finally {
    bus.close();
    A.destroy();
  }
});

test("R3-P2：nyDateParts 在無 Intl 環境的 fallback 正確區分冬令 UTC-5 與夏令 UTC-4", () => {
  const sb = {
    console,
    Date,
    Math,
    Number,
    String,
    Array,
    Set,
    Map,
    Intl: undefined,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(readFileSync(new URL("../learner/poll.js", import.meta.url), "utf8"), sb);
  const P = sb.KL_POLL;
  const noUsHol = () => null;
  // 冬令 EST（UTC-5）：2026-12-16 美東 09:30 = 台北 22:30
  assert.equal(P.msUntilNextUsOpen(at("2026-12-16", "22:20"), noUsHol), 10 * 60e3, "無 Intl 冬令 EST 應對準 UTC-5 (台北 22:30)");
  // 夏令 EDT（UTC-4）：2026-10-27 美東 09:30 = 台北 21:30
  assert.equal(P.msUntilNextUsOpen(at("2026-10-27", "21:20"), noUsHol), 10 * 60e3, "無 Intl 夏令 EDT 應對準 UTC-4 (台北 21:30)");
});

// ===== CPU 止血 P0-B：createIdleGate／liveAllowed／readPolicy（注入時鐘，不等真實時間） =====
const plain = (x) => JSON.parse(JSON.stringify(x)); // vm 沙盒物件跨 realm，比對前轉成本 realm 物件

function makeIdleGate(extra = {}) {
  const st = { now: 1_000_000, last: 1_000_000, idle: [], wake: 0 };
  const gate = KL_POLL.createIdleGate({
    now: () => st.now,
    lastAct: () => st.last,
    onIdle: (info) => st.idle.push(plain(info)),
    onWake: () => { st.wake++; },
    ...extra,
  });
  return { st, gate };
}

test("P0-B createIdleGate：預設 15 分鐘，14:59 不觸發、15:00 觸發且 onIdle 只呼叫一次", () => {
  assert.equal(KL_POLL.IDLE_TIMEOUT_MS, 900000);
  assert.equal(KL_POLL.IDLE_CHECK_MS, 30000);
  const { st, gate } = makeIdleGate();
  st.now = st.last + 14 * 60e3 + 59e3;
  assert.equal(gate.check(), false);
  assert.equal(gate.isIdle(), false);
  assert.equal(st.idle.length, 0);
  st.now = st.last + 15 * 60e3;
  assert.equal(gate.check(), true);
  assert.equal(gate.isIdle(), true);
  assert.deepEqual(st.idle, [{ keepAlive: false }]);
  // 閒置中再檢查不重複觸發
  st.now += 30e3;
  assert.equal(gate.check(), false);
  assert.equal(st.idle.length, 1);
});

test("P0-B createIdleGate：lastAct 期間更新（例如 iframe 有操作）會延後閒置判定", () => {
  const { st, gate } = makeIdleGate();
  st.now = st.last + 10 * 60e3;
  st.last = st.now; // 10 分鐘時有操作
  st.now = st.last + 14 * 60e3 + 59e3;
  assert.equal(gate.check(), false);
  st.now = st.last + 15 * 60e3;
  assert.equal(gate.check(), true);
});

test("P0-B createIdleGate：喚醒只觸發一次 onWake，連續多個操作事件不重複喚醒", () => {
  const { st, gate } = makeIdleGate();
  // 非閒置時操作不喚醒
  assert.equal(gate.activity(), false);
  assert.equal(st.wake, 0);
  st.now = st.last + 15 * 60e3;
  gate.check();
  assert.equal(gate.isIdle(), true);
  st.last = st.now;
  assert.equal(gate.activity(), true);
  for (let i = 0; i < 10; i++) assert.equal(gate.activity(), false); // pointerdown、keydown、wheel… 連續事件
  assert.equal(st.wake, 1);
  assert.equal(gate.isIdle(), false);
  // 再次閒置後可再喚醒一次
  st.now = st.last + 15 * 60e3;
  assert.equal(gate.check(), true);
  gate.activity(); gate.activity();
  assert.equal(st.wake, 2);
  assert.equal(st.idle.length, 2);
});

test("P0-B createIdleGate：timeoutMs 可注入；非法值回預設 15 分鐘", () => {
  const { st, gate } = makeIdleGate({ timeoutMs: 1000 });
  st.now = st.last + 999;
  assert.equal(gate.check(), false);
  st.now = st.last + 1000;
  assert.equal(gate.check(), true);
  for (const bad of [0, -1, NaN, Infinity, "900"]) {
    const g = makeIdleGate({ timeoutMs: bad });
    g.st.now = g.st.last + 15 * 60e3 - 1;
    assert.equal(g.gate.check(), false, `timeoutMs=${String(bad)}`);
    g.st.now = g.st.last + 15 * 60e3;
    assert.equal(g.gate.check(), true, `timeoutMs=${String(bad)}`);
  }
});

test("P0-B createIdleGate：無提醒規則閒置時 pollMs 回 null（停止）；非閒置回原間隔", () => {
  const { st, gate } = makeIdleGate();
  assert.equal(gate.pollMs(5000), 5000);
  st.now = st.last + 15 * 60e3;
  gate.check();
  assert.equal(gate.pollMs(5000), null);
  gate.activity();
  assert.equal(gate.pollMs(5000), 5000);
});

test("P0-B createIdleGate：有到價提醒／盤中監控規則（keepAlive）閒置時降為每 60 秒，不完全停", () => {
  let rules = true;
  const { st, gate } = makeIdleGate({ keepAlive: () => rules });
  assert.equal(KL_POLL.IDLE_KEEPALIVE_MS, 60000);
  assert.equal(gate.pollMs(5000), 5000); // 非閒置不受影響
  st.now = st.last + 15 * 60e3;
  gate.check();
  assert.deepEqual(st.idle, [{ keepAlive: true }]);
  assert.equal(gate.pollMs(5000), 60000);
  assert.equal(gate.pollMs(120000), 120000); // 只能變慢
  assert.equal(gate.pollMs(undefined), 60000);
  rules = false; // 規則關掉後即時改為停止
  assert.equal(gate.pollMs(5000), null);
  // P0-C（#543 P3-2）：keepAlive 丟例外改視為有規則（維持 60 秒低頻、不靜默停詢）；回非 true 值仍視為沒有規則
  const errs2 = [];
  const g2 = makeIdleGate({ keepAlive: () => { throw new Error("x"); }, onError: (where) => errs2.push(where) });
  g2.st.now = g2.st.last + 15 * 60e3; g2.gate.check();
  assert.equal(g2.gate.pollMs(5000), 60000);
  assert.deepEqual(g2.st.idle, [{ keepAlive: true }]);
  assert.ok(errs2.length >= 1 && errs2.every(w => w === "keepAlive"), "keepAlive 例外要經 onError 記錄");
  const g3 = makeIdleGate({ keepAlive: () => 1 });
  g3.st.now = g3.st.last + 15 * 60e3; g3.gate.check();
  assert.equal(g3.gate.pollMs(5000), null);
  // idleIntervalMs 可調
  const g4 = makeIdleGate({ keepAlive: () => true, idleIntervalMs: 90000 });
  g4.st.now = g4.st.last + 15 * 60e3; g4.gate.check();
  assert.equal(g4.gate.pollMs(5000), 90000);
});

test("P0-B createIdleGate：lastAct 回非數字時不會因此提早判定閒置", () => {
  const { st, gate } = makeIdleGate({ lastAct: () => undefined });
  st.now += 15 * 60e3 - 1;
  assert.equal(gate.check(), false);
  assert.equal(gate.isIdle(), false);
});

// ===== CPU 止血 P0-C：#543 審查 3 項 P3 =====
test("P0-C P3-1 createIdleGate：activity() 記下喚醒時間，外部 lastAct 沒更新也不會醒來馬上又閒置", () => {
  const { st, gate } = makeIdleGate(); // st.last 停在 1_000_000 不更新
  st.now = st.last + 15 * 60e3;
  assert.equal(gate.check(), true);
  assert.equal(gate.activity(), true);
  assert.equal(st.wake, 1);
  assert.equal(gate.lastActAt(), st.now, "喚醒時間應記在閘門內");
  st.now += 30e3; // 下一次 30 秒檢查
  assert.equal(gate.check(), false, "剛喚醒 30 秒內不可再判閒置");
  assert.equal(gate.isIdle(), false);
  assert.equal(gate.pollMs(5000), 5000, "醒來後恢復原間隔");
  // 從喚醒時間起算 15 分鐘才再閒置；非閒置時的 activity() 也會延後
  st.now = st.now - 30e3 + 10 * 60e3;
  assert.equal(gate.activity(), false);
  st.now += 15 * 60e3 - 1;
  assert.equal(gate.check(), false);
  st.now += 1;
  assert.equal(gate.check(), true);
  assert.equal(st.wake, 1);
  assert.equal(st.idle.length, 2);
});

test("P0-C P3-1 createIdleGate：外部 lastAct 比喚醒時間新時以外部為準（取較新的）", () => {
  const { st, gate } = makeIdleGate();
  st.now = st.last + 15 * 60e3; gate.check(); gate.activity();
  const woke = st.now;
  st.last = woke + 5 * 60e3; // iframe 之後又有操作
  st.now = woke + 15 * 60e3;
  assert.equal(gate.check(), false);
  st.now = st.last + 15 * 60e3;
  assert.equal(gate.check(), true);
});

test("P0-C P3-2 createIdleGate：keepAlive 丟例外視為保活並記錄錯誤，不可被吞成停止", () => {
  const errs = [];
  let boom = true;
  const { st, gate } = makeIdleGate({ keepAlive: () => { if (boom) throw new Error("rules broken"); return false; }, onError: (where, e) => errs.push([where, e && e.message]) });
  st.now = st.last + 15 * 60e3;
  assert.equal(gate.check(), true);
  assert.deepEqual(st.idle, [{ keepAlive: true }], "onIdle 快照應為保活");
  assert.equal(gate.keepAlive(), true);
  assert.equal(gate.pollMs(5000), 60000, "例外時維持 60 秒低頻");
  assert.notEqual(gate.pollMs(5000), null);
  assert.ok(errs.length >= 2 && errs.every(([w, m]) => w === "keepAlive" && m === "rules broken"), "每次例外都要經 onError 記錄");
  boom = false; // 規則判斷恢復正常且沒有規則 → 停止
  assert.equal(gate.pollMs(5000), null);
  // onError 本身丟例外也不會中斷
  const g2 = makeIdleGate({ keepAlive: () => { throw new Error("x"); }, onError: () => { throw new Error("y"); } });
  g2.st.now = g2.st.last + 15 * 60e3;
  assert.equal(g2.gate.check(), true);
  assert.equal(g2.gate.pollMs(5000), 60000);
});

test("P0-C P3-2 createIdleGate：未給 onError 時預設 console.warn 且同一處只警告一次", () => {
  const warns = [];
  const orig = sandbox.console; // vm 沙盒裡的 console
  sandbox.console = { warn: (...a) => warns.push(a.map(String).join(" ")) };
  try {
    const { st, gate } = makeIdleGate({ keepAlive: () => { throw new Error("x"); }, onError: undefined });
    st.now = st.last + 15 * 60e3; gate.check();
    gate.pollMs(5000); gate.pollMs(5000);
    assert.equal(warns.filter(w => w.includes("keepAlive")).length, 1);
  } finally { sandbox.console = orig; }
});

test("P0-C P3-3 createIdleGate：lastAct 非有限數字（undefined／null／NaN／Infinity／字串）仍會在 15 分鐘後閒置", () => {
  for (const bad of [undefined, null, NaN, Infinity, -Infinity, "abc", {}]) {
    const { st, gate } = makeIdleGate({ lastAct: () => bad });
    st.now += 15 * 60e3 - 1;
    assert.equal(gate.check(), false, `lastAct=${String(bad)} 14:59`);
    st.now += 1;
    assert.equal(gate.check(), true, `lastAct=${String(bad)} 不可永遠不閒置`);
    assert.equal(gate.pollMs(5000), null);
    // 以閘門自己記的操作時間繼續運作
    assert.equal(gate.activity(), true);
    st.now += 15 * 60e3 - 1;
    assert.equal(gate.check(), false);
    st.now += 1;
    assert.equal(gate.check(), true);
  }
});

test("P0-C P3-3 createIdleGate：lastAct 丟例外不中斷 check()、記錄錯誤且仍會閒置；沒給 lastAct 也會閒置", () => {
  const errs = [];
  const { st, gate } = makeIdleGate({ lastAct: () => { throw new Error("no klPollAct"); }, onError: (w) => errs.push(w) });
  st.now += 15 * 60e3 - 1;
  assert.doesNotThrow(() => gate.check());
  assert.equal(gate.isIdle(), false);
  st.now += 1;
  assert.equal(gate.check(), true);
  assert.ok(errs.length >= 1 && errs.every(w => w === "lastAct"));
  const g2 = makeIdleGate({ lastAct: undefined });
  g2.st.now += 15 * 60e3;
  assert.equal(g2.gate.check(), true, "沒給 lastAct 時以建立時間起算");
});

test("P0-C createLiveGuard：正式網域盤中回原間隔；預覽網址一律不自動輪詢", () => {
  const st = { now: 1_000_000, last: 1_000_000 };
  const g = KL_POLL.createLiveGuard({ host: "kline-school.vercel.app", now: () => st.now, lastAct: () => st.last });
  assert.equal(g.liveOk, true);
  assert.equal(g.delay(5000), 5000);
  assert.equal(g.delay(10000), 10000);
  assert.deepEqual(plain(g.state()), { mode: "live", until: null });
  for (const host of ["kline-school-abc.vercel.app", "klinelab-git-main-minj3.vercel.app", "", undefined]) {
    const p = KL_POLL.createLiveGuard({ host, now: () => st.now, lastAct: () => st.last, keepAlive: () => true });
    assert.equal(p.liveOk, false, String(host));
    assert.equal(p.delay(5000), null, String(host));
    assert.equal(p.state().mode, "preview", String(host));
  }
});

test("P0-C createLiveGuard：閒置無提醒停止、有提醒 60 秒、喚醒恢復；holdBarText 對應文字", () => {
  const st = { now: 1_000_000, last: 1_000_000 };
  let rules = false, woke = 0;
  const g = KL_POLL.createLiveGuard({ host: "localhost:8080", now: () => st.now, lastAct: () => st.last, keepAlive: () => rules, onWake: () => woke++ });
  st.now += 15 * 60e3;
  assert.equal(g.gate.check(), true);
  assert.equal(g.delay(5000), null);
  assert.equal(g.state().mode, "idle");
  assert.equal(KL_POLL.holdBarText(g.state()).btn, "恢復輪詢");
  rules = true;
  assert.equal(g.delay(5000), 60000);
  assert.equal(g.delay(10000), 60000);
  assert.equal(g.state().mode, "slow");
  assert.match(KL_POLL.holdBarText(g.state()).text, /60 秒/);
  assert.equal(g.gate.activity(), true);
  assert.equal(woke, 1);
  assert.equal(g.delay(5000), 5000);
  assert.equal(KL_POLL.holdBarText(g.state()), null, "live 不顯示提示條");
  assert.equal(KL_POLL.holdBarText(null), null);
  assert.equal(KL_POLL.holdBarText({ mode: "x" }), null);
  assert.equal(KL_POLL.holdBarText({ mode: "preview" }).btn, "更新一次");
});

test("P0-C createLiveGuard：遠端政策只能變慢；stop 停止且 until 到期自動恢復；壞政策回預設", () => {
  const st = { now: Date.parse("2026-12-21T02:00:00Z"), last: Date.parse("2026-12-21T02:00:00Z") };
  const g = KL_POLL.createLiveGuard({ host: "localhost", now: () => st.now, lastAct: () => st.last });
  g.setPolicy({ minLiveMs: 30000 });
  assert.equal(g.delay(5000), 30000);
  assert.equal(g.delay(60000), 60000);
  g.setPolicy({ minLiveMs: 1 });
  assert.equal(g.delay(5000), 5000, "政策不能讓輪詢變快");
  g.setPolicy({ minLiveMs: 1e12 });
  assert.equal(g.delay(5000), 2147483647, "不可超過 setTimeout 上限");
  g.setPolicy("{bad json");
  assert.equal(g.delay(5000), 5000);
  g.setPolicy({ stop: true, until: "2026-12-21T03:00:00Z" });
  assert.equal(g.delay(5000), null);
  assert.deepEqual(plain(g.state()), { mode: "policy", until: "2026-12-21T03:00:00Z" });
  assert.equal(KL_POLL.holdBarText(g.state()).text, "網站暫停自動更新報價（到 12-21 11:00）。");
  st.now = Date.parse("2026-12-21T03:00:00Z"); st.last = st.now;
  assert.equal(g.delay(5000), 5000, "until 到期後自動恢復");
  assert.equal(g.state().mode, "live");
  g.setPolicy({ stop: "true" });
  assert.equal(g.delay(5000), 5000, "stop 只有嚴格 true 才算");
  g.setPolicy(null);
  assert.equal(g.delay(5000), 5000);
  // 閒置有提醒時政策 minLiveMs 與 60 秒取較慢者
  let rules = true;
  const g2 = KL_POLL.createLiveGuard({ host: "localhost", now: () => st.now, lastAct: () => st.last, keepAlive: () => rules });
  g2.setPolicy({ minLiveMs: 90000 });
  st.now += 15 * 60e3; g2.gate.check();
  assert.equal(g2.delay(5000), 90000);
});

test("P0-B liveAllowed：正式網域與本機回 true（含埠號）", () => {
  for (const h of ["kline-school.vercel.app", "klinelab-minj3.vercel.app", "localhost", "127.0.0.1", "[::1]", "::1",
    "localhost:3000", "127.0.0.1:8787", "[::1]:8080", "KLINE-SCHOOL.vercel.app", "kline-school.vercel.app."]) {
    assert.equal(KL_POLL.liveAllowed(h), true, h);
  }
});

test("P0-B liveAllowed：預覽、舊部署與其他網域回 false", () => {
  for (const h of ["kline-school-abc.vercel.app", "kline-school-git-main-minj3.vercel.app", "klinelab-git-main-minj3.vercel.app",
    "klinelab-minj3-abc123.vercel.app", "evil.com", "kline-school.vercel.app.evil.com", "evil-kline-school.vercel.app",
    "localhost.evil.com", "127.0.0.2", "[::2]", "[::1]x", "localhost:abc", "", "  ", null, undefined, 123, {}]) {
    assert.equal(KL_POLL.liveAllowed(h), false, String(h));
  }
  // 白名單不可被外部改動
  assert.throws(() => { "use strict"; KL_POLL.LIVE_HOSTS.push("evil.com"); });
  assert.equal(KL_POLL.liveAllowed("evil.com"), false);
});

test("P0-B readPolicy：讀不到、JSON 壞掉、{}、非物件都回預設值", () => {
  const DEF = { minLiveMs: 5000, stop: false, until: null };
  for (const raw of [undefined, null, "", "{", "not json", "null", "[]", "123", "\"x\"", {}, "{}", [], 42, true]) {
    assert.deepEqual(plain(KL_POLL.readPolicy(raw)), DEF, JSON.stringify(raw));
  }
});

test("P0-B readPolicy：minLiveMs 小於 5000 夾回 5000，只能變慢；缺欄位用預設", () => {
  const P = (o) => plain(KL_POLL.readPolicy(o));
  assert.equal(P({ minLiveMs: 1000 }).minLiveMs, 5000);
  assert.equal(P({ minLiveMs: 0 }).minLiveMs, 5000);
  assert.equal(P({ minLiveMs: -5 }).minLiveMs, 5000);
  assert.equal(P({ minLiveMs: 4999 }).minLiveMs, 5000);
  assert.equal(P({ minLiveMs: 5000 }).minLiveMs, 5000);
  assert.equal(P({ minLiveMs: 30000 }).minLiveMs, 30000);
  assert.equal(P('{"minLiveMs": 60000}').minLiveMs, 60000);
  for (const bad of ["30000", null, NaN, Infinity, true, {}]) assert.equal(P({ minLiveMs: bad }).minLiveMs, 5000, String(bad));
  // 超過 setTimeout 上限會溢位成立即觸發（反而變快），夾到上限
  assert.equal(P({ minLiveMs: 1e12 }).minLiveMs, 2147483647);
  assert.deepEqual(P({ stop: true }), { minLiveMs: 5000, stop: true, until: null });
});

test("P0-B readPolicy：stop 只有嚴格等於 true 才算數", () => {
  for (const v of ["true", 1, "1", "yes", {}, false, null]) {
    assert.equal(KL_POLL.readPolicy({ stop: v }).stop, false, JSON.stringify(v));
  }
  assert.equal(KL_POLL.readPolicy('{"stop":true}').stop, true);
});

test("P0-B readPolicy：until 未到期生效、已過期或解析不了整份回預設值", () => {
  const now = Date.parse("2026-12-20T12:00:00+08:00");
  const DEF = { minLiveMs: 5000, stop: false, until: null };
  const future = "2026-12-21T00:00:00+08:00";
  assert.deepEqual(plain(KL_POLL.readPolicy({ minLiveMs: 20000, stop: true, until: future }, now)), { minLiveMs: 20000, stop: true, until: future });
  assert.deepEqual(plain(KL_POLL.readPolicy({ minLiveMs: 20000, stop: true, until: "2026-12-20T12:00:00+08:00" }, now)), DEF); // 剛好到期
  assert.deepEqual(plain(KL_POLL.readPolicy({ minLiveMs: 20000, stop: true, until: "2026-12-19T00:00:00+08:00" }, now)), DEF);
  for (const bad of ["not a date", "", 1766246400000, true, {}]) {
    assert.deepEqual(plain(KL_POLL.readPolicy({ minLiveMs: 20000, stop: true, until: bad }, now)), DEF, JSON.stringify(bad));
  }
  assert.deepEqual(plain(KL_POLL.readPolicy({ minLiveMs: 20000, until: null }, now)), { minLiveMs: 20000, stop: false, until: null });
});

function fakeWin(extra = {}) {
  const ls = {};
  const w = { addEventListener: (t, fn) => { (ls[t] ||= []).push(fn); }, fire: (t, target) => (ls[t] || []).forEach(fn => fn({ type: t, target })), ls, document: { querySelectorAll: () => [] }, ...extra };
  return w;
}

test("P0-C bindActivity：操作更新 klPollAct、呼叫 onAct 並通知同源上層頁；對方只在本頁更新不再往外傳", () => {
  const acts = [];
  const parent = fakeWin();
  parent.parent = parent;
  parent.document = { querySelectorAll: () => [] };
  let parentHits = 0;
  KL_POLL.bindActivity(parent, () => { parentHits++; });
  const child = fakeWin({ parent });
  const mark = KL_POLL.bindActivity(child, () => acts.push("child"));
  assert.deepEqual(Object.keys(child.ls).sort(), ["keydown", "pointerdown", "touchstart", "wheel"]);
  const before = child.klPollAct;
  assert.ok(Number.isFinite(before));
  child.fire("keydown", { closest: () => null });
  assert.equal(acts.length, 1);
  assert.equal(parentHits, 1, "iframe 的操作要通知上層頁");
  child.fire("wheel", { closest: () => null }); // 1 秒內再操作：自己更新、不重複通知
  assert.equal(acts.length, 2);
  assert.equal(parentHits, 1);
  // 對方呼叫 klPollPeerAct 只更新本頁，不再往外傳
  child.klPollPeerAct();
  assert.equal(acts.length, 3);
  assert.equal(parentHits, 1);
  // 手動標記（切回前景）
  mark();
  assert.equal(acts.length, 4);
});

test("P0-C bindActivity：提示條上的操作不算（交給按鈕 click），onAct 丟例外不中斷", () => {
  let n = 0;
  const w = fakeWin();
  w.parent = w;
  KL_POLL.bindActivity(w, () => { n++; throw new Error("x"); });
  w.fire("pointerdown", { closest: (sel) => (sel === "#pollHoldBar" ? {} : null) });
  assert.equal(n, 0, "按下提示條按鈕不可先喚醒（會讓提示條收起、點擊穿透）");
  const warn = [];
  const orig = sandbox.console;
  sandbox.console = { warn: (...a) => warn.push(a.map(String).join(" ")) };
  try { assert.doesNotThrow(() => w.fire("pointerdown", { closest: () => null })); } finally { sandbox.console = orig; }
  assert.equal(n, 1);
  assert.equal(warn.length, 1);
});

// 輪詢設定檔（learner/data/poll-policy.json）的欄位與數值範圍檢查：只允許 minLiveMs／stop／until 三個欄位，
// 型別正確、數值在合理上下限內；空物件（不限制輪詢）也通過。回傳問題字串陣列，空陣列代表合理。
// 執行時期對不合理值的防護（夾回下限／上限、回預設）已由上方 P0-B readPolicy 測試涵蓋；這裡管設定檔本身。
function validatePollPolicy(cfg) {
  const MAX_TIMEOUT_MS = 2147483647; // setTimeout 32-bit 上限（與 learner/poll.js 相同）
  const problems = [];
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return ["設定檔必須是 JSON 物件"];
  for (const k of Object.keys(cfg)) {
    if (!["minLiveMs", "stop", "until"].includes(k)) problems.push(`未知欄位「${k}」（只允許 minLiveMs、stop、until）`);
  }
  if (cfg.minLiveMs !== undefined) {
    if (typeof cfg.minLiveMs !== "number" || !Number.isFinite(cfg.minLiveMs)) problems.push("minLiveMs 必須是有限數字");
    else if (cfg.minLiveMs < KL_POLL.POLICY_MIN_LIVE_MS) problems.push(`minLiveMs=${cfg.minLiveMs} 低於下限 ${KL_POLL.POLICY_MIN_LIVE_MS}（政策只能讓輪詢變慢）`);
    else if (cfg.minLiveMs > MAX_TIMEOUT_MS) problems.push(`minLiveMs=${cfg.minLiveMs} 超過 setTimeout 上限 ${MAX_TIMEOUT_MS}`);
  }
  if (cfg.stop !== undefined && typeof cfg.stop !== "boolean") problems.push("stop 必須是布林值");
  if (cfg.until !== undefined && cfg.until !== null && (typeof cfg.until !== "string" || !Number.isFinite(Date.parse(cfg.until)))) {
    problems.push("until 必須是可解析的時間字串或 null");
  }
  return problems;
}

test("P0-C learner/data/poll-policy.json：欄位與數值範圍合理（空設定仍通過）", () => {
  const now = Date.parse("2026-12-21T02:00:00Z");
  const raw = readFileSync(new URL("../learner/data/poll-policy.json", import.meta.url), "utf8");
  const cfg = JSON.parse(raw); // 不是合法 JSON 會直接讓測試失敗
  assert.deepEqual(validatePollPolicy(cfg), [], `設定檔欄位或數值不合理：${raw}`);
  // 檔案字串與解析後物件讀出的政策必須一致（不限定內容，空物件也適用）
  assert.deepEqual(plain(KL_POLL.readPolicy(raw, now)), plain(KL_POLL.readPolicy(cfg, now)), "字串與物件讀出的政策應一致");
  // 空設定（不限制輪詢）仍須通過：readPolicy 回預設、guard 維持 live
  assert.deepEqual(plain(KL_POLL.readPolicy("{}", now)), { minLiveMs: 5000, stop: false, until: null });
  const g = KL_POLL.createLiveGuard({ host: "kline-school.vercel.app", now: () => 1_000_000, lastAct: () => 1_000_000 });
  g.setPolicy("{}");
  assert.equal(g.delay(5000), 5000);
  assert.equal(g.state().mode, "live");
});

test("P0-C poll-policy 不合理數值要擋下：負數、超出上下限、型別錯誤、未知欄位", () => {
  // 設定檔層級：驗證器要抓出每一種不合理值
  const badCases = [
    [{ minLiveMs: -1 }, "負數"],
    [{ minLiveMs: 0 }, "低於下限"],
    [{ minLiveMs: 4999 }, "低於下限"],
    [{ minLiveMs: 2147483648 }, "超過上限"],
    [{ minLiveMs: 1e12 }, "超過上限"],
    [{ minLiveMs: "30000" }, "型別錯誤（字串）"],
    [{ minLiveMs: NaN }, "型別錯誤（NaN）"],
    [{ minLiveMs: null }, "型別錯誤（null）"],
    [{ minLiveMs: true }, "型別錯誤（布林）"],
    [{ stop: "true" }, "型別錯誤（字串）"],
    [{ stop: 1 }, "型別錯誤（數字）"],
    [{ until: 1766246400000 }, "型別錯誤（數字）"],
    [{ until: "not a date" }, "無法解析"],
    [{ until: "" }, "無法解析（空字串）"],
    [{ until: "2099-01-01T00:00:00Z", foo: 1 }, "未知欄位"],
    [[], "非物件（陣列）"],
    [42, "非物件（數字）"],
    ["minLiveMs", "非物件（字串）"],
  ];
  for (const [cfg, why] of badCases) {
    assert.ok(validatePollPolicy(cfg).length > 0, `應擋下：${why} ${JSON.stringify(cfg)}`);
  }
  // 執行時期層級（guard）：壞政策不得讓輪詢變快；合理的慢速／停詢政策要生效
  const g = KL_POLL.createLiveGuard({ host: "kline-school.vercel.app", now: () => 1_000_000, lastAct: () => 1_000_000 });
  for (const bad of ['{"minLiveMs":-1}', '{"minLiveMs":"30000"}', '{"stop":"yes"}', '{"until":123}', "{"]) {
    g.setPolicy(bad);
    assert.equal(g.delay(5000), 5000, `壞政策不得讓輪詢變快：${bad}`);
  }
  g.setPolicy('{"minLiveMs":60000}');
  assert.equal(g.delay(5000), 60000, "合理的慢速政策（60000ms）應生效");
  assert.equal(g.state().mode, "live", "只有 minLiveMs 的慢速政策不是停詢");
  g.setPolicy('{"minLiveMs":30000,"stop":true,"until":"2027-01-05T00:00:00Z"}');
  assert.equal(g.delay(5000), null, "合理的停詢政策（未到期）應停止自動輪詢");
  assert.equal(g.state().mode, "policy", "合理的停詢政策應進入 policy 模式");
  assert.deepEqual(validatePollPolicy({ minLiveMs: 30000, stop: true, until: "2027-01-05T00:00:00Z" }), [], "完整的合理政策應通過驗證");
});
