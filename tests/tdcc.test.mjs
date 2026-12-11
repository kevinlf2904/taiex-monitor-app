// 集保開放資料讀不到（5xx、逾時、空檔）時，排程沿用既有分片、不失敗；開放資料恢復後清掉失敗紀錄
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../scripts/tdcc.mjs";

const DAY = 86400e3, NOW = Date.parse("2026-12-12T02:30:00Z");
// 2330 已有上週一列；本週開放資料千張大戶 60%（上週 58.5%）
const SHARD = { "2330": [["2026-12-04", 58.5, 66, 21, 8900, 98]] };
const META = { updated: "2026-12-05T10:46:57.838Z", date: "2026-12-04", count: 3358, first: "2026-12-04", source: "集保" };
function csvOf(d = "20261211") {
  let s = "資料日期,證券代號,持股分級,人數,股數,占集保庫存數比例%\n";
  for (let L = 1; L <= 17; L++) s += `${d},2330,${L},${L === 17 ? 9000 : 10},1,${L === 17 ? 100 : L === 16 ? 0 : L === 15 ? 60 : 2.5}\n`;
  return s;
}
const ok = body => async () => new Response(body, { status: 200 });
const fail = (status = 503) => async () => new Response("Service Unavailable", { status });
async function setup(meta = META) {
  const dir = await mkdtemp(join(tmpdir(), "tdcc-")) + "/";
  await writeFile(dir + "23.json", JSON.stringify(SHARD));
  await writeFile(dir + "meta.json", JSON.stringify(meta));
  return dir;
}
const read = async (dir, f) => JSON.parse(await readFile(dir + f, "utf8"));

test("開放資料正常：加入本週、算出本週排行、meta 沒有失敗紀錄", async () => {
  const dir = await setup();
  try {
    await run({ dir, now: NOW, fetchFn: ok(csvOf()), bf: 0 });
    const sh = await read(dir, "23.json"), rank = await read(dir, "rank.json"), meta = await read(dir, "meta.json");
    assert.deepEqual(sh["2330"].map(r => r[0]), ["2026-12-04", "2026-12-11"]);
    assert.equal(rank.date, "2026-12-11");
    assert.deepEqual(rank.per[1].up[0].slice(0, 3), ["2330", 1.5, 60]);
    assert.deepEqual(rank.shards, ["23"]);
    assert.equal(meta.date, "2026-12-11");
    assert.equal(meta.count, 1);
    assert.equal(meta.openFail, undefined);
  } finally { await rm(dir, { recursive: true }); }
});

test("開放資料 503：保留既有分片、記下失敗起始時間，不丟錯", async () => {
  const dir = await setup();
  try {
    await run({ dir, now: NOW, fetchFn: fail(), bf: 0 });
    const sh = await read(dir, "23.json"), meta = await read(dir, "meta.json");
    assert.deepEqual(sh, SHARD);
    assert.equal(meta.openFail, new Date(NOW).toISOString());
    assert.equal(meta.count, 3358);
  } finally { await rm(dir, { recursive: true }); }
});

test("開放資料回空檔：當成讀取失敗，不丟錯", async () => {
  const dir = await setup();
  try {
    await run({ dir, now: NOW, fetchFn: ok("資料日期,證券代號,持股分級,人數,股數,占集保庫存數比例%\n"), bf: 0 });
    assert.equal((await read(dir, "meta.json")).openFail, new Date(NOW).toISOString());
  } finally { await rm(dir, { recursive: true }); }
});

test("連續失敗未超過 14 天：沿用最早的失敗時間，不丟錯", async () => {
  const since = new Date(NOW - 3 * DAY).toISOString(), dir = await setup({ ...META, openFail: since });
  try {
    await run({ dir, now: NOW, fetchFn: fail(500), bf: 0 });
    assert.equal((await read(dir, "meta.json")).openFail, since);
  } finally { await rm(dir, { recursive: true }); }
});

test("舊的失敗時間不是合法時間：從這次重新起算", async () => {
  const dir = await setup({ ...META, openFail: "壞掉的值" });
  try {
    await run({ dir, now: NOW, fetchFn: fail(), bf: 0 });
    assert.equal((await read(dir, "meta.json")).openFail, new Date(NOW).toISOString());
  } finally { await rm(dir, { recursive: true }); }
});

test("開放資料恢復：清掉失敗紀錄", async () => {
  const dir = await setup({ ...META, openFail: new Date(NOW - 5 * DAY).toISOString() });
  try {
    await run({ dir, now: NOW, fetchFn: ok(csvOf()), bf: 0 });
    assert.equal((await read(dir, "meta.json")).openFail, undefined);
  } finally { await rm(dir, { recursive: true }); }
});
