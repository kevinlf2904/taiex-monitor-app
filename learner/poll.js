"use strict";
/* 瀏覽器輪詢治理（CPU 治理 A）：
   1. 背景分頁（visibilitychange hidden）真停計時器與輪詢，visible 補抓一次並恢復。
   2. 非盤中（台北時間週一～週五 08:30–13:35 外，含週末與休市日）抓一次即停，盤中自動恢復。
   3. 多分頁 BroadcastChannel 選 leader 單一輪詢並廣播結果；leader 關閉／隱藏／租約過期自動接手，具選舉競爭裁決。
   4. 輪詢間隔加入 ±0.5–1 秒 jitter，避免多分頁或裝置同時打伺服器。
   5. 失敗採指數退避 5 / 10 / 20 / 40 秒，失敗期間保留舊資料顯示。
   6. CPU 止血 P0-B 純函式：createIdleGate（閒置 15 分鐘停止；有提醒規則時降為 60 秒）、liveAllowed（正式網域白名單）、readPolicy（遠端停詢政策，只能變慢）。
   7. CPU 止血 P0-C：createLiveGuard 把以上三者合成「下一次輪詢間隔」，holdBarText 給閒置／停詢提示條文字；接線在 watch.html、index.html。
   learner/watch.html、learner/index.html 共用；一般 <script> 載入，同時支援 Node 單元測試。 */
