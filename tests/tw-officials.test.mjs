// 廉政專刊列表讀不到（403、逾時）時，排程沿用舊申報、照樣更新收盤價，不失敗；連續讀不到超過 14 天才失敗（#434）
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main, run, LIST_GRACE } from "../scripts/tw-officials.mjs";

const DAY = 86400e3, NOW = Date.parse("2026-12-09T08:45:00Z");
const OLD = { updated: "2026-12-01T00:00:00Z", pxDate: "2026-12-01", px: { "2330": 1000 }, issues: [{ no: 321, date: "2026-11-24", pdf: "https://example.invalid/a.pdf" }],
  decl: [{ pid: "甲", name: "甲", org: "某院", title: "委員", date: "2026-01-01", kind: "定期", issue: 321, stocks: [{ name: "台積電", code: "2330", owner: "本人", sh: 1000, cur: "" }] }] };

// 監察院網站回 403；證交所／櫃買行情回假資料（不連外）
function stub(listStatus = 403) {
  const real = globalThis.fetch;
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes("sunshine.cy.gov.tw")) return new Response("Forbidden", { status: listStatus });
    if (u.includes("STOCK_DAY_ALL")) return Response.json([{ Code: "2330", Name: "台積電", ClosingPrice: "1100.00", Date: "1151209" }]);
    if (u.includes("tpex")) return Response.json([]);
    throw new Error("unexpected fetch " + u);
  };
  return () => { globalThis.fetch = real; };
}
async function setup(docs) {
  const dir = await mkdtemp(join(tmpdir(), "twoff-")) + "/";
  await writeFile(dir + "tw-officials.json", JSON.stringify(OLD));
  await writeFile(dir + "tw-officials-docs.json", JSON.stringify(docs));
  return dir;
}
const read = async (dir, f) => JSON.parse(await readFile(dir + f, "utf8"));

test("main() 列表 403：不提前拋錯，委派 run() 保留舊申報並更新收盤價", async () => {
  const dir = await setup({ _v: 2, done: [321] }), undo = stub();
  try {
    await main({ dir, now: NOW });
    const out = await read(dir, "tw-officials.json"), docs = await read(dir, "tw-officials-docs.json");
    assert.deepEqual(out.decl, OLD.decl);
    assert.deepEqual(out.issues, OLD.issues);
    assert.equal(out.px["2330"], 1100);
    assert.equal(out.pxDate, "2026-12-09");
    assert.equal(docs.listFail, new Date(NOW).toISOString());
    assert.deepEqual(docs.done, [321]);
  } finally { undo(); await rm(dir, { recursive: true }); }
});

test("列表 403：保留舊申報、更新收盤價、記下失敗起始時間，不丟錯", async () => {
  const dir = await setup({ _v: 2, done: [321] }), undo = stub();
  try {
    await run({ dir, now: NOW });
    const out = await read(dir, "tw-officials.json"), docs = await read(dir, "tw-officials-docs.json");
    assert.deepEqual(out.decl, OLD.decl);
    assert.deepEqual(out.issues, OLD.issues);
    assert.equal(out.px["2330"], 1100);
    assert.equal(out.pxDate, "2026-12-09");
    assert.equal(docs.listFail, new Date(NOW).toISOString());
    assert.deepEqual(docs.done, [321]);
    assert.equal(docs._v, 2);
  } finally { undo(); await rm(dir, { recursive: true }); }
});

test("列表 403 但解析版本不同：不清掉已讀紀錄，等列表讀得到再重讀", async () => {
  const dir = await setup({ _v: 1, done: [321] }), undo = stub();
  try {
    await run({ dir, now: NOW });
    const docs = await read(dir, "tw-officials-docs.json");
    assert.equal(docs._v, 1);
    assert.deepEqual(docs.done, [321]);
  } finally { undo(); await rm(dir, { recursive: true }); }
});

test("連續失敗未超過 14 天：沿用最早的失敗時間，不丟錯", async () => {
  const since = new Date(NOW - 3 * DAY).toISOString(), dir = await setup({ _v: 2, done: [321], listFail: since }), undo = stub(500);
  try {
    await run({ dir, now: NOW });
    assert.equal((await read(dir, "tw-officials-docs.json")).listFail, since);
  } finally { undo(); await rm(dir, { recursive: true }); }
});

test("失敗起始時間不是合法時間：從這次重新起算，不丟錯", async () => {
  const dir = await setup({ _v: 2, done: [321], listFail: "壞掉的值" }), undo = stub(500);
  try {
    await run({ dir, now: NOW });
    assert.equal((await read(dir, "tw-officials-docs.json")).listFail, new Date(NOW).toISOString());
  } finally { undo(); await rm(dir, { recursive: true }); }
});

test("連續失敗超過 14 天：資料照樣寫回，再讓排程失敗", async () => {
  const since = new Date(NOW - LIST_GRACE - DAY).toISOString(), dir = await setup({ _v: 2, done: [321], listFail: since }), undo = stub();
  try {
    await assert.rejects(run({ dir, now: NOW }), /連續讀不到/);
    const out = await read(dir, "tw-officials.json");
    assert.deepEqual(out.decl, OLD.decl);
    assert.equal((await read(dir, "tw-officials-docs.json")).listFail, since);
  } finally { undo(); await rm(dir, { recursive: true }); }
});

test("列表讀得到（沒有新期別）：清掉失敗紀錄", async () => {
  const dir = await setup({ _v: 2, done: [321], listFail: new Date(NOW - 3 * DAY).toISOString() }), real = globalThis.fetch;
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes("sunshine.cy.gov.tw")) return new Response('<table><tr><td>廉政專刊第321期</td><td>115-11-24</td><td><a href="Download.ashx?u=x">PDF</a></td></tr></table>');
    return Response.json([]);
  };
  try {
    await run({ dir, now: NOW });
    const docs = await read(dir, "tw-officials-docs.json");
    assert.equal(docs.listFail, undefined);
    assert.deepEqual(docs.done, [321]);
  } finally { globalThis.fetch = real; await rm(dir, { recursive: true }); }
});
