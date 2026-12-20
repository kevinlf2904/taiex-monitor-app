// 大盤 → 預測市場小四項 E2E（390／1280）：機率說明、多選項橫條比例與 highlight、台灣時間結算分組、分享 #hash 定位展開、惡意字串不注入
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

// 以測試當下的台灣時間（UTC+8）動態產生各分組測試時間，確保跨日／本週／本月／更晚／無日期永遠可穩定驗證
function makeFixture() {
  const nowMs = Date.now();
  const tw = new Date(nowMs + 8 * 3600e3);
  const y = tw.getUTCFullYear(), m = tw.getUTCMonth() + 1, d = tw.getUTCDate(), dow = tw.getUTCDay();
  const twIso = (yr, mo, da, hh = 12, mm = 0) => new Date(Date.UTC(yr, mo - 1, da, hh - 8, mm, 0)).toISOString();
  const ymdStr = (yr, mo, da) => `${yr}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}`;

  // 昨天（台北昨天 18:00，已過期但尚未關閉）
  const yest = new Date(Date.UTC(y, m - 1, d - 1));
  const yestAt = twIso(yest.getUTCFullYear(), yest.getUTCMonth() + 1, yest.getUTCDate(), 18, 0);
  // 今天（台北今天 23:30）
  const todayAt = twIso(y, m, d, 23, 30);
  // 本週（若今天不是週日，取台北明天 00:30；若今天是週日就跳過本週檢驗）
  const hasWeek = dow !== 0;
  const tmr = new Date(Date.UTC(y, m - 1, d + 1));
  const weekAt = hasWeek ? twIso(tmr.getUTCFullYear(), tmr.getUTCMonth() + 1, tmr.getUTCDate(), 0, 30) : null;
  // 本月（本週日之後、同月底前；若本月已無剩餘日就不強求本月組）
  const daysToSun = (7 - dow) % 7;
  const afterWeek = new Date(Date.UTC(y, m - 1, d + daysToSun + 1));
  const hasMonth = afterWeek.getUTCFullYear() === y && afterWeek.getUTCMonth() + 1 === m;
  const monthAt = hasMonth ? twIso(afterWeek.getUTCFullYear(), afterWeek.getUTCMonth() + 1, afterWeek.getUTCDate(), 18, 0) : null;
  // 更晚（明年 6/15）
  const laterAt = twIso(y + 1, 6, 15, 20, 0);

  const events = [
    {
      id: "ev-expired",
      title: "Fed minutes expired yesterday?",
      url: "https://polymarket.com/event/expired",
      cat: "聯準會與利率",
      by: { src: "title", kw: "Fed" },
      vol: 1.5e6,
      vol24: 8e4,
      low: false,
      end: ymdStr(yest.getUTCFullYear(), yest.getUTCMonth() + 1, yest.getUTCDate()),
      endAt: yestAt,
      markets: [{ q: "Released?", label: "Yes", yes: 0.91, d1: 0, vol: 8e4 }],
    },
    {
      id: "ev-today-lo",
      title: "Fed emergency statement today (lower vol24)?",
      url: "https://polymarket.com/event/today-lo",
      cat: "聯準會與利率",
      by: { src: "title", kw: "Fed" },
      vol: 1e6,
      vol24: 5e4,
      low: false,
      end: ymdStr(y, m, d),
      endAt: todayAt,
      markets: [{ q: "Emergency statement?", label: "Yes", yes: 0.4, d1: 0.02, vol: 5e4 }],
    },
    {
      id: "ev-today-hi",
      title: "Fed rate decision multi-option?",
      url: "https://polymarket.com/event/today-hi",
      cat: "聯準會與利率",
      by: { src: "title", kw: "Fed" },
      vol: 2e7,
      vol24: 3e6,
      low: false,
      end: ymdStr(y, m, d),
      endAt: todayAt,
      markets: [
        { q: "Will Fed cut 25 bps?", label: "25 bps cut", yes: 0.72, d1: 0.05, vol: 1.5e6 },
        { q: "Will Fed hold rates?", label: "No change", yes: 0.2, d1: -0.04, vol: 8e5 },
        { q: "Will Fed hike 25 bps?", label: "25 bps hike", yes: 0.08, d1: -0.01, vol: 2e5 },
      ],
    },
    ...(hasWeek ? [{
      id: "ev-week",
      title: "Taiwan export order report this week?",
      url: "https://polymarket.com/event/week",
      cat: "台海與地緣政治",
      by: { src: "title", kw: "Taiwan" },
      vol: 3e6,
      vol24: 4e5,
      low: true,
      end: ymdStr(tmr.getUTCFullYear(), tmr.getUTCMonth() + 1, tmr.getUTCDate()),
      endAt: weekAt,
      markets: [{ q: "Beat?", label: "Yes", yes: 0.55, d1: 0.01, vol: 4e5 }],
    }] : []),
    ...(hasMonth ? [{
      id: "ev-month",
      title: "US CPI print this month?",
      url: "https://polymarket.com/event/month",
      cat: "經濟數據與衰退",
      by: { src: "title", kw: "CPI" },
      vol: 5e6,
      vol24: 6e5,
      low: false,
      end: ymdStr(afterWeek.getUTCFullYear(), afterWeek.getUTCMonth() + 1, afterWeek.getUTCDate()),
      endAt: monthAt,
      markets: [{ q: "CPI < 2.5%?", label: "Below 2.5%", yes: 0.62, d1: 0, vol: 6e5 }],
    }] : []),
    {
      id: "ev-later",
      title: "US tariff deal next year?",
      url: "https://polymarket.com/event/later",
      cat: "關稅與貿易",
      by: { src: "title", kw: "tariff" },
      vol: 8e6,
      vol24: 9e5,
      low: false,
      end: `${y + 1}-06-15`,
      endAt: laterAt,
      markets: [{ q: "Deal signed?", label: "Signed", yes: 0.35, d1: 0.02, vol: 9e5 }],
    },
    {
      id: "ev-noend",
      title: "Nvidia market cap milestone (no end date)?",
      url: "https://polymarket.com/event/noend",
      cat: "美股與企業",
      by: { src: "title", kw: "Nvidia" },
      vol: 4e6,
      vol24: 2e5,
      low: true,
      end: null,
      endAt: null,
      markets: [{ q: "Hit $5T?", label: "Hit $5T", yes: 0.18, d1: 0, vol: 2e5 }],
    },
    {
      id: 'ev-xss"><img src=x onerror=window.__xss=1>',
      title: 'Nvidia <img src=x onerror="window.__xss=1"> earnings?',
      url: "https://polymarket.com/event/xss",
      cat: "美股與企業",
      by: { src: "title", kw: "Nvidia" },
      vol: 2e6,
      vol24: 1e5,
      low: false,
      end: `${y + 1}-06-15`,
      endAt: laterAt,
      markets: [
        { q: '<script>window.__xss=2</script>Beat?', label: '<b>Beat</b><img src=x onerror="window.__xss=3">', yes: 0.65, d1: 0.01, vol: 1e5 },
        { q: "Miss?", label: "Miss", yes: 0.35, d1: -0.01, vol: 5e4 },
      ],
    },
  ];

  // 補 40 件更晚事件，用來驗證 #poly-target 即使排在預設 40 件之後也能自動展開並捲到定位
  for (let i = 1; i <= 40; i++) {
    events.push({
      id: `ev-pad-${i}`,
      title: `Gold filler event ${i}?`,
      url: `https://polymarket.com/event/pad-${i}`,
      cat: "原物料與加密貨幣",
      by: { src: "title", kw: "Gold" },
      vol: 5e5,
      vol24: 5e4 - i * 100,
      low: false,
      end: `${y + 1}-06-15`,
      endAt: laterAt,
      markets: [{ q: `Gold ${i}?`, label: "", yes: 0.5, d1: 0, vol: 5e4 }],
    });
  }
  events.push({
    id: "ev-deep-target",
    title: "Fed deep link target event?",
    url: "https://polymarket.com/event/deep-target",
    cat: "聯準會與利率",
    by: { src: "title", kw: "Fed" },
    vol: 2e5,
    vol24: 1000,
    low: true,
    end: `${y + 1}-06-15`,
    endAt: laterAt,
    markets: [{ q: "Deep target?", label: "Target Yes", yes: 0.81, d1: 0.03, vol: 1000 }],
  });

  return { data: { ok: true, at: new Date(nowMs).toISOString(), source: "Polymarket", events }, hasWeek, hasMonth };
}

