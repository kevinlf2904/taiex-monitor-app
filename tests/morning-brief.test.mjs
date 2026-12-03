// 早報排程（scripts/morning-brief.mjs）的成功／失敗語意：
// 整支程式中途出錯 → 印 ::error:: 並讓排程失敗（sched-alert 才看得到）；單一使用者送失敗只印 warning、不影響其他人；沒設定 KV／Telegram 照舊略過。
// 全部用注入的假 KV／Telegram／行情，不連外。
import test from "node:test";
import assert from "node:assert/strict";
import { main, cli } from "../scripts/morning-brief.mjs";

// 收集 console.log，並在結束時還原 exitCode
async function capture(fn) {
  const logs = [], log = console.log, code = process.exitCode;
  console.log = (...a) => logs.push(a.join(" "));
  try { await fn(); return { logs, exitCode: process.exitCode }; } finally { console.log = log; process.exitCode = code; }
}
function withEnv(env, fn) {
  const old = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  return fn().finally(() => { for (const [k, v] of Object.entries(old)) v === undefined ? delete process.env[k] : (process.env[k] = v); });
}
const ENV = { KV_REST_API_URL: "https://kv.test.invalid", KV_REST_API_TOKEN: "dummy", TELEGRAM_BOT_TOKEN: "dummy" };
// 有台指期報價就一定有內容可送；美股、行事曆都空
const G = { us: { ok: false }, fut: { ok: true, quote: { price: 23000, chg: 50, chgPct: 0.22, session: "day" } }, cal: { hol: [], rows: [], conf: [] } };
const user = chat => JSON.stringify({ chat, ev: { on: ["brief"], codes: ["2330"] }, names: { 2330: "台積電" } });
function fakeKv(store, { failList = false } = {}) {
  return async (cmd, key) => {
    if (cmd === "SMEMBERS") { if (failList) throw new Error("KV HTTP 500"); return ["a", "b"]; }
    if (cmd === "GET") return store[key] ?? null;
    if (cmd === "SET") return "OK";
    throw new Error("沒預期的 KV 指令 " + cmd);
  };
}
const base = { globalPart: async () => G, news: async () => ({ items: [] }), today: "2026-12-03" };

test("cli：主流程成功 → 不改 exitCode；主流程出錯 → 印 ::error:: 並以 1 結束", async () => {
  const ok = await capture(() => cli(async () => {}));
  assert.notEqual(ok.exitCode, 1);
  assert.ok(!ok.logs.some(l => l.includes("::error::")));
  const bad = await capture(() => cli(async () => { throw new Error("模擬中途出錯"); }));
  assert.equal(bad.exitCode, 1);
  assert.ok(bad.logs.some(l => l.startsWith("::error::") && l.includes("模擬中途出錯")));
  // 丟出的不是 Error（字串）也要印出原因，不是 undefined
  const str = await capture(() => cli(async () => { throw "字串錯誤"; }));
  assert.equal(str.exitCode, 1);
  assert.ok(str.logs.some(l => l.startsWith("::error::") && l.includes("字串錯誤") && !l.includes("undefined")));
});

test("沒設定 KV／Telegram：印 warning 略過，不算失敗", async () => {
  const r = await withEnv({ KV_REST_API_URL: "", UPSTASH_REDIS_REST_URL: "", TELEGRAM_BOT_TOKEN: "" }, () => capture(() => cli(() => main(base))));
  assert.notEqual(r.exitCode, 1);
  assert.ok(r.logs.some(l => l.startsWith("::warning::") && l.includes("略過早報")));
});

test("單一使用者 Telegram 送失敗：只印 warning，其他人照送，排程不算失敗", async () => {
  const store = { "alert:a": user(1), "alert:b": user(2) }, sent = [];
  const tg = async (m, body) => { if (body.chat_id === 1) throw new Error("Telegram 403"); sent.push(body.chat_id); assert.match(body.text, /台指期/); };
  const r = await withEnv(ENV, () => capture(() => cli(() => main({ ...base, kv: fakeKv(store), tg }))));
  assert.notEqual(r.exitCode, 1);
  assert.deepEqual(sent, [2]);
  assert.ok(r.logs.some(l => l.startsWith("::warning::Telegram 送出失敗")));
  assert.ok(r.logs.some(l => l.includes("送出早報 1 則")));
  assert.ok(!r.logs.some(l => l.includes("::error::")));
});

test("讀不到要送的名單（KV 壞掉）：整支失敗，排程以 1 結束", async () => {
  const r = await withEnv(ENV, () => capture(() => cli(() => main({ ...base, kv: fakeKv({}, { failList: true }), tg: async () => assert.fail("不該送出") }))));
  assert.equal(r.exitCode, 1);
  assert.ok(r.logs.some(l => l.startsWith("::error::") && l.includes("KV HTTP 500")));
});