(function (root) {
  const BACKOFF_STEPS = [5000, 10000, 20000, 40000];
  const JITTER_MIN_MS = 500;
  const JITTER_MAX_MS = 1000;
  const TW_OFFSET_MS = 8 * 3600e3;
  const TW_OPEN_MIN = 8 * 60 + 30;  // 08:30 台北
  const TW_CLOSE_MIN = 13 * 60 + 35; // 13:35 台北
  const MAX_TIMEOUT_MS = 2147483647; // setTimeout 32-bit 上限（約 24.8 天）
  const MAX_PEER_CODES = 40;
  const MAX_PEERS = 50;
  const MIN_LEASE_MS = 100;
  const MAX_LEASE_MS = 60000;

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

  function isUsDstUtc(ms) {
    const year = new Date(ms).getUTCFullYear();
    const mar1Day = new Date(Date.UTC(year, 2, 1)).getUTCDay();
    const marSun2 = 1 + ((7 - mar1Day) % 7) + 7;
    const dstStart = Date.UTC(year, 2, marSun2, 7, 0, 0, 0);
    const nov1Day = new Date(Date.UTC(year, 10, 1)).getUTCDay();
    const novSun1 = 1 + ((7 - nov1Day) % 7);
    const dstEnd = Date.UTC(year, 10, novSun1, 6, 0, 0, 0);
    return ms >= dstStart && ms < dstEnd;
  }

  function nyDateParts(ms) {
    if (typeof Intl === "object" && Intl && typeof Intl.DateTimeFormat === "function") {
      try {
        const parts = new Intl.DateTimeFormat("en-CA", {
          timeZone: "America/New_York",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).formatToParts(new Date(ms));
        const m = {};
        for (const p of parts) m[p.type] = p.value;
        const h = m.hour === "24" ? 0 : Number(m.hour);
        return { year: Number(m.year), month: Number(m.month), day: Number(m.day), hour: h, minute: Number(m.minute) };
      } catch {}
    }
    const offsetH = isUsDstUtc(ms) ? 4 : 5;
    const t = new Date(ms - offsetH * 3600e3);
    return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(), hour: t.getUTCHours(), minute: t.getUTCMinutes() };
  }

  // 計算美東該日 09:30:00 的 UTC 毫秒（自動處理夏令 EDT -4 / 冬令 EST -5）
  function nyOpenUtc(year, month, day) {
    const probeUtc = Date.UTC(year, month - 1, day, 14, 0, 0, 0);
    const p = nyDateParts(probeUtc);
    const nyLocalAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0, 0);
    const offsetMs = nyLocalAsUtc - probeUtc;
    return Date.UTC(year, month - 1, day, 9, 30, 0, 0) - offsetMs;
  }

  // 距離下一次美股常規盤開盤（美東週一～週五 09:30:00，跳過週末與美股休市日）的毫秒數
  function msUntilNextUsOpen(now = Date.now(), usHolFn) {
    const ms = now instanceof Date ? now.getTime() : Number(now);
    const fn = typeof usHolFn === "function" ? usHolFn : (typeof root.usHolidayName === "function" ? root.usHolidayName : null);
    const cur = nyDateParts(ms);
    let candMidUtc = Date.UTC(cur.year, cur.month - 1, cur.day, 12, 0, 0, 0);
    for (let i = 0; i < 14; i++) {
      const dt = new Date(candMidUtc);
      const wd = dt.getUTCDay();
      const iso = dt.toISOString().slice(0, 10);
      if (wd !== 0 && wd !== 6 && !(fn && fn(iso))) {
        const openUtc = nyOpenUtc(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
        if (openUtc > ms) return Math.min(MAX_TIMEOUT_MS, Math.max(1000, openUtc - ms));
      }
      candMidUtc += 86400e3;
    }
    return Math.min(MAX_TIMEOUT_MS, 24 * 3600e3);
  }

  // 距離下一次台指期開盤（台北週一～週五 08:45:00 日盤或 15:00:00 夜盤，跳過週末與已知休市日）的毫秒數
  function msUntilNextFutOpen(now = Date.now(), dayStateFn) {
    const p = twParts(now);
    const fn = typeof dayStateFn === "function" ? dayStateFn : (typeof root.twDayState === "function" ? root.twDayState : null);
    const baseDayUtc = Date.UTC(p.year, p.month, p.date, 0, 45, 0, 0); // 台北 08:45 = UTC 00:45
    for (let i = 0; i < 14; i++) {
      const dayOpenUtc = baseDayUtc + i * 86400e3;
      const nightOpenUtc = dayOpenUtc + (6 * 60 + 15) * 60e3; // 台北 15:00 = UTC 07:00
      const cp = twParts(dayOpenUtc);
      const isWeekend = cp.day === 0 || cp.day === 6;
      const isClosedHol = fn ? fn(new Date(dayOpenUtc)) === "closed" : false;
      if (!isWeekend && !isClosedHol) {
        if (dayOpenUtc > p.ms) return Math.min(MAX_TIMEOUT_MS, Math.max(1000, dayOpenUtc - p.ms));
        if (nightOpenUtc > p.ms) return Math.min(MAX_TIMEOUT_MS, Math.max(1000, nightOpenUtc - p.ms));
      }
    }
    return Math.min(MAX_TIMEOUT_MS, 24 * 3600e3);
  }

  // 綜合下一次開盤喚醒毫秒數：取相關市場（台股、美股、台指期）最早開盤者
  function msUntilNextMarketOpen(opts = {}) {
    const now = opts.now ?? Date.now();
    const watchTw = opts.watchTw !== false;
    const watchUs = !!opts.watchUs;
    const watchFut = !!opts.watchFut;
    const cands = [];
    if (watchTw) cands.push(msUntilNextTwOpen(now, opts.dayStateFn));
    if (watchUs) cands.push(msUntilNextUsOpen(now, opts.usHolFn));
    if (watchFut) cands.push(msUntilNextFutOpen(now, opts.dayStateFn));
    return cands.length ? Math.min(...cands) : msUntilNextTwOpen(now, opts.dayStateFn);
  }

  function isValidEpoch(e) {
    return typeof e === "number" && Number.isInteger(e) && e > 0;
  }

  function isValidCode(c) {
    if (typeof c !== "string" || !c || c.length > 16) return false;
    if (/^\d{4,6}[A-Z]?$/.test(c)) return true;
    if (c === "T00" || c === "O00" || c === "TXF") return true;
    if (/^(\d{4}[A-Z0-9]?\.T|\d{6}\.K[SQ])$/.test(c)) return true;
    if (/^\^?[A-Z][A-Z0-9]{0,5}([.-][A-Z]{1,3}|=[FX])?$/.test(c) || c === "DX-Y.NYB") return true;
    return false;
  }

  function sanitizeCodes(codes, maxCount = MAX_PEER_CODES) {
    if (!Array.isArray(codes)) return [];
    const out = [];
    const seen = new Set();
    for (const raw of codes) {
      if (typeof raw !== "string") continue;
      const c = raw.trim().toUpperCase();
      if (!isValidCode(c) || seen.has(c)) continue;
      seen.add(c);
      out.push(c);
      if (out.length >= maxCount) break;
    }
    return out;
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
    const leaseMs = (typeof opts.leaseMs === "number" && Number.isFinite(opts.leaseMs) && opts.leaseMs >= 50 && opts.leaseMs <= MAX_LEASE_MS) ? opts.leaseMs : 8000;
    const minPeerLease = Math.min(MIN_LEASE_MS, leaseMs);
    const maxPeerLease = Math.max(MAX_LEASE_MS, leaseMs);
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

    function sanitizeLeaseMs(raw) {
      if (typeof raw === "number" && Number.isFinite(raw) && raw >= minPeerLease && raw <= maxPeerLease) return raw;
      return leaseMs;
    }

    function clearTimers() {
      clearInterval(hbTimer); hbTimer = null;
      clearTimeout(electTimer); electTimer = null;
      clearInterval(checkTimer); checkTimer = null;
      clearTimeout(resignDelayTimer); resignDelayTimer = null;
      clearInterval(codesTimer); codesTimer = null;
    }

    function resolveCodes() {
      const c = getCodes ? getCodes() : lastCodes;
      return Array.isArray(c) ? sanitizeCodes(c, MAX_PEER_CODES) : null;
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
      const sameLeaderFollower = role === "follower" && leaderId === newLeaderId;
      clearTimeout(electTimer); electTimer = null;
      clearTimeout(resignDelayTimer); resignDelayTimer = null;
      stopHeartbeat();
      leaderId = newLeaderId;
      epoch = Math.max(epoch, Number(newEpoch) || 0);
      leaseUntil = nowFn() + sanitizeLeaseMs(newLeaseMs);
      setRole("follower", reason);
      if (active) {
        if (!sameLeaderFollower || !checkTimer) startCheck();
        // 同 leader 的 HEARTBEAT 續租不可重設 codesTimer，否則 heartbeatMs < codesRenewMs 時永遠不會送出 WANT_CODES
        if (!sameLeaderFollower || !codesTimer) startCodesRenew();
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
      if (!fromId || typeof fromId !== "string" || fromId.length > 64 || fromId === tabId || !Array.isArray(codes)) return;
      const clean = sanitizeCodes(codes, MAX_PEER_CODES);
      if (!clean.length) {
        if (peerCodes.delete(fromId) && onPeerCodes) onPeerCodes(getPeerCodes());
        return;
      }
      if (!peerCodes.has(fromId) && peerCodes.size >= MAX_PEERS) {
        const cutoff = nowFn() - Math.max(leaseMs * 3, 30000);
        for (const [id, entry] of peerCodes.entries()) {
          if (entry.at < cutoff) peerCodes.delete(id);
        }
        if (peerCodes.size >= MAX_PEERS) return;
      }
      peerCodes.set(fromId, { codes: clean, at: nowFn() });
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
      const mEpoch = isValidEpoch(m.epoch) ? m.epoch : 0;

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
        if (!active || !m.tabId || typeof m.tabId !== "string" || !isValidEpoch(m.epoch)) return;
        if (role === "leader") {
          if (winsElection(mEpoch, m.tabId, epoch, tabId)) {
            becomeFollower(m.tabId, mEpoch, leaseMs, "split-brain-data");
            onData(m.payload, m);
          }
          return;
        }
        if (mEpoch >= epoch && (!leaderId || leaderId === m.tabId || nowFn() > leaseUntil || winsElection(mEpoch, m.tabId, epoch, leaderId))) {
          if (role !== "follower" || leaderId !== m.tabId) {
            becomeFollower(m.tabId, mEpoch, leaseMs, "data-received");
          } else {
            epoch = Math.max(epoch, mEpoch);
            leaseUntil = nowFn() + leaseMs;
          }
          onData(m.payload, m);
        }
        return;
      }

      if (m.type === "HEARTBEAT") {
        if (!active || !m.tabId || typeof m.tabId !== "string" || !isValidEpoch(m.epoch)) return;
        const nextLease = sanitizeLeaseMs(m.leaseMs);
        if (role === "leader") {
          if (winsElection(mEpoch, m.tabId, epoch, tabId)) {
            becomeFollower(m.tabId, mEpoch, nextLease, "split-brain-yield");
          } else {
            // 我方優先權較高，立即重申領導權讓對方退位
            post({ type: "HEARTBEAT", epoch, leaseMs });
          }
        } else if (role === "follower") {
          // 驗證 epoch 與 tabId：同 leader 不可倒退 epoch；不同 leader 僅在租約過期或優先權較高時切換
          if (leaderId === m.tabId) {
            if (mEpoch >= epoch) becomeFollower(m.tabId, mEpoch, nextLease, "heartbeat");
          } else if (!leaderId || nowFn() > leaseUntil || winsElection(mEpoch, m.tabId, epoch, leaderId)) {
            becomeFollower(m.tabId, mEpoch, nextLease, "heartbeat");
          }
        } else {
          if (mEpoch > epoch || winsElection(mEpoch, m.tabId, epoch, tabId)) {
            becomeFollower(m.tabId, mEpoch, nextLease, "heartbeat");
          }
        }
        return;
      }

      if (m.type === "CLAIM") {
        if (!active || !m.tabId || typeof m.tabId !== "string" || !isValidEpoch(m.epoch)) return;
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
        if (!m.tabId || typeof m.tabId !== "string") return;
        const hadPeer = peerCodes.delete(m.tabId);
        if (hadPeer && onPeerCodes) onPeerCodes(getPeerCodes());
        if (!active) return;
        // 只認目前 leader 且具嚴格正整數 epoch（不得小於目前 epoch）的讓位訊號
        if (role === "follower" && leaderId && m.tabId === leaderId && isValidEpoch(m.epoch) && m.epoch >= epoch) {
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
      if (Array.isArray(codes)) lastCodes = sanitizeCodes(codes, MAX_PEER_CODES);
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
      const clean = Array.isArray(codes) ? sanitizeCodes(codes, MAX_PEER_CODES) : null;
      if (clean) lastCodes = clean;
      if (destroyed || !ch || !clean) return;
      post({ type: "WANT_CODES", codes: clean });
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

  /* ===== CPU 止血 P0-B／P0-C：閒置判斷／正式網域白名單／遠端停詢政策（純函式；接線在 watch.html、index.html） ===== */

  const IDLE_TIMEOUT_MS = 15 * 60e3;   // 閒置 15 分鐘停止輪詢
  const IDLE_CHECK_MS = 30e3;          // 呼叫端每 30 秒呼叫一次 check()
  const IDLE_KEEPALIVE_MS = 60e3;      // 有到價提醒／盤中監控規則時，閒置改每 60 秒一次
  const POLICY_MIN_LIVE_MS = 5000;     // 遠端政策只能讓輪詢變慢：下限寫死 5 秒
  const LIVE_HOSTS = Object.freeze(["kline-school.vercel.app", "klinelab-minj3.vercel.app", "localhost", "127.0.0.1", "[::1]"]);

  /**
   * 閒置閘門（純邏輯，不開 timer）。
   * @param {object} opts
   * @param {number} [opts.timeoutMs=900000] 閒置門檻；now() - 最後操作時間 >= timeoutMs 即判定閒置。
   * @param {() => number} [opts.now] 時間來源（毫秒），預設 Date.now，測試可注入。
   * @param {() => number} [opts.lastAct] 外部最後操作時間（P0-C 接頁面的 window.klPollAct，含同源 iframe／上層頁的操作）。
   * @param {(info: {keepAlive: boolean}) => void} [opts.onIdle] 轉為閒置時呼叫一次。
   * @param {() => void} [opts.onWake] 由閒置轉回非閒置時呼叫一次（P0-C 在這裡 kick() 一次）。
   * @param {() => boolean} [opts.keepAlive] 閒置時是否保持低頻輪詢（有啟用到價提醒或盤中監控規則時回 true）。
   * @param {number} [opts.idleIntervalMs=60000] keepAlive 為 true 時，閒置期間的輪詢間隔下限。
   * @param {(where: string, err: unknown) => void} [opts.onError] lastAct／keepAlive 丟例外時呼叫；預設 console.warn（同一處只警告一次）。
   * @returns {{check: () => boolean, activity: () => boolean, isIdle: () => boolean, pollMs: (baseMs: number) => (number|null), keepAlive: () => boolean, lastActAt: () => number}}
   *   check()：呼叫端每 30 秒呼叫；剛轉閒置時回 true。
   *   activity()：使用者操作時呼叫；每次都記下操作時間，剛從閒置喚醒時回 true（連續多次操作只喚醒一次）。
   *   pollMs(baseMs)：非閒置回 baseMs；閒置且 keepAlive() 為 true 回 max(baseMs, idleIntervalMs)；閒置且無提醒回 null（停止輪詢）。
   *   lastActAt()：判斷用的最後操作時間＝max(外部 lastAct(), 閘門建立時間, 最後一次 activity())。
   * P0-C 修 #543 審查的 3 項 P3：
   *   P3-1 activity() 自己記下操作時間，醒來後下一次 check() 不會因外部 lastAct 還沒更新而立刻又判閒置。
   *   P3-2 keepAlive 丟例外視為 true（維持 60 秒低頻，有提醒的分頁不靜默停詢），並經 onError 記錄。
   *   P3-3 外部 lastAct 丟例外或回非有限數字時，改用閘門自己記的時間（建立時間／activity()），不會因此永遠不進閒置；丟例外同樣經 onError 記錄。
   */
  function createIdleGate(opts = {}) {
    const timeoutMs = (typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0) ? opts.timeoutMs : IDLE_TIMEOUT_MS;
    const idleIntervalMs = (typeof opts.idleIntervalMs === "number" && Number.isFinite(opts.idleIntervalMs) && opts.idleIntervalMs > 0) ? opts.idleIntervalMs : IDLE_KEEPALIVE_MS;
    const nowFn = typeof opts.now === "function" ? opts.now : () => Date.now();
    const lastActFn = typeof opts.lastAct === "function" ? opts.lastAct : null;
    const onIdle = typeof opts.onIdle === "function" ? opts.onIdle : () => {};
    const onWake = typeof opts.onWake === "function" ? opts.onWake : () => {};
    const keepAliveFn = typeof opts.keepAlive === "function" ? opts.keepAlive : () => false;
    const warned = new Set();
    const onError = typeof opts.onError === "function" ? opts.onError : (where, err) => {
      if (warned.has(where)) return;
      warned.add(where);
      try { if (typeof console !== "undefined") console.warn(`[KL_POLL] 閒置閘門 ${where} 失敗`, err); } catch {}
    };
    const report = (where, err) => { try { onError(where, err); } catch {} };
    const t0 = Number(nowFn());
    let actAt = Number.isFinite(t0) ? t0 : 0; // 閘門自己記的最後操作（建立時間或 activity()）
    let idle = false;

    function keepAlive() {
      try { return keepAliveFn() === true; } catch (e) { report("keepAlive", e); return true; }
    }

    function lastActAt() {
      let ext = NaN;
      if (lastActFn) {
        try { ext = Number(lastActFn()); } catch (e) { report("lastAct", e); }
      }
      return Number.isFinite(ext) ? Math.max(ext, actAt) : actAt;
    }

    function check() {
      if (idle) return false;
      if (nowFn() - lastActAt() < timeoutMs) return false;
      idle = true;
      onIdle({ keepAlive: keepAlive() });
      return true;
    }

    function activity() {
      const t = Number(nowFn());
      if (Number.isFinite(t) && t > actAt) actAt = t;
      if (!idle) return false;
      idle = false;
      onWake();
      return true;
    }

    function pollMs(baseMs) {
      if (!idle) return baseMs;
      if (!keepAlive()) return null;
      const b = (typeof baseMs === "number" && Number.isFinite(baseMs)) ? baseMs : 0;
      return Math.max(b, idleIntervalMs);
    }

    return { check, activity, isIdle: () => idle, pollMs, keepAlive, lastActAt };
  }

  /**
   * P0-C 接線用的即時輪詢守門：把閒置閘門、正式網域白名單、遠端停詢政策合成一個判斷（純邏輯，不開 timer、不碰 DOM）。
   * @param {object} opts 同 createIdleGate，另加 opts.host（location.host）。
   * @returns {{gate: object, liveOk: boolean, setPolicy: (raw: unknown) => void, policy: () => object, delay: (baseMs: number) => (number|null), state: () => {mode: string, until: (string|null)}}}
   *   delay(baseMs)：盤中 leader 的下一次輪詢間隔；null 代表這個分頁現在不自動輪詢。
   *     預覽網址（不在白名單）或政策 stop → null；閒置且無提醒 → null；閒置有提醒 → 至少 60 秒；其餘至少政策 minLiveMs（只能變慢）。
   *   state().mode："live"｜"slow"（閒置、為提醒以 60 秒更新）｜"idle"（閒置停止）｜"preview"｜"policy"。
   *   政策每次都用 readPolicy(raw, now()) 重算，until 到期後自動恢復。
   */
  function createLiveGuard(opts = {}) {
    const nowFn = typeof opts.now === "function" ? opts.now : () => Date.now();
    const gate = createIdleGate({ ...opts, now: nowFn });
    const liveOk = liveAllowed(opts.host);
    let rawPolicy = null;
    const policy = () => readPolicy(rawPolicy, nowFn());
    function state() {
      if (!liveOk) return { mode: "preview", until: null };
      const p = policy();
      if (p.stop) return { mode: "policy", until: p.until };
      if (gate.isIdle()) return { mode: gate.keepAlive() ? "slow" : "idle", until: null };
      return { mode: "live", until: null };
    }
    function delay(baseMs) {
      if (!liveOk) return null;
      const p = policy();
      if (p.stop) return null;
      const ms = gate.pollMs(baseMs);
      if (ms == null) return null;
      const b = (typeof ms === "number" && Number.isFinite(ms)) ? ms : p.minLiveMs;
      return Math.min(MAX_TIMEOUT_MS, Math.max(b, p.minLiveMs));
    }
    return { gate, liveOk, setPolicy: (raw) => { rawPolicy = raw == null ? null : raw; }, policy, delay, state };
  }

  /**
   * 閒置／停詢提示條的文字（純函式，頁面只負責畫）；mode 為 "live" 或不認得時回 null（不顯示）。
   * @param {{mode: string, until?: (string|null)}} st createLiveGuard().state() 的結果
   * @returns {null | {text: string, btn: string}}
   */
  function holdBarText(st) {
    const mode = st && st.mode;
    if (mode === "idle") return { text: "閒置超過 15 分鐘，已暫停自動更新報價。", btn: "恢復輪詢" };
    if (mode === "slow") return { text: "閒置中：為了到價提醒／監控，改成每 60 秒更新一次。", btn: "恢復即時" };
    if (mode === "preview") return { text: "這是預覽網址，不自動更新即時報價。", btn: "更新一次" };
    if (mode === "policy") {
      let until = "";
      const t = st.until ? Date.parse(st.until) : NaN;
      if (Number.isFinite(t)) until = `（到 ${new Date(t + TW_OFFSET_MS).toISOString().slice(5, 16).replace("T", " ")}）`;
      return { text: `網站暫停自動更新報價${until}。`, btn: "更新一次" };
    }
    return null;
  }

  /**
   * 正式網域白名單：只有正式網域與本機開發允許自動即時輪詢；預覽與舊部署網址回 false。
   * @param {string} hostname location.hostname 或 location.host（可帶埠號，例如 "localhost:3000"、"[::1]:8080"）。
   * @returns {boolean}
   */
  function liveAllowed(hostname) {
    if (typeof hostname !== "string") return false;
    let h = hostname.trim().toLowerCase();
    if (!h) return false;
    if (h === "::1") return true;
    if (h.startsWith("[")) {
      const end = h.indexOf("]");
      if (end < 0) return false;
      const rest = h.slice(end + 1);
      if (rest && !/^:\d{1,5}$/.test(rest)) return false;
      h = h.slice(0, end + 1);
    } else {
      const m = h.match(/^([^:]+)(?::(\d{1,5}))?$/);
      if (!m) return false;
      h = m[1];
    }
    if (h.endsWith(".")) h = h.slice(0, -1);
    return LIVE_HOSTS.includes(h);
  }

  /**
   * 讀遠端停詢政策（learner/data/poll-policy.json）。不丟例外；政策只能讓輪詢變慢。
   * @param {string|object|null|undefined} raw JSON 字串或已解析物件。
   * @param {number} [now] 目前時間（毫秒），預設 Date.now()。
   * @returns {{minLiveMs: number, stop: boolean, until: string|null}}
   *   讀不到、壞 JSON、非物件、until 解析不了或已過期 → 預設值 { minLiveMs: 5000, stop: false, until: null }。
   *   minLiveMs 非有限數字用 5000；小於 5000 夾回 5000；大於 setTimeout 上限時夾到上限（避免溢位變成立即觸發）。
   *   stop 只有嚴格等於 true 才算數。
   */
  function readPolicy(raw, now) {
    const def = () => ({ minLiveMs: POLICY_MIN_LIVE_MS, stop: false, until: null });
    let p = raw;
    if (typeof p === "string") {
      try { p = JSON.parse(p); } catch { return def(); }
    }
    if (!p || typeof p !== "object" || Array.isArray(p)) return def();
    let until = null;
    if (p.until != null) {
      if (typeof p.until !== "string") return def();
      const t = Date.parse(p.until);
      if (!Number.isFinite(t)) return def();
      const n = (typeof now === "number" && Number.isFinite(now)) ? now : Date.now();
      if (n >= t) return def();
      until = p.until;
    }
    const m = p.minLiveMs;
    const minLiveMs = (typeof m === "number" && Number.isFinite(m)) ? Math.min(MAX_TIMEOUT_MS, Math.max(POLICY_MIN_LIVE_MS, m)) : POLICY_MIN_LIVE_MS;
    return { minLiveMs, stop: p.stop === true, until };
  }

  /* ===== CPU 止血 P0-C：頁面接線用的兩個小工具（瀏覽器才呼叫；Node 單元測試用假 window） ===== */

  const ACT_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"];
  const sameOriginWin = (w) => { try { return w && w.document ? w : null; } catch { return null; } };

  /**
   * 記錄使用者操作：win.klPollAct＝最後操作時間；操作時呼叫 onAct，並通知同源的上層頁與 iframe（首頁＋看盤 iframe 視為同一個人在用）。
   * 通知對方只更新對方的 klPollAct 並呼叫對方的 onAct，不再往外傳（不會來回打轉）；往外通知 1 秒最多一次。
   * 提示條（#pollHoldBar）上的操作不算：由按鈕的 click 呼叫各自的 onResume，避免按下就收起、點擊穿透到下面。
   * @param {Window} win
   * @param {() => void} onAct
   * @returns {() => void} 手動標記一次操作（例如分頁切回前景）
   */
  function bindActivity(win, onAct) {
    const now = () => Date.now();
    win.klPollAct = now();
    const local = () => { win.klPollAct = now(); try { onAct(); } catch (e) { try { console.warn("[KL_POLL] onAct 失敗", e); } catch {} } };
    win.klPollPeerAct = local;
    let fanAt = 0;
    const peers = () => {
      const out = [];
      if (win.parent && win.parent !== win) { const p = sameOriginWin(win.parent); if (p) out.push(p); }
      try { for (const f of win.document.querySelectorAll("iframe")) { const w = sameOriginWin(f.contentWindow); if (w) out.push(w); } } catch {}
      return out;
    };
    const fan = (ev) => {
      // 提示條上的操作交給按鈕自己處理：按下時就喚醒會讓提示條在 click 前收起，點擊落到下面的元素
      try { const t = ev && ev.target; if (t && typeof t.closest === "function" && t.closest("#pollHoldBar")) return; } catch {}
      local();
      const t = now();
      if (t - fanAt < 1000) return;
      fanAt = t;
      for (const w of peers()) { try { if (typeof w.klPollPeerAct === "function") w.klPollPeerAct(); } catch {} }
    };
    for (const t of ACT_EVENTS) win.addEventListener(t, fan, { passive: true, capture: true });
    return local;
  }

  /**
   * 閒置／停詢提示條：同源的首頁＋看盤 iframe 共用最上層頁面的一條（iframe 依內容撐高，自己的 fixed 會跑到看不到的地方）。
   * 每個呼叫端用自己的 key 登記狀態；顯示優先序 policy > preview > idle > slow；按鈕會呼叫所有登記中（有提示）的 onResume。
   * @param {Window} win 呼叫端的 window
   * @param {string} key 呼叫端代號（"index"、"watch"）
   * @param {null | {mode: string, until?: (string|null)}} st 目前狀態；null 或 live 代表這個呼叫端不需要提示
   * @param {() => void} onResume 按「恢復輪詢／更新一次」時呼叫
   */
  const HOLD_ORDER = ["policy", "preview", "idle", "slow"];
  function holdBar(win, key, st, onResume) {
    let top = win;
    try { if (win.top && win.top !== win && sameOriginWin(win.top)) top = win.top; } catch {}
    const reg = top.__klHold || (top.__klHold = new Map());
    if (st && holdBarText(st)) reg.set(key, { st, onResume }); else reg.delete(key);
    const doc = top.document;
    let bar = doc.getElementById("pollHoldBar");
    const items = [...reg.values()];
    const pick = HOLD_ORDER.map(m => items.find(x => x.st.mode === m)).find(Boolean);
    if (!pick) { if (bar) { bar.hidden = true; bar.style.display = "none"; } return null; }
    if (!bar) {
      // 有 core.js 的 #klFloatStack（底部浮動提示條共用堆疊槽，#9）就放進去，和「有新版本」「離線中」由下往上排、不重疊；
      // 沒有（只載 poll.js 的頁面，或 klFloatStack() 回 null）才自己 position:fixed（z-index 9998，和改版前相同），垂直位置放在樣式表：手機（≤640px）抬高到「回到最上面」#toTop（底部 116px、高 44px）與 AI 助手上方
      let slot = null;
      try { if (typeof top.klFloatStack === "function") slot = top.klFloatStack(); } catch {}
      if (!slot && !doc.getElementById("pollHoldCss")) { const css = doc.createElement("style"); css.id = "pollHoldCss"; css.textContent = "#pollHoldBar{bottom:calc(124px + env(safe-area-inset-bottom,0px))}@media (max-width:640px){#pollHoldBar{bottom:calc(172px + env(safe-area-inset-bottom,0px))}}"; (doc.head || doc.documentElement).appendChild(css); }
      bar = doc.createElement("div"); bar.id = "pollHoldBar"; bar.className = "poll-hold"; bar.setAttribute("role", "status"); bar.setAttribute("aria-live", "polite");
      bar.style.cssText = (slot ? "" : "position:fixed;left:12px;right:12px;margin:0 auto;z-index:9998;") + "width:fit-content;display:flex;align-items:center;gap:10px;max-width:560px;box-sizing:border-box;padding:8px 8px 8px 14px;border-radius:12px;border:1px solid var(--line,#444);background:var(--surface,#1d1d1f);color:var(--ink,#eee);font:inherit;font-size:13.5px;line-height:1.4;box-shadow:0 6px 20px rgba(0,0,0,.35)";
      const span = doc.createElement("span"); span.className = "poll-hold-t"; span.style.cssText = "flex:1 1 auto;min-width:0";
      const btn = doc.createElement("button"); btn.type = "button"; btn.className = "poll-hold-b"; btn.style.cssText = "flex:0 0 auto;min-height:36px;padding:6px 14px;border-radius:99px;border:1px solid var(--line,#444);background:var(--ink,#eee);color:var(--surface,#1d1d1f);font:inherit;font-size:13.5px;cursor:pointer;white-space:nowrap";
      btn.addEventListener("click", () => {
        for (const x of [...(top.__klHold || new Map()).values()]) { try { x.onResume(); } catch (e) { try { console.warn("[KL_POLL] onResume 失敗", e); } catch {} } }
      });
      bar.append(span, btn);
      (slot || doc.body || doc.documentElement).appendChild(bar);
    }
    const t = holdBarText(pick.st);
    bar.dataset.mode = pick.st.mode;
    bar.querySelector(".poll-hold-t").textContent = t.text;
    bar.querySelector(".poll-hold-b").textContent = t.btn;
    bar.hidden = false;
    bar.style.display = "flex";
    return pick.st.mode;
  }

  const KL_POLL = {
    IDLE_TIMEOUT_MS,
    IDLE_CHECK_MS,
    IDLE_KEEPALIVE_MS,
    POLICY_MIN_LIVE_MS,
    LIVE_HOSTS,
    createIdleGate,
    createLiveGuard,
    holdBarText,
    bindActivity,
    holdBar,
    liveAllowed,
    readPolicy,
    BACKOFF_STEPS,
    JITTER_MIN_MS,
    JITTER_MAX_MS,
    MAX_PEER_CODES,
    isTwTradingWindow,
    msUntilNextTwOpen,
    msUntilNextUsOpen,
    msUntilNextFutOpen,
    msUntilNextMarketOpen,
    backoffBase,
    applyJitter,
    backoffDelay,
    winsElection,
    isValidEpoch,
    isValidCode,
    sanitizeCodes,
    createLeaderElector,
  };

  root.KL_POLL = KL_POLL;
  if (typeof module === "object" && module.exports) module.exports = KL_POLL;
})(typeof globalThis !== "undefined" ? globalThis : window);
