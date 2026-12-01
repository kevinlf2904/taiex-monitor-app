// scripts/chipx.mjs main()：借券、當沖、Put/Call 都讀不到時，新的臺指選擇權未平倉仍要寫進檔案；全部都沒有新資料時保留舊檔（ChatGPT 審查 #372 P2）
// 固定假資料：外部連線一律失敗（不連網路），TXO 由注入的 txoFn 提供，寫到暫存檔
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../scripts/chipx.mjs";

const realFetch = globalThis.fetch, realLog = console.log;
const TXO = d => ({ date: d, exps: [{ exp: "202612W1", label: "12 月第 1 週", mp: 38700, cOI: 10, pOI: 5, pcr: 50, cMax: 39000, pMax: 38000, rows: [[38700, 10, 5]] }] });
const OLD = { updated: "2026-11-28T00:00:00.000Z", date: "2026-11-27", sets: [], notes: [], lend: { 2330: [1, 2] }, dt: { 2330: 12.3 }, pcr: [["2026-11-27", 90, 80]], txo: TXO("2026-11-27") };

async function run(old, txoFn) {
  const dir = await mkdtemp(join(tmpdir(), "chipx-")), out = join(dir, "chipx.json"), before = JSON.stringify(old);
  await writeFile(out, before);
  globalThis.fetch = async () => { throw new Error("offline"); }; console.log = () => {};
  try { await main({ out, txoFn }); } finally { globalThis.fetch = realFetch; console.log = realLog; }
  const after = await readFile(out, "utf8"); await rm(dir, { recursive: true, force: true });
  return { changed: after !== before, j: JSON.parse(after) };
}

test("其他來源都失敗、TXO 有新資料：寫入新的 txo，其餘沿用舊資料", async () => {
  const { changed, j } = await run(OLD, async () => TXO("2026-11-30"));
  assert.ok(changed, "要寫檔");
  assert.equal(j.txo.date, "2026-11-30");
  assert.deepEqual(j.lend, OLD.lend); assert.deepEqual(j.dt, OLD.dt); assert.deepEqual(j.pcr, OLD.pcr);
  assert.equal(j.date, OLD.date, "借券／當沖的資料日沿用舊的");
});

test("舊檔沒有 Put/Call、其他來源都失敗、TXO 有新資料：仍要寫入", async () => {
  const { changed, j } = await run({ ...OLD, pcr: [] }, async () => TXO("2026-11-30"));
  assert.ok(changed); assert.equal(j.txo.date, "2026-11-30");
});

test("TXO 和上次同一天、其他來源都失敗：保留舊檔不覆蓋", async () => {
  const { changed } = await run(OLD, async () => TXO("2026-11-27"));
  assert.equal(changed, false);
});

test("TXO 也抓不到、其他來源都失敗：保留舊檔不覆蓋", async () => {
  assert.equal((await run(OLD, async () => null)).changed, false);
  assert.equal((await run(OLD, async () => { throw new Error("HTTP 500"); })).changed, false);
});
