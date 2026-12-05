// IA-B Phase 3.5：學堂區 4 個二級入口整理（課程／圖表實驗室／AI 截圖診斷／實戰練習 3 合 1）、
// 獨立練習模式記憶（不改動既有 kline:tab／kline:schoolTab 與學習紀錄）、新舊路由相容、?code= 相容、6 斷點與鍵盤導覽
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, serve, open, mock, noHOverflow } from "./_harness.mjs";

const S = await serve(), B = await (await chromium()).launch();
test.after(async () => { await B.close(); S.close(); });

async function openSchool(path, { width = 1280, touch = false, seed = null } = {}) {
  const ctx = await B.newContext({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
  if (seed) await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem("kline:" + k, JSON.stringify(v)); }, seed);
  await mock(ctx);
  const p = await ctx.newPage(); const errs = [];
  p.on("pageerror", e => errs.push(e.message));
  await p.goto(`${S.url}/learner/${path}`, { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => typeof CUR_ZONE === "string");
  return { ctx, p, errs };
}

test("學堂 4 個二級入口順序正確、實戰練習 3 合 1 切換與獨立偏好記憶（不改寫舊鍵與學習紀錄）", async () => {
  const learnSeed = {
    doneIds: ["l1", "l2"],
    quizBest: 10,
    dailyStreak: { last: "2026-12-01", n: 3, best: 5 },
    tab: "learn",
    schoolTab: "learn",
  };
  const { ctx, p, errs } = await openSchool("index.html", { width: 1280, seed: learnSeed });

  // 既有使用者 tab="learn" 無損進入學堂課程，且 #schoolNav 固定為 4 個二級入口
  assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB, $("#schoolNav").hidden, $("#practiceNav").hidden, $("#progChip").hidden]), ["school", "learn", false, true, false]);
  assert.deepEqual(await p.$$eval("#schoolNav [role=tab]", L => L.map(b => b.textContent.trim())), ["課程", "圖表實驗室", "AI 截圖診斷", "實戰練習"]);

  // 課程尾端可直接跳圖表實驗室與實戰練習
  await p.click("#lessonLab");
  assert.deepEqual(await p.evaluate(() => [CUR_SUB, $("#view-lab").hidden, $("#practiceNav").hidden, $("#tab-btn-lab").getAttribute("aria-selected")]), ["lab", false, true, "true"]);

  await p.click("#tab-btn-learn");
  await p.click("#lessonPractice");
  assert.deepEqual(await p.evaluate(() => [CUR_SUB, $("#view-challenge").hidden, $("#practiceNav").hidden, $("#tab-btn-practice").getAttribute("aria-selected"), $("#tab-btn-challenge").getAttribute("aria-selected")]), ["challenge", false, false, "true", "true"]);
  assert.deepEqual(await p.$$eval("#practiceNav [role=tab]", L => L.map(b => b.textContent.trim())), ["判讀挑戰", "觀念測驗", "畫線練習"]);

  // 在實戰練習內依序切換：判讀挑戰 → 觀念測驗 → 畫線練習
  await p.click('#practiceNav [data-tab="quiz"]');
  assert.deepEqual(await p.evaluate(() => [CUR_SUB, $("#view-quiz").hidden, $("#view-challenge").hidden, $("#tab-btn-practice").getAttribute("aria-selected"), $("#tab-btn-quiz").getAttribute("aria-selected")]), ["quiz", false, true, "true", "true"]);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:practice"))), "quiz");

  await p.click('#practiceNav [data-tab="draw"]');
  await p.waitForFunction(() => dr.D, null, { timeout: 15000 });
  assert.deepEqual(await p.evaluate(() => [CUR_SUB, $("#view-draw").hidden, $("#tab-btn-practice").getAttribute("aria-selected"), $("#tab-btn-draw").getAttribute("aria-selected")]), ["draw", false, "true", "true"]);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:nav:v1:practice"))), "draw");

  // 切到課程再點「實戰練習」應還原到上次練習模式（畫線練習），不重置回判讀挑戰
  await p.click("#tab-btn-learn");
  assert.equal(await p.evaluate(() => $("#practiceNav").hidden), true, "離開實戰練習時隱藏 #practiceNav");
  await p.click("#tab-btn-practice");
  assert.deepEqual(await p.evaluate(() => [CUR_SUB, $("#view-draw").hidden, $("#practiceNav").hidden]), ["draw", false, false]);

  // 切到市場再回到學堂，也自動還原上次學堂子頁（畫線練習）
  await p.click("#tab-btn-market");
  assert.deepEqual(await p.evaluate(() => [$("#schoolNav").hidden, $("#practiceNav").hidden, $("#progChip").hidden]), [true, true, true]);
  await p.click("#tab-btn-school");
  assert.deepEqual(await p.evaluate(() => [CUR_ZONE, CUR_SUB, $("#view-draw").hidden, $("#practiceNav").hidden]), ["school", "draw", false, false]);

  // 助教上下文支援實戰練習三種模式（含畫線練習）
  assert.match(await p.evaluate(() => chatContext()), /畫線練習/);

  // 嚴格驗證：舊鍵 kline:tab、kline:schoolTab 與學習紀錄鍵皆原封不動
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:tab"))), "learn", "絕不可覆寫 kline:tab");
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("kline:schoolTab"))), "learn", "絕不可覆寫 kline:schoolTab");
  assert.deepEqual(await p.evaluate(() => [store.get("doneIds"), store.get("quizBest"), store.get("dailyStreak")]), [learnSeed.doneIds, learnSeed.quizBest, learnSeed.dailyStreak]);
  await ctx.close(); assert.deepEqual(errs, []);
});

