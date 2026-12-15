// 預測市場 P1b：台股關聯（IMPACT 對照表、impactOf 各分類／方向／無命中、normEvent 帶 impact 且舊欄位不變）
import test from "node:test";
import assert from "node:assert/strict";
import { IMPACT, impactOf, normEvent } from "../api/_lib/poly.js";

test("IMPACT 涵蓋 7 個分類", () => {
  assert.deepEqual(Object.keys(IMPACT), [
    "聯準會與利率",
    "經濟數據與衰退",
    "關稅與貿易",
    "台海與地緣政治",
    "美股與企業",
    "美國政治與財政",
    "原物料與加密貨幣",
  ]);
});

test("impactOf：聯準會與利率（降息正面、升息負面、方向不明／同時出現為不明確）", () => {
  const cut = impactOf("Will the Fed cut rates by 25 bps in June?", "聯準會與利率");
  assert.equal(cut.dir, "正面");
  assert.equal(cut.level, "高");
  assert.ok(cut.channel.includes("美元") && cut.channel.includes("降息"));
  assert.deepEqual(cut.sectors, [
    { name: "半導體", dir: "受惠" },
    { name: "AI", dir: "受惠" },
    { name: "金融", dir: "承壓" },
  ]);
  assert.deepEqual(cut.stocks.map(s => s.code), ["2330", "2454", "2317", "2382", "3231", "2881", "2882"]);

  const hike = impactOf("Will the Fed hike interest rates in September?", "聯準會與利率");
  assert.equal(hike.dir, "負面");
  assert.equal(hike.level, "高");
  assert.deepEqual(hike.sectors, [
    { name: "半導體", dir: "承壓" },
    { name: "AI", dir: "承壓" },
    { name: "金融", dir: "受惠" },
  ]);
  assert.deepEqual(hike.stocks.map(s => s.code), ["2330", "2454", "2317", "2382", "3231", "2881", "2882"]);

  const neu = impactOf("Fed decision in January?", "聯準會與利率");
  assert.equal(neu.dir, "不明確");
  assert.equal(neu.level, "高");
  assert.deepEqual(neu.sectors, []);
  assert.deepEqual(neu.stocks, []);

  const both = impactOf("Will the Fed cut or hike rates in Q3?", "聯準會與利率");
  assert.equal(both.dir, "不明確");
  assert.equal(both.level, "高");
});

test("impactOf：經濟數據與衰退（衰退負面、通膨降溫正面、無命中 null）", () => {
  const rec = impactOf("US recession in 2026?", "經濟數據與衰退");
  assert.equal(rec.dir, "負面");
  assert.equal(rec.level, "中");
  assert.deepEqual(rec.sectors, [
    { name: "半導體", dir: "承壓" },
    { name: "航運", dir: "承壓" },
  ]);
  assert.deepEqual(rec.stocks.map(s => s.code), ["2330", "2454", "2603", "2609"]);

  const cool = impactOf("US inflation falls below 2% in Q4?", "經濟數據與衰退");
  assert.equal(cool.dir, "正面");
  assert.equal(cool.level, "中");
  assert.deepEqual(cool.sectors, [
    { name: "半導體", dir: "受惠" },
    { name: "AI", dir: "受惠" },
  ]);
  assert.deepEqual(cool.stocks.map(s => s.code), ["2330", "2454", "2317", "2382", "3231"]);

  assert.equal(impactOf("US GDP report release date?", "經濟數據與衰退"), null);
});

test("impactOf：關稅與貿易（加徵負面、貿易協議正面、支援 tags 命中）", () => {
  const neg = impactOf("US imposes new tariffs on semiconductors?", "關稅與貿易");
  assert.equal(neg.dir, "負面");
  assert.equal(neg.level, "高");
  assert.deepEqual(neg.sectors, [
    { name: "半導體", dir: "承壓" },
    { name: "電子代工", dir: "承壓" },
  ]);
  assert.deepEqual(neg.stocks.map(s => s.code), ["2330", "2454", "2317", "2382", "3231"]);

  const pos = impactOf("US-China trade deal signed in 2026?", "關稅與貿易");
  assert.equal(pos.dir, "正面");
  assert.equal(pos.level, "高");
  assert.deepEqual(pos.sectors, [
    { name: "半導體", dir: "受惠" },
    { name: "電子代工", dir: "受惠" },
  ]);

  const byTagStr = impactOf("Who will win?", "關稅與貿易", ["Tariffs"]);
  assert.equal(byTagStr.dir, "負面");
  const byTagObj = impactOf("Who will win?", "關稅與貿易", [{ label: "Tariffs" }]);
  assert.equal(byTagObj.dir, "負面");
});