for (const width of [1280, 390]) test(`預測市場小四項 ${width}px`, async () => {
  const { data, hasWeek, hasMonth } = makeFixture();
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width, touch: width < 500 });
  await ctx.route("**/api/poly", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(data) }));
  await p.evaluate(() => {
    window.__copied = null;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: txt => { window.__copied = txt; return Promise.resolve(); } },
    });
    setLt("mkt");
  });
  await p.waitForTimeout(400);
  await p.click('#lx [data-mk="mkReg"][data-v="poly"]');
  await p.waitForSelector("#lx .pmgrp");

  // 1. 台灣時間結算分組標題與組內 vol24 排序
  const grps = await p.$$eval("#lx .pmgrp", L => L.map(g => ({
    key: g.dataset.pmgrp,
    title: g.querySelector(".pmgrp-hd")?.textContent,
    ids: [...g.querySelectorAll(".mk.pm")].map(c => c.dataset.pmk),
  })));
  const expectedOrder = ["today", ...(hasWeek ? ["week"] : []), ...(hasMonth ? ["month"] : []), "later", "expired"];
  assert.deepEqual(grps.map(g => g.key), expectedOrder, "分組依今天／本週／本月／更晚／已過期順序顯示");
  const todayGrp = grps.find(g => g.key === "today");
  assert.match(todayGrp.title, /今天結算/);
  assert.deepEqual(todayGrp.ids, ["c:ev-today-hi", "c:ev-today-lo"], "今天組內依 vol24 由大到小排序，不得混入過期事件");
  const expGrp = grps.find(g => g.key === "expired");
  assert.ok(expGrp, "應有獨立已過期分組");
  assert.match(expGrp.title, /已過期/);
  assert.deepEqual(expGrp.ids, ["c:ev-expired"]);
  assert.match(await p.textContent('#lx .mk.pm[data-pmk="c:ev-expired"] .pmexp'), /已過期/);
  const laterGrp = grps.find(g => g.key === "later");
  assert.match(laterGrp.title, /更晚結算/);
  assert.ok(laterGrp.ids.includes("c:ev-noend"), "無結算日事件歸入更晚結算組");

  // 2. 多選項橫條：390 與 1280 皆可見、寬度照 yes 比例、最高者 highlight
  // 取元素與量測放同一個 evaluate：$$eval 是「先取 handle、再量」兩次往返，中間若 #lx 重畫，量到的是已移出 DOM 的舊節點（rect 全 0）
  const bars = await p.evaluate(() => {
    const card = document.querySelector('#lx .mk.pm[data-pmk="c:ev-today-hi"]');
    if (!card) return null;
    return [...card.querySelectorAll(".pmrows .pmopt")].map(btn => {
      const track = btn.querySelector(".pmbar").getBoundingClientRect();
      const fill = btn.querySelector(".pmbar-fill").getBoundingClientRect();
      return {
        top: btn.classList.contains("pmopt-top"),
        dataTop: btn.dataset.top || "",
        trackW: track.width,
        fillW: fill.width,
        fillH: fill.height,
        bg: getComputedStyle(btn.querySelector(".pmbar-fill")).backgroundColor,
        conn: btn.isConnected && !!btn.querySelector(".pmbar-fill")?.isConnected,
        sized: track.width > 0 && track.height > 0 && fill.width > 0 && fill.height > 0,
      };
    });
  });
  assert.ok(bars, `${width}px 找得到 today-hi 卡片（量測沒有撲空）`);
  assert.equal(bars.length, 3);
  for (const b of bars) {
    assert.ok(b.conn, `${width}px 量的是畫面上的橫條節點`);
    assert.ok(b.sized, `${width}px 橫條量到非 0 尺寸`);
    assert.ok(b.trackW > 40, `${width}px 橫條軌道可見 (${b.trackW})`);
    assert.ok(b.fillH >= 4, `${width}px 橫條高度可見 (${b.fillH})`);
  }
  assert.ok(bars[0].fillW > bars[1].fillW && bars[1].fillW > bars[2].fillW, "橫條長度依 yes 機率遞減");
  assert.ok(Math.abs(bars[0].fillW / bars[0].trackW - 0.72) < 0.04, "72% 橫條比例準確");
  assert.ok(Math.abs(bars[1].fillW / bars[1].trackW - 0.2) < 0.04, "20% 橫條比例準確");
  assert.equal(bars[0].top, true, "最高機率選項有 pmopt-top highlight");
  assert.equal(bars[0].dataTop, "1");
  assert.equal(bars[1].top, false);
  assert.equal(bars[2].top, false);
  assert.notEqual(bars[0].bg, bars[1].bg, "最高選項橫條顏色與其他選項有區隔");

  // 3. 機率說明：正常事件＋low 事件
  await p.click('#lx .mk.pm[data-pmk="c:ev-today-hi"] .pmtog');
  await p.waitForSelector('#lx .mk.pm[data-pmk="c:ev-today-hi"] .pmdet .pm-explain');
  const expHi = await p.textContent('#lx .mk.pm[data-pmk="c:ev-today-hi"] .pmdet .pm-explain');
  assert.match(expHi, /怎麼讀機率/);
  assert.match(expHi, /72%/);
  assert.match(expHi, /約 7 成/);
  assert.match(expHi, /真錢交易價格/);
  assert.match(expHi, /並非結果保證/);
  assert.doesNotMatch(expHi, /成交量低/);
  assert.match(await p.textContent('#lx .mk.pm[data-pmk="c:ev-today-hi"] .pmdet .d-kv'), /23:30（台北）/);
  // 展開區多選項橫條與最高者 highlight
  assert.equal(await p.$$eval('#lx .mk.pm[data-pmk="c:ev-today-hi"] .pmdrows li.pmd-top', L => L.length), 1);

  await p.click('#lx .mk.pm[data-pmk="c:ev-noend"] .pmtog');
  await p.waitForSelector('#lx .mk.pm[data-pmk="c:ev-noend"] .pmdet .pm-explain-low');
  assert.match(await p.textContent('#lx .mk.pm[data-pmk="c:ev-noend"] .pmdet .pm-explain-low'), /成交量低.*參考性有限/);

  // 4. 惡意字串不注入
  await p.evaluate(() => {
    const cards = [...document.querySelectorAll("#lx .mk.pm")];
    const x = cards.find(c => c.dataset.pmk.includes("ev-xss"));
    x?.querySelector(".pmtog")?.click();
  });
  await p.waitForFunction(() => [...document.querySelectorAll("#lx .mk.pm")].some(c => c.dataset.pmk.includes("ev-xss") && c.querySelector(".pmdet")));
  assert.equal(await p.evaluate(() => window.__xss), undefined, "惡意字串不得觸發 XSS");
  assert.equal(await p.$$eval("#lx .mk.pm img, #lx .mk.pm script", L => L.length), 0, "惡意 HTML 標籤不得注入 DOM");

  // 5. 分享按鈕複製 #poly-<id> 且不收合已展開卡片
  await p.click('#lx .mk.pm[data-pmk="c:ev-today-hi"] .pmshare');
  await p.waitForFunction(() => !!window.__copied);
  assert.match(await p.evaluate(() => window.__copied), /#poly-ev-today-hi$/);
  assert.equal(await p.textContent('#lx .mk.pm[data-pmk="c:ev-today-hi"] .pmshare'), "已複製連結");
  assert.ok(await p.$('#lx .mk.pm[data-pmk="c:ev-today-hi"] .pmdet'), "點分享連結不收合詳情");

  assert.ok(await noHOverflow(p), `${width}px 無水平溢出`);
  await ctx.close();
  assert.deepEqual(errs, []);
});

