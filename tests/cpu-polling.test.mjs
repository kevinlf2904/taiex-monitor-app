// CPU 治理 A（瀏覽器輪詢治理）單元測試：
// 1. 台北 08:30–13:35 交易時段與週末／休市日判斷、下一次開盤喚醒時間計算
// 2. Jitter ±0.5–1 秒範圍驗證
// 3. 失敗指數退避 5 / 10 / 20 / 40 秒上限驗證
// 4. BroadcastChannel 多分頁 leader 選舉、同時啟動競爭裁決、廣播結果、leader 關閉接手、租約過期接手、雙 leader 分裂收斂、隱藏讓位
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const sandbox = { setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, Map, Set, Number, String, Array, Object, Error, structuredClone };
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
    await sleep(100);
    assert.equal(A.isLeader(), true);
    A.destroy();
    assert.equal(A.getRole(), "idle");
    assert.equal(A.isActive(), false);
    // 重建後可再次成為 leader 並正常廣播
    A.start(["2330"]);
    await sleep(100);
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
    await sleep(80);
    assert.equal(A.isLeader(), true);
    B.start(bCodes);
    await sleep(50);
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