test("impactOf：台海與地緣政治（台海關聯高、其他關聯中；衝突負面軍工受惠、緩和正面）", () => {
  const twWar = impactOf("China invades Taiwan in 2026?", "台海與地緣政治");
  assert.equal(twWar.dir, "負面");
  assert.equal(twWar.level, "高");
  assert.deepEqual(twWar.sectors, [
    { name: "全市場", dir: "承壓" },
    { name: "軍工", dir: "受惠" },
  ]);
  assert.deepEqual(twWar.stocks, [
    { code: "2634", name: "漢翔" },
    { code: "8033", name: "雷虎" },
  ]);

  const otherWar = impactOf("Will Russia escalate conflict in Ukraine?", "台海與地緣政治");
  assert.equal(otherWar.dir, "負面");
  assert.equal(otherWar.level, "中");
  assert.deepEqual(otherWar.stocks.map(s => s.code), ["2634", "8033"]);

  const twPeace = impactOf("Cross-strait peace talks resume in 2026?", "台海與地緣政治");
  assert.equal(twPeace.dir, "正面");
  assert.equal(twPeace.level, "高");
  assert.deepEqual(twPeace.stocks, []);

  const otherPeace = impactOf("Ukraine ceasefire before July?", "台海與地緣政治");
  assert.equal(otherPeace.dir, "正面");
  assert.equal(otherPeace.level, "中");

  assert.equal(impactOf("Xi Jinping visits Europe?", "台海與地緣政治"), null);
});

test("impactOf：美股與企業（NVDA/TSMC/AI 依方向、一般美股不明確）", () => {
  const aiPos = impactOf("Will NVDA reach $200 before July?", "美股與企業");
  assert.equal(aiPos.dir, "正面");
  assert.equal(aiPos.level, "中");
  assert.deepEqual(aiPos.sectors, [
    { name: "半導體", dir: "受惠" },
    { name: "AI 伺服器", dir: "受惠" },
  ]);
  assert.deepEqual(aiPos.stocks.map(s => s.code), ["2330", "2454", "2317", "2382", "3231"]);

  const aiNeg = impactOf("Will TSMC stock drop below $150?", "美股與企業");
  assert.equal(aiNeg.dir, "負面");
  assert.equal(aiNeg.level, "中");
  assert.deepEqual(aiNeg.sectors, [
    { name: "半導體", dir: "承壓" },
    { name: "AI 伺服器", dir: "承壓" },
  ]);

  const aiBoth = impactOf("Will Nvidia stock finish above $180 or below $120?", "美股與企業");
  assert.equal(aiBoth.dir, "不明確");
  assert.deepEqual(aiBoth.stocks, []);

  const gen = impactOf("S&P 500 closing price on Friday?", "美股與企業");
  assert.equal(gen.dir, "不明確");
  assert.equal(gen.level, "中");
  assert.deepEqual(gen.sectors, []);
  assert.deepEqual(gen.stocks, []);
});

test("impactOf：美國政治與財政（關門／債務上限負面、選舉不明確）", () => {
  const shut = impactOf("US government shutdown in October?", "美國政治與財政");
  assert.equal(shut.dir, "負面");
  assert.equal(shut.level, "中");
  assert.deepEqual(shut.sectors, [{ name: "全市場", dir: "承壓" }]);
  assert.deepEqual(shut.stocks, []);

  const elec = impactOf("Who will win the US presidential election?", "美國政治與財政");
  assert.equal(elec.dir, "不明確");
  assert.equal(elec.level, "中");
  assert.deepEqual(elec.stocks, []);
});

test("impactOf：原物料與加密貨幣（油價漲、黃金漲、比特幣、無命中）", () => {
  const oil = impactOf("Crude oil above $100 in 2026?", "原物料與加密貨幣");
  assert.equal(oil.dir, "負面");
  assert.equal(oil.level, "低");
  assert.deepEqual(oil.sectors, [
    { name: "能源", dir: "受惠" },
    { name: "航運", dir: "承壓" },
    { name: "塑化", dir: "承壓" },
  ]);
  assert.deepEqual(oil.stocks, [
    { code: "2603", name: "長榮" },
    { code: "2609", name: "陽明" },
    { code: "1301", name: "台塑" },
  ]);

  const gold = impactOf("Gold hits record high above $3500?", "原物料與加密貨幣");
  assert.equal(gold.dir, "負面");
  assert.equal(gold.level, "低");
  assert.ok(gold.channel.includes("避險"));
  assert.deepEqual(gold.stocks, []);

  const btc = impactOf("Bitcoin price on Dec 31?", "原物料與加密貨幣");
  assert.equal(btc.dir, "不明確");
  assert.equal(btc.level, "低");
  assert.deepEqual(btc.stocks, []);

  assert.equal(impactOf("Gold price on Dec 31?", "原物料與加密貨幣"), null);
});