test("既有使用者記憶無損映射與所有新舊學堂路由／?code= 相容", async () => {
  // 既有使用者上次停在學堂畫線練習（kline:tab="school", kline:schoolTab="draw"）
  const legacy = await openSchool("index.html", { width: 1280, seed: { tab: "school", schoolTab: "draw" } });
  assert.deepEqual(await legacy.p.evaluate(() => [CUR_ZONE, CUR_SUB, $("#view-draw").hidden, $("#practiceNav").hidden, $("#tab-btn-practice").getAttribute("aria-selected"), $("#tab-btn-draw").getAttribute("aria-selected")]), ["school", "draw", false, false, "true", "true"]);
  assert.equal(await legacy.p.evaluate(() => JSON.parse(localStorage.getItem("kline:schoolTab"))), "draw");
  await legacy.ctx.close(); assert.deepEqual(legacy.errs, []);

  // 全套新舊路由直達測試
  const { ctx, p, errs } = await openSchool("index.html#school/learn", { width: 1280 });
  const routes = [
    ["school/lab", "lab", "#view-lab", true],
    ["lab", "lab", "#view-lab", true],
    ["school/shot", "shot", "#view-shot", true],
    ["shot", "shot", "#view-shot", true],
    ["school/practice", "challenge", "#view-challenge", false],
    ["practice", "challenge", "#view-challenge", false],
    ["school/practice/quiz", "quiz", "#view-quiz", false],
    ["school/quiz", "quiz", "#view-quiz", false],
    ["quiz", "quiz", "#view-quiz", false],
    ["school/practice/draw", "draw", "#view-draw", false],
    ["school/draw", "draw", "#view-draw", false],
    ["draw", "draw", "#view-draw", false],
    ["school/practice/challenge", "challenge", "#view-challenge", false],
    ["challenge", "challenge", "#view-challenge", false],
    ["learn", "learn", "#view-learn", true],
  ];
  for (const [r, wantSub, sel, pracHidden] of routes) {
    await p.evaluate(x => goTab(x), r);
    assert.deepEqual(await p.evaluate(([s]) => [CUR_ZONE, CUR_SUB, document.querySelector(s).hidden, $("#practiceNav").hidden], [sel]), ["school", wantSub, false, pracHidden], r);
  }
  await ctx.close(); assert.deepEqual(errs, []);

  // ?code=2330#shot 舊深連結完整相容並清楚呈現 AI 截圖診斷定位
  const qshot = await openSchool("index.html?code=2330#shot", { width: 1280 });
  await qshot.p.waitForFunction(() => CUR_ZONE === "school" && CUR_SUB === "shot" && $("#realCode").value === "2330", null, { timeout: 10000 });
  assert.equal(await qshot.p.evaluate(() => $("#practiceNav").hidden), true);
  assert.match(await qshot.p.textContent("#view-shot"), /AI 截圖診斷[\s\S]*看盤/);
  await qshot.ctx.close(); assert.deepEqual(qshot.errs, []);
});

test("6 斷點（375/390/430/768/834/1280）學堂全子頁無橫向溢出、觸控按鈕 >= 44px 與鍵盤方向鍵導覽", async () => {
  for (const [width, touch] of [[375, true], [390, true], [430, true], [768, true], [834, true], [1280, false]]) {
    const { ctx, p, errs } = await openSchool("index.html#school/learn", { width, touch });
    for (const sub of ["learn", "lab", "shot", "challenge", "quiz", "draw"]) {
      await p.evaluate(t => goTab(t), sub);
      await p.waitForSelector(`#view-${sub}:not([hidden])`, { timeout: 10000 });
      assert.ok(await noHOverflow(p), `${width}px ${sub} 不可橫向溢位`);
      if (touch) {
        const minSchoolH = await p.evaluate(() => Math.min(...[...document.querySelectorAll("#schoolNav [role=tab]")].map(b => b.getBoundingClientRect().height)));
        assert.ok(minSchoolH >= 43.5, `${width}px ${sub} #schoolNav 按鈕須 >= 44px（實測 ${minSchoolH}）`);
        if (["challenge", "quiz", "draw"].includes(sub)) {
          const minPracH = await p.evaluate(() => Math.min(...[...document.querySelectorAll("#practiceNav [role=tab]")].map(b => b.getBoundingClientRect().height)));
          assert.ok(minPracH >= 43.5, `${width}px ${sub} #practiceNav 按鈕須 >= 44px（實測 ${minPracH}）`);
        }
      }
    }
    await ctx.close(); assert.deepEqual(errs, []);
  }

  // 鍵盤方向鍵操作 #schoolNav 與 #practiceNav（ArrowRight／End／Enter）
  const { ctx, p, errs } = await openSchool("index.html#school/learn", { width: 1280 });
  await p.focus("#tab-btn-learn");
  await p.keyboard.press("End");
  assert.equal(await p.evaluate(() => document.activeElement?.id), "tab-btn-practice");
  await p.keyboard.press("Enter");
  assert.deepEqual(await p.evaluate(() => [CUR_SUB, $("#practiceNav").hidden]), ["challenge", false]);
  await p.focus("#tab-btn-challenge");
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.evaluate(() => document.activeElement?.id), "tab-btn-quiz");
  await p.keyboard.press("Enter");
  assert.equal(await p.evaluate(() => CUR_SUB), "quiz");
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.evaluate(() => document.activeElement?.id), "tab-btn-draw");
  await p.keyboard.press("Enter");
  assert.equal(await p.evaluate(() => CUR_SUB), "draw");
  await ctx.close(); assert.deepEqual(errs, []);
});