for (const width of [1280, 390]) test(`預測市場分享 #poly-<id> 直連定位展開 ${width}px`, async () => {
  const { data } = makeFixture();
  const ctx = await B.newContext({ viewport: { width, height: 1000 }, hasTouch: width < 500, isMobile: width < 500, serviceWorkers: "block" });
  const errs = [];
  await ctx.addInitScript(() => { try { localStorage.setItem("kline:watch:onbOff", "true"); } catch {} });
  await mock(ctx);
  // 必須在導航前覆寫 /api/poly，讓啟動時的 #poly-<id> 路由直接吃到包含目標事件的假資料
  await ctx.route("**/api/poly", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(data) }));
  const p = await ctx.newPage();
  p.on("pageerror", e => errs.push(`${width} ${e.message}`));
  await p.goto(`${S.url}/learner/watch.html#poly-ev-deep-target`);
  // 等待預測市場載入並自動展開目標事件（它排在第 45 件之後，須自動展開全部並定位）
  await p.waitForSelector('#lx .mk.pm[data-pmk="c:ev-deep-target"] .pmdet', { timeout: 10000 });
  assert.equal(await p.evaluate(() => W.lt + ":" + W.mkReg), "mkt:poly");
  // 同一個 evaluate 內重新查元素再量：$eval 是「先取 handle、再量」兩次往返，中間若有其他資料載入完成觸發 renderList 重畫 #lx，
  // 量到的會是已被移出 DOM 的舊節點（rect 全 0），CI 機器慢時偶發誤判（見 PR 說明）
  const pos = await p.evaluate(() => {
    const el = document.querySelector('#lx .mk.pm[data-pmk="c:ev-deep-target"]');
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, vh: window.innerHeight, y: window.scrollY };
  });
  assert.ok(pos.y > 0, `${width}px 已自動捲動到目標事件 (scrollY=${pos.y})`);
  assert.ok(pos.top < pos.vh && pos.bottom > 0, `${width}px 目標事件位於可視範圍內`);
  assert.ok(await noHOverflow(p), `${width}px 直連無水平溢出`);
  // 同頁 hashchange 切換另一個事件也能定位展開
  await p.evaluate(() => { location.hash = "#poly-ev-today-lo"; });
  await p.waitForSelector('#lx .mk.pm[data-pmk="c:ev-today-lo"] .pmdet', { timeout: 5000 });
  await ctx.close();
  assert.deepEqual(errs, []);
});