test("impactOf：無命中分類或空標題回 null", () => {
  assert.equal(impactOf("Lakers vs Celtics", null), null);
  assert.equal(impactOf("Random title", "不存在的分類"), null);
  assert.equal(impactOf("", "聯準會與利率"), null);
});

test("impactOf：對抗性案例（泛用字不誤判、否定語境、正負交叉）", () => {
  // Fed 泛用字：cut/increase/hike 不在利率語境時不得判正面或負面
  for (const title of [
    "Will Fed cut government spending?",
    "Will Fed increase its balance sheet?",
    "Will Fed hike tariffs?",
    "Will the Fed hike or cut rates in Q3?",
    "Will the Fed not cut interest rates?",
    "Will the Fed won't raise interest rates?",
    "Fed isn't cutting interest rates",
    "Fed hasn't cut interest rates",
  ]) {
    const r = impactOf(title, "聯準會與利率");
    assert.equal(r?.dir, "不明確", `Fed 泛用／交叉標題不應誤判方向: ${title}`);
    assert.deepEqual(r?.sectors, []);
    assert.deepEqual(r?.stocks, []);
  }

  // Fed 明確利率語境仍正常判斷
  assert.equal(impactOf("Will the Fed lower interest rates in June?", "聯準會與利率").dir, "正面");
  assert.equal(impactOf("Will the Fed raise interest rates in June?", "聯準會與利率").dir, "負面");

  // 美股泛用字與否定語境：high/top/over、cut costs、avoid a ban、lift ban 不得誤判方向
  for (const title of [
    "Will Nvidia face high volatility?",
    "Will TSMC cut operating costs?",
    "Will Nvidia avoid a ban?",
    "Will US lift export ban on Nvidia?",
    "Will Nvidia be exempt from an export ban?",
    "Will Nvidia not face an export ban?",
    "Nvidia isn't facing an export ban",
    "Nvidia hasn't been exempted from an export ban",
    "Will Nvidia stay top of mind over conference?",
    "Will Nvidia beat earnings but face export ban?",
  ]) {
    const r = impactOf(title, "美股與企業");
    assert.equal(r?.dir, "不明確", `美股泛用／否定／交叉標題不應誤判方向: ${title}`);
    assert.deepEqual(r?.sectors, []);
    assert.deepEqual(r?.stocks, []);
  }

  // 美股明確負面上下文仍正常判斷
  assert.equal(impactOf("Will US impose an export ban on Nvidia?", "美股與企業").dir, "負面");
  assert.equal(impactOf("Will TSMC cut guidance for Q3?", "美股與企業").dir, "負面");
  assert.equal(impactOf("Will Nvidia delay Blackwell shipment?", "美股與企業").dir, "負面");
});

test("normEvent：附帶 impact 欄位且既有欄位不變", () => {
  const hit = normEvent({
    id: 101,
    title: "Will the Fed cut rates by 25 bps?",
    slug: "fed-cut-25",
    volume: 4e7,
    volume24hr: 2e6,
    endDate: "2026-12-18T00:00:00Z",
    tags: [{ label: "Fed Rates" }, { label: "Economy" }],
    markets: [{ question: "25 bps cut?", groupItemTitle: "25 bps cut", outcomes: '["Yes","No"]', outcomePrices: '["0.75","0.25"]', oneDayPriceChange: 0.04, volumeNum: 5e6 }],
  });
  assert.equal(hit.id, "101");
  assert.equal(hit.title, "Will the Fed cut rates by 25 bps?");
  assert.equal(hit.url, "https://polymarket.com/event/fed-cut-25");
  assert.equal(hit.cat, "聯準會與利率");
  assert.deepEqual(hit.by, { src: "title", kw: "Fed" });
  assert.deepEqual(hit.tags, ["Fed Rates", "Economy"]);
  assert.equal(hit.vol, 4e7);
  assert.equal(hit.vol24, 2e6);
  assert.equal(hit.low, false);
  assert.equal(hit.end, "2026-12-18");
  assert.equal(hit.markets.length, 1);
  assert.equal(hit.impact.dir, "正面");
  assert.equal(hit.impact.level, "高");
  assert.ok(hit.impact.stocks.some(s => s.code === "2330"));

  const miss = normEvent({
    id: 102,
    title: "Gold price on Dec 31?",
    slug: "gold-dec",
    volume: 1e6,
    volume24hr: 5e4,
    markets: [{ question: "Gold?", outcomes: '["Yes","No"]', outcomePrices: '["0.5","0.5"]' }],
  });
  assert.equal(miss.cat, "原物料與加密貨幣");
  assert.equal(miss.impact, null);
});
