"use strict";
/* 瀏覽器輪詢治理（CPU 治理 A）：
   1. 背景分頁（visibilitychange hidden）真停計時器與輪詢，visible 補抓一次並恢復。
   2. 非盤中（台北時間週一～週五 08:30–13:35 外，含週末與休市日）抓一次即停，盤中自動恢復。
   3. 多分頁 BroadcastChannel 選 leader 單一輪詢並廣播結果；leader 關閉／隱藏／租約過期自動接手，具選舉競爭裁決。
   4. 輪詢間隔加入 ±0.5–1 秒 jitter，避免多分頁或裝置同時打伺服器。
   5. 失敗採指數退避 5 / 10 / 20 / 40 秒，失敗期間保留舊資料顯示。
   learner/watch.html、learner/index.html 共用；一般 <script> 載入，同時支援 Node 單元測試。 */
(function (root) {
  const BACKOFF_STEPS = [5000, 10000, 20000, 40000];
  const JITTER_MIN_MS = 500;
  const JITTER_MAX_MS = 1000;
  const TW_OFFSET_MS = 8 * 3600e3;
  const TW_OPEN_MIN = 8 * 60 + 30;  // 08:30 台北
  const TW_CLOSE_MIN = 13 * 60 + 35; // 13:35 台北
  const MAX_TIMEOUT_MS = 2147483647; // setTimeout 32-bit 上限（約 24.8 天）

  function twParts(now = Date.now()) {
    const ms = now instanceof Date ? now.getTime() : Number(now);
    const t = new Date(ms + TW_OFFSET_MS);
    return {
      ms,
      year: t.getUTCFullYear(),
      month: t.getUTCMonth(),
      date: t.getUTCDate(),
      day: t.getUTCDay(), // 0=Sun..6=Sat
      minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
    };
  }

  // 台股輪詢時段：台北週一～週五 08:30–13:35（含試撮 08:30–09:00 與盤中 09:00–13:35），週末與已知休市日為 false
  function isTwTradingWindow(now = Date.now(), dayStateFn) {
    const p = twParts(now);
    if (p.day === 0 || p.day === 6) return false;
    const fn = typeof dayStateFn === "function" ? dayStateFn : (typeof root.twDayState === "function" ? root.twDayState : null);
    if (fn && fn(new Date(p.ms)) === "closed") return false;
    return p.minutes >= TW_OPEN_MIN && p.minutes <= TW_CLOSE_MIN;
  }

  // 距離下一次台股開盤輪詢視窗（週一～週五 08:30:00 台北，跳過週末與已知休市日）的毫秒數
  function msUntilNextTwOpen(now = Date.now(), dayStateFn) {
    const p = twParts(now);
    const fn = typeof dayStateFn === "function" ? dayStateFn : (typeof root.twDayState === "function" ? root.twDayState : null);
    // 台北 08:30:00 = UTC 00:30:00
    let candUtc = Date.UTC(p.year, p.month, p.date, 0, 30, 0, 0);
    for (let i = 0; i < 14; i++) {
      const candDate = new Date(candUtc);
      const cp = twParts(candUtc);
      const isWeekend = cp.day === 0 || cp.day === 6;
      const isClosedHol = fn ? fn(candDate) === "closed" : false;
      if (candUtc > p.ms && !isWeekend && !isClosedHol) {
        return Math.min(MAX_TIMEOUT_MS, Math.max(1000, candUtc - p.ms));
      }
      candUtc += 86400e3;
    }
    return Math.min(MAX_TIMEOUT_MS, 24 * 3600e3);
  }

  // 指數退避基準毫秒：1→5s, 2→10s, 3→20s, 4+→40s；0 回傳 0
  function backoffBase(fails) {
    const n = Math.floor(Number(fails) || 0);
    if (n <= 0) return 0;
    return BACKOFF_STEPS[Math.min(n - 1, BACKOFF_STEPS.length - 1)];
  }

  // ±0.5–1 秒隨機抖動（幅度落在 [minMs, maxMs]，隨機正負號）
  function applyJitter(baseMs, rand = Math.random, minMs = JITTER_MIN_MS, maxMs = JITTER_MAX_MS) {
    const b = Math.max(0, Number(baseMs) || 0);
    const sign = rand() < 0.5 ? -1 : 1;
    const mag = minMs + rand() * Math.max(0, maxMs - minMs);
    return Math.max(1000, Math.round(b + sign * mag));
  }

  function backoffDelay(fails, rand = Math.random) {
    const base = backoffBase(fails);
    return base ? applyJitter(base, rand) : 0;
  }

  // 選舉優先權比較：epoch 高者勝；同 epoch 時 tabId 字典序小者勝（決定性破平手）
  function winsElection(aEpoch, aId, bEpoch, bId) {
    if (aEpoch !== bEpoch) return aEpoch > bEpoch;
    return String(aId) < String(bId);
  }

  /* ---------- BroadcastChannel 多分頁 Leader 選舉與資料廣播 ----------
     狀態機：idle（停用／隱藏／非盤中）↔ candidate（選舉中）→ leader / follower
     - 正常切換：leader 關閉或隱藏時送 RESIGN，follower 收到後短暫隨機退讓立即接手
     - 競爭裁決：同時 CLAIM 時以 (epoch, tabId) 決定性裁決，雙 leader 分裂時由 HEARTBEAT 自動退位
     - 租約過期：leader 當機沒送 RESIGN 時，follower 在 leaseUntil 過期後遞增 epoch 發起新選舉
     - 降級相容：環境無 BroadcastChannel 時退化為單機模式（active 時固定為 leader） */
  function createLeaderElector(opts = {}) {
    const channelName = opts.channelName || "klinelab-poll-v1";
    const tabId = opts.tabId || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const leaseMs = opts.leaseMs || 8000;
    const heartbeatMs = opts.heartbeatMs || 2500;
    const electionWaitMs = opts.electionWaitMs || 150;
    const checkMs = opts.checkMs || 1000;
    const codesRenewMs = opts.codesRenewMs || 12000;
    const nowFn = opts.now || (() => Date.now());
    const randFn = opts.rand || Math.random;
    const ChannelCtor = opts.BroadcastChannel || (typeof BroadcastChannel === "function" ? BroadcastChannel : null);
    const onRoleChange = typeof opts.onRoleChange === "function" ? opts.onRoleChange : () => {};
    const onData = typeof opts.onData === "function" ? opts.onData : () => {};
    const onPeerCodes = typeof opts.onPeerCodes === "function" ? opts.onPeerCodes : null;
    const getSnapshot = typeof opts.getSnapshot === "function" ? opts.getSnapshot : null;
    const getCodes = typeof opts.getCodes === "function" ? opts.getCodes : null;
    const isEligible = typeof opts.isEligible === "function" ? opts.isEligible : null;

    let ch = null;
    let active = false;
    let role = "idle"; // "idle" | "candidate" | "leader" | "follower"
    let epoch = 0;
    let leaderId = null;
    let leaseUntil = 0;
    let hbTimer = null;
    let electTimer = null;
    let checkTimer = null;
    let resignDelayTimer = null;
    let codesTimer = null;
    let lastCodes = null;
    let destroyed = false;
    const peerCodes = new Map(); // tabId -> { codes: string[], at: number }

    function clearTimers() {
      clearInterval(hbTimer); hbTimer = null;
      clearTimeout(electTimer); electTimer = null;
      clearInterval(checkTimer); checkTimer = null;
      clearTimeout(resignDelayTimer); resignDelayTimer = null;
      clearInterval(codesTimer); codesTimer = null;
    }

    function resolveCodes() {
      const c = getCodes ? getCodes() : lastCodes;
      return Array.isArray(c) ? c : null;
    }

    function stopCodesRenew() {
      clearInterval(codesTimer); codesTimer = null;
    }

    function startCodesRenew() {
      stopCodesRenew();
      if (!ch || !active || role !== "follower" || destroyed) return;
      codesTimer = setInterval(() => {
        if (!active || role !== "follower" || destroyed || !ch) { stopCodesRenew(); return; }
        if (isEligible && !isEligible()) { pause("ineligible"); return; }
        const c = resolveCodes();
        if (c && c.length) post({ type: "WANT_CODES", codes: c });
      }, codesRenewMs);
    }

    function post(msg) {
      if (!ch || destroyed) return;
      try { ch.postMessage({ ...msg, tabId, ts: nowFn() }); } catch {}
    }

    function setRole(next, reason) {
      if (role === next) return;
      const prev = role;
      role = next;
      onRoleChange(next, prev, reason);
    }

    function stopHeartbeat() {
      clearInterval(hbTimer); hbTimer = null;
    }

    function startHeartbeat() {
      stopHeartbeat();
      post({ type: "HEARTBEAT", epoch, leaseMs });
      hbTimer = setInterval(() => {
        if (!active || role !== "leader" || destroyed) { stopHeartbeat(); return; }
        if (isEligible && !isEligible()) { pause("ineligible"); return; }
        leaseUntil = nowFn() + leaseMs;
        post({ type: "HEARTBEAT", epoch, leaseMs });
      }, heartbeatMs);
    }

    function stopCheck() {
      clearInterval(checkTimer); checkTimer = null;
    }

    function startCheck() {
      stopCheck();
      checkTimer = setInterval(() => {
        if (!active || destroyed) { stopCheck(); return; }
        if (isEligible && !isEligible()) { pause("ineligible"); return; }
        if (role === "follower" && nowFn() > leaseUntil) {
          // 租約過期：leader 可能已當機或卡死，遞增 epoch 接手
          startElection("lease-expired");
        }
      }, checkMs);
    }

    function becomeLeader(reason) {
      if (!active || destroyed) return;
      clearTimeout(electTimer); electTimer = null;
      clearTimeout(resignDelayTimer); resignDelayTimer = null;
      stopCheck();
      stopCodesRenew();
      leaderId = tabId;
      leaseUntil = nowFn() + leaseMs;
      setRole("leader", reason);
      startHeartbeat();
    }

    function becomeFollower(newLeaderId, newEpoch, newLeaseMs, reason) {
      if (destroyed) return;
      clearTimeout(electTimer); electTimer = null;
      clearTimeout(resignDelayTimer); resignDelayTimer = null;
      stopHeartbeat();
      leaderId = newLeaderId;
      epoch = Math.max(epoch, Number(newEpoch) || 0);
      leaseUntil = nowFn() + (newLeaseMs || leaseMs);
      setRole("follower", reason);
      if (active) {
        startCheck();
        startCodesRenew();
      }
    }

    function startElection(reason) {
      if (!active || destroyed) return;
      if (!ch) {
        epoch += 1;
        becomeLeader("standalone");
        return;
      }
      clearTimeout(electTimer); electTimer = null;
      clearTimeout(resignDelayTimer); resignDelayTimer = null;
      stopHeartbeat();
      stopCheck();
      stopCodesRenew();
      epoch += 1;
      leaderId = null;
      setRole("candidate", reason);
      const myEpoch = epoch;
      post({ type: "CLAIM", epoch: myEpoch });
      if (role !== "candidate" || epoch !== myEpoch) return;
      electTimer = setTimeout(() => {
        electTimer = null;
        if (!active || destroyed || role !== "candidate" || epoch !== myEpoch) return;
        becomeLeader(reason || "election-won");
      }, electionWaitMs);
    }

    function recordPeerCodes(fromId, codes) {
      if (!fromId || fromId === tabId || !Array.isArray(codes)) return;
      peerCodes.set(fromId, { codes: codes.filter(c => typeof c === "string" && c), at: nowFn() });
      if (onPeerCodes) onPeerCodes(getPeerCodes());
    }

    function getPeerCodes() {
      const cutoff = nowFn() - Math.max(leaseMs * 3, 30000);
      const out = new Set();
      for (const [id, entry] of peerCodes.entries()) {
        if (entry.at < cutoff) { peerCodes.delete(id); continue; }
        for (const c of entry.codes) out.add(c);
      }
      return [...out];
    }

    function handleMessage(ev) {
      const m = ev && ev.data;
      if (!m || typeof m !== "object" || !m.type || m.tabId === tabId || destroyed) return;
      const mEpoch = Number(m.epoch) || 0;

      if (m.type === "WANT_CODES") {
        recordPeerCodes(m.tabId, m.codes);
        return;
      }

      if (m.type === "HELLO") {
        if (Array.isArray(m.codes)) recordPeerCodes(m.tabId, m.codes);
        if (active && role === "leader") {
          post({ type: "HEARTBEAT", epoch, leaseMs });
          if (getSnapshot) {
            const snap = getSnapshot();
            if (snap) post({ type: "DATA", epoch, payload: snap });
          }
        }
        return;
      }

      if (m.type === "DATA") {
        if (!m.tabId || typeof m.tabId !== "string") return;
        if (mEpoch >= epoch && (!leaderId || leaderId === m.tabId || nowFn() > leaseUntil || winsElection(mEpoch, m.tabId, epoch, leaderId))) {
          if (active && role !== "leader") {
            leaderId = m.tabId;
            epoch = Math.max(epoch, mEpoch);
            leaseUntil = nowFn() + leaseMs;
            if (role !== "follower") becomeFollower(m.tabId, mEpoch, leaseMs, "data-received");
          }
          onData(m.payload, m);
        }
        return;
      }

      if (m.type === "HEARTBEAT") {
        if (!active || !m.tabId || typeof m.tabId !== "string" || mEpoch <= 0) return;
        if (role === "leader") {
          if (winsElection(mEpoch, m.tabId, epoch, tabId)) {
            becomeFollower(m.tabId, mEpoch, m.leaseMs || leaseMs, "split-brain-yield");
          } else {
            // 我方優先權較高，立即重申領導權讓對方退位
            post({ type: "HEARTBEAT", epoch, leaseMs });
          }
        } else if (role === "follower") {
          // 驗證 epoch 與 tabId：同 leader 不可倒退 epoch；不同 leader 僅在租約過期或優先權較高時切換
          if (leaderId === m.tabId) {
            if (mEpoch >= epoch) becomeFollower(m.tabId, mEpoch, m.leaseMs || leaseMs, "heartbeat");
          } else if (!leaderId || nowFn() > leaseUntil || winsElection(mEpoch, m.tabId, epoch, leaderId)) {
            becomeFollower(m.tabId, mEpoch, m.leaseMs || leaseMs, "heartbeat");
          }
        } else {
          if (mEpoch > epoch || winsElection(mEpoch, m.tabId, epoch, tabId)) {
            becomeFollower(m.tabId, mEpoch, m.leaseMs || leaseMs, "heartbeat");
          }
        }
        return;
      }

      if (m.type === "CLAIM") {
        if (!active || !m.tabId || typeof m.tabId !== "string" || mEpoch <= 0) return;
        if (role === "leader") {
          // 心跳正常的 leader 不被 candidate 的 CLAIM 搶占：拉高 epoch 並立即重申 HEARTBEAT
          if (mEpoch >= epoch) epoch = mEpoch + 1;
          leaseUntil = nowFn() + leaseMs;
          post({ type: "HEARTBEAT", epoch, leaseMs });
        } else if (role === "candidate") {
          if (winsElection(mEpoch, m.tabId, epoch, tabId)) {
            becomeFollower(m.tabId, mEpoch, leaseMs, "election-lost");
          }
        } else if (role === "follower") {
          // 目前 leader 心跳正常（租約未過期）時不因 CLAIM 切換，避免新分頁搶占
          if (!leaderId || nowFn() > leaseUntil) {
            if (!leaderId || winsElection(mEpoch, m.tabId, epoch, leaderId)) {
              becomeFollower(m.tabId, mEpoch, leaseMs, "new-claim");
            }
          }
        }
        return;
      }

      if (m.type === "RESIGN") {
        const hadPeer = peerCodes.delete(m.tabId);
        if (hadPeer && onPeerCodes) onPeerCodes(getPeerCodes());
        if (!active) return;
        // 只認目前 leader 的讓位訊號，非目前 leader 或過期 epoch 的 RESIGN 一律忽略
        if (role === "follower" && leaderId && m.tabId === leaderId && (!mEpoch || mEpoch >= epoch)) {
          leaderId = null;
          leaseUntil = 0;
          clearTimeout(resignDelayTimer);
          const delay = Math.round(20 + randFn() * 80);
          resignDelayTimer = setTimeout(() => {
            resignDelayTimer = null;
            if (active && !destroyed && role !== "leader" && !leaderId) {
              startElection("leader-resigned");
            }
          }, delay);
        }
      }
    }

    function ensureChannel() {
      if (ch || destroyed || !ChannelCtor) return;
      try {
        ch = new ChannelCtor(channelName);
        ch.onmessage = handleMessage;
      } catch {
        ch = null;
      }
    }

    function start(codes) {
      if (destroyed) destroyed = false;
      if (Array.isArray(codes)) lastCodes = codes.slice();
      ensureChannel();
      if (active && (role === "leader" || role === "follower" || role === "candidate")) return;
      active = true;
      if (!ch) {
        epoch += 1;
        becomeLeader("standalone");
        return;
      }
      // 先切入 candidate 再廣播 HELLO，避免同步頻道回傳 HEARTBEAT 後被 setRole 蓋回 candidate
      setRole("candidate", "joining");
      const initCodes = resolveCodes();
      post({ type: "HELLO", codes: Array.isArray(initCodes) ? initCodes : undefined });
      if (role !== "candidate") return;
      clearTimeout(electTimer);
      electTimer = setTimeout(() => {
        electTimer = null;
        if (!active || destroyed || role !== "candidate") return;
        startElection("no-leader");
      }, electionWaitMs);
    }

    function pause(reason = "paused") {
      if (!active && role === "idle") return;
      const wasLeader = role === "leader";
      active = false;
      clearTimers();
      if (wasLeader) post({ type: "RESIGN", epoch });
      leaderId = null;
      leaseUntil = 0;
      setRole("idle", reason);
    }

    function broadcastData(payload) {
      if (destroyed || !ch || role !== "leader") return false;
      leaseUntil = nowFn() + leaseMs;
      post({ type: "DATA", epoch, payload });
      return true;
    }

    function reportCodes(codes) {
      if (Array.isArray(codes)) lastCodes = codes.slice();
      if (destroyed || !ch || !Array.isArray(codes)) return;
      post({ type: "WANT_CODES", codes });
    }

    function destroy() {
      if (destroyed) return;
      pause("destroy");
      destroyed = true;
      if (ch) {
        try { ch.onmessage = null; ch.close(); } catch {}
        ch = null;
      }
    }

    return {
      tabId,
      start,
      pause,
      destroy,
      broadcastData,
      reportCodes,
      getPeerCodes,
      isLeader: () => role === "leader",
      isActive: () => active,
      getRole: () => role,
      getState: () => ({ tabId, active, role, epoch, leaderId, leaseUntil }),
    };
  }

  const KL_POLL = {
    BACKOFF_STEPS,
    JITTER_MIN_MS,
    JITTER_MAX_MS,
    isTwTradingWindow,
    msUntilNextTwOpen,
    backoffBase,
    applyJitter,
    backoffDelay,
    winsElection,
    createLeaderElector,
  };

  root.KL_POLL = KL_POLL;
  if (typeof module === "object" && module.exports) module.exports = KL_POLL;
})(typeof globalThis !== "undefined" ? globalThis : window);