test("P2-01 全域前 40 分組、end 排序、搜尋與再顯示回歸", async () => {
  const nowMs = Date.now();
  const tw = new Date(nowMs + 8 * 3600e3);
  const y = tw.getUTCFullYear(), m = tw.getUTCMonth() + 1, d = tw.getUTCDate();
  const twIso = (yr, mo, da, hh = 12, mm = 0) => new Date(Date.UTC(yr, mo - 1, da, hh - 8, mm, 0)).toISOString();
  const ymdStr = (yr, mo, da) => `${yr}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}`;
  const todayAt = twIso(y, m, d, 23, 30);
  const tmr = new Date(Date.UTC(y, m - 1, d + 1));
  const yest = new Date(Date.UTC(y, m - 1, d - 1));
  const laterAt = twIso(y + 1, 6, 15, 20, 0);

  const events = [];
  // 25 件今天 + 20 件明天（vol24 較低，1000..4500）
  for (let i = 1; i <= 25; i++) {
    events.push({
      id: `today-${i}`, title: `Today low ${i}?`, url: `https://polymarket.com/event/t-${i}`,
      cat: "聯準會與利率", by: { src: "title", kw: "Today" }, vol: 1e4, vol24: 4500 - i * 10, low: false,
      end: ymdStr(y, m, d), endAt: todayAt,
      markets: [{ q: `T${i}?`, label: "Yes", yes: 0.5, d1: 0, vol: 1e3 }],
    });
  }
  for (let i = 1; i <= 20; i++) {
    events.push({
      id: `tmr-${i}`, title: `Tomorrow low ${i}?`, url: `https://polymarket.com/event/tmr-${i}`,
      cat: "聯準會與利率", by: { src: "title", kw: "Tomorrow" }, vol: 1e4, vol24: 2000 - i * 10, low: false,
      end: ymdStr(tmr.getUTCFullYear(), tmr.getUTCMonth() + 1, tmr.getUTCDate()),
      endAt: twIso(tmr.getUTCFullYear(), tmr.getUTCMonth() + 1, tmr.getUTCDate(), 12, 0),
      markets: [{ q: `M${i}?`, label: "Yes", yes: 0.5, d1: 0, vol: 1e3 }],
    });
  }
  // 1 件更晚但超高 24h 成交量（vol24=9e6）＋ 1 件已過期高成交量（vol24=8e6）
  events.push({
    id: "later-whale", title: "Whale later event?", url: "https://polymarket.com/event/whale",
    cat: "關稅與貿易", by: { src: "title", kw: "Whale" }, vol: 1e7, vol24: 9e6, low: false,
    end: `${y + 1}-06-15`, endAt: laterAt,
    markets: [{ q: "Whale?", label: "Yes", yes: 0.6, d1: 0.02, vol: 9e6 }],
  });
  events.push({
    id: "exp-whale", title: "Expired high vol event?", url: "https://polymarket.com/event/exp-whale",
    cat: "關稅與貿易", by: { src: "title", kw: "Expired" }, vol: 9e6, vol24: 8e6, low: false,
    end: ymdStr(yest.getUTCFullYear(), yest.getUTCMonth() + 1, yest.getUTCDate()),
    endAt: twIso(yest.getUTCFullYear(), yest.getUTCMonth() + 1, yest.getUTCDate(), 18, 0),
    markets: [{ q: "Exp?", label: "Yes", yes: 0.9, d1: 0, vol: 8e6 }],
  });

  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await ctx.route("**/api/poly", r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, at: new Date(nowMs).toISOString(), source: "Polymarket", events }) }));
  await p.evaluate(() => setLt("mkt"));
  await p.waitForTimeout(300);
  await p.click('#lx [data-mk="mkReg"][data-v="poly"]');
  await p.waitForSelector("#lx .pmgrp");

  // 預設 vol24：先依全域前 40 再分組，高成交量更晚事件不能被前面分組擠掉
  assert.equal(await p.$$eval("#lx .mk.pm", L => L.length), 40, "預設最多顯示 40 件");
  assert.ok(await p.$('#lx .pmgrp[data-pmgrp="later"] .mk.pm[data-pmk="c:later-whale"]'), "全域前 40 中的高成交量更晚事件必須保留並出現在更晚分組");
  assert.ok(await p.$('#lx .pmgrp[data-pmgrp="expired"] .mk.pm[data-pmk="c:exp-whale"]'), "過期事件應獨立出現在已過期分組");
  assert.ok(await p.$('#lx [data-pmall]'), "超過 40 件時顯示再顯示按鈕");

  // 切到結算日近（end）排序：未過期結算日近的先入前 40，已過期不搶走未過期名額
  await p.click('#lx [data-mk="pmSort"][data-v="end"]');
  const firstCardId = await p.$eval("#lx .mk.pm", el => el.dataset.pmk);
  assert.match(firstCardId, /^c:today-/, "end 排序最前面應為今天結算事件而非過期事件");

  // 搜尋不受 40 件上限限制（可搜到排在後面的 tmr-20）
  await p.fill("#pmQ", "Tomorrow low 20");
  assert.equal(await p.$$eval("#lx .mk.pm", L => L.length), 1);
  assert.ok(await p.$('#lx .mk.pm[data-pmk="c:tmr-20"]'));

  // 清空搜尋後按「再顯示」可展開全部 47 件
  await p.fill("#pmQ", "");
  await p.click("#lx [data-pmall]");
  assert.equal(await p.$$eval("#lx .mk.pm", L => L.length), 47);

  await ctx.close();
  assert.deepEqual(errs, []);
});

test("P3-01 Clipboard fallback：execCommand false／例外不顯示已複製，true 才顯示", async () => {
  const { data } = makeFixture();
  const { ctx, p, errs } = await open(B, S.url, "watch.html", { width: 1280 });
  await ctx.route("**/api/poly", r => r.fulfill({ contentType: "application/json", body: JSON.stringify(data) }));
  await p.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    document.execCommand = () => false;
    setLt("mkt");
  });
  await p.waitForTimeout(300);
  await p.click('#lx [data-mk="mkReg"][data-v="poly"]');
  await p.waitForSelector('#lx .mk.pm[data-pmk="c:ev-today-hi"] .pmshare');

  const btnSel = '#lx .mk.pm[data-pmk="c:ev-today-hi"] .pmshare';
  await p.click(btnSel);
  assert.equal(await p.textContent(btnSel), "複製失敗，請手動複製網址");
  assert.equal(await p.$eval(btnSel, el => el.classList.contains("copied")), false);

  // execCommand 拋錯同樣不顯示已複製
  await p.evaluate(() => { document.execCommand = () => { throw new Error("blocked"); }; });
  await p.click(btnSel);
  assert.equal(await p.textContent(btnSel), "複製失敗，請手動複製網址");
  assert.equal(await p.$eval(btnSel, el => el.classList.contains("copied")), false);

  // execCommand 回傳 true 才顯示已複製
  await p.evaluate(() => { document.execCommand = () => true; });
  await p.click(btnSel);
  assert.equal(await p.textContent(btnSel), "已複製連結");
  assert.equal(await p.$eval(btnSel, el => el.classList.contains("copied")), true);

  await ctx.close();
  assert.deepEqual(errs, []);
});

test("既有 hash 路由回歸：#daily、#radar/matrix、#market/tw、#2330 不被 #poly- 攔截", async () => {
  const cases = [
    ["#daily", () => W.lt === "today"],
    ["#radar/matrix", () => W.lt === "money"],
    ["#market/tw", () => W.lt === "mkt" && W.mkReg === "tw"],
    ["#2330", () => W.sel === "2330"],
  ];
  for (const [hash, check] of cases) {
    const { ctx, p, errs } = await open(B, S.url, `watch.html${hash}`, { width: 1280 });
    await p.waitForFunction(check, null, { timeout: 10000 });
    assert.equal(await p.evaluate(() => W.mkReg === "poly"), false, `${hash} 不得誤進預測市場`);
    await ctx.close();
    assert.deepEqual(errs, []);
  }
});
