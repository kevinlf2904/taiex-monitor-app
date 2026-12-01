// 瀏覽器推播（api/_lib/webpush.js）：用接收端的私鑰把加密內容解回來（RFC 8291）、驗 VAPID JWT 簽章（RFC 8292）、訂閱網址白名單、deliver 的成功與失敗。不連網，fetch 用替身
import test from "node:test";
import assert from "node:assert/strict";
import { createECDH, createHmac, createDecipheriv, createPublicKey, verify } from "node:crypto";

const kp = () => { const E = createECDH("prime256v1"); E.generateKeys(); return E; };
const S = kp(); process.env.VAPID_PUBLIC_KEY = S.getPublicKey().toString("base64url"); process.env.VAPID_PRIVATE_KEY = Buffer.concat([Buffer.alloc(32 - S.getPrivateKey().length), S.getPrivateKey()]).toString("base64url"); process.env.VAPID_SUBJECT = "mailto:test@example.com";
const { encrypt, vapidAuth, cleanSub, sendPush, deliver, wpOn, wpPublicKey } = await import("../api/_lib/webpush.js");
const UA = kp(), AUTH = Buffer.alloc(16, 7), SUB = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: UA.getPublicKey().toString("base64url"), auth: AUTH.toString("base64url") } };
const hmac = (k, d) => createHmac("sha256", k).update(d).digest();
// 接收端（瀏覽器）的解密，照 RFC 8291 自己寫一次
function decrypt(body) {
  const salt = body.subarray(0, 16), rs = body.readUInt32BE(16), n = body[20], as = body.subarray(21, 21 + n), ct = body.subarray(21 + n), ua = UA.getPublicKey();
  const ikm = hmac(hmac(AUTH, UA.computeSecret(as)), Buffer.concat([Buffer.from("WebPush: info\0"), ua, as, Buffer.from([1])])), prk = hmac(salt, ikm);
  const d = createDecipheriv("aes-128-gcm", hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12));
  d.setAuthTag(ct.subarray(-16)); const pt = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
  return { rs, n, text: pt.subarray(0, -1).toString(), pad: pt.at(-1) };
}

test("內容加密：接收端解得回來；每次的 salt 與臨時金鑰不同", () => {
  const a = encrypt("中文通知 🚨", SUB), b = encrypt("中文通知 🚨", SUB);
  assert.deepEqual(decrypt(a), { rs: 4096, n: 65, text: "中文通知 🚨", pad: 2 }); assert.ok(!a.equals(b));
  const bad = Buffer.from(a); bad[bad.length - 1] ^= 1; assert.throws(() => decrypt(bad), "被改過就解不開");
});

test("VAPID：JWT 的 aud、exp、sub，ES256 簽章用公鑰驗得過；k 是公鑰", () => {
  const now = Date.parse("2026-11-25T00:00:00Z"), h = vapidAuth(SUB.endpoint, undefined, now), [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(h);
  const [hd, cl, sg] = t.split("."), C = JSON.parse(Buffer.from(cl, "base64url"));
  assert.deepEqual(JSON.parse(Buffer.from(hd, "base64url")), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(C, { aud: "https://fcm.googleapis.com", exp: now / 1000 + 43200, sub: "mailto:test@example.com" });
  assert.equal(k, process.env.VAPID_PUBLIC_KEY);
  const P = S.getPublicKey(), pub = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: P.subarray(1, 33).toString("base64url"), y: P.subarray(33).toString("base64url") } });
  assert.ok(verify("sha256", Buffer.from(`${hd}.${cl}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sg, "base64url")));
  assert.equal(wpOn(), true); assert.equal(wpPublicKey(), process.env.VAPID_PUBLIC_KEY);
});

test("訂閱網址白名單：只接受各家推播服務的 https 網址與正確長度的金鑰", () => {
  assert.deepEqual(cleanSub(SUB), SUB);
  for (const ep of ["https://web.push.apple.com/QA", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=1"]) assert.ok(cleanSub({ ...SUB, endpoint: ep }), ep);
  for (const ep of ["http://fcm.googleapis.com/x", "https://evil.example.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/x", "https://user:pw@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://169.254.169.254/x", "not a url"])
    assert.equal(cleanSub({ ...SUB, endpoint: ep }), null, ep);
  assert.equal(cleanSub({ ...SUB, keys: { ...SUB.keys, auth: "short" } }), null); assert.equal(cleanSub({ ...SUB, keys: { p256dh: "AAAA", auth: SUB.keys.auth } }), null);
});

test("sendPush：標頭、成功、訂閱失效（404／410）；deliver：Telegram 與推播至少一個成功就算成功、失效的訂閱刪掉", async () => {
  const calls = [], f = st => async (u, o) => { calls.push([u, o]); return { status: st }; };
  let r = await sendPush(SUB, { title: "標題", body: "內容" }, { fetchImpl: f(201) });
  assert.deepEqual(r, { ok: true, gone: false, status: 201 });
  const [u, o] = calls[0]; assert.equal(u, SUB.endpoint); assert.equal(o.headers["Content-Encoding"], "aes128gcm"); assert.equal(o.headers.TTL, "86400"); assert.match(o.headers.Authorization, /^vapid t=/);
  assert.deepEqual(JSON.parse(decrypt(o.body).text), { title: "標題", body: "內容", url: "./" });
  assert.equal(o.redirect, "manual", "推播服務回 30x 不跟著轉（Codex 審查 #374 P2）");
  assert.deepEqual(await sendPush(SUB, {}, { fetchImpl: f(302) }), { ok: false, gone: false, status: 302 }, "3xx 當成失敗，不是失效");
  assert.equal((await sendPush(SUB, {}, { fetchImpl: f(410) })).gone, true); assert.equal((await sendPush({ endpoint: "https://evil.example.com/" }, {}, { fetchImpl: f(201) })).gone, true, "不合格的訂閱不送");
  const store = { "wp:h1": JSON.stringify(SUB) }, kv = async (cmd, k, v) => (cmd === "GET" ? store[k] ?? null : cmd === "DEL" ? (delete store[k], 1) : cmd === "SET" ? ((store[k] = v), "OK") : cmd === "SREM" ? (store.alerts?.delete(v), 1) : null);
  const tgOk = async () => ({}), tgBad = async () => { throw new Error("tg down"); };
  assert.equal(await deliver({ h: "h1", chat: "1", text: "x", tg: tgOk, kv, push: async () => ({ ok: true }) }), 2);
  assert.equal(await deliver({ h: "h1", chat: "1", text: "x", tg: tgBad, kv, push: async () => ({ ok: true }) }), 1, "Telegram 壞了、推播成功也算成功");
  await assert.rejects(deliver({ h: "h1", chat: "1", text: "x", tg: tgBad, kv, push: async () => ({ ok: false, status: 500 }) }), /tg down/, "都失敗才丟錯");
  // 唯一的通道是失效的推播：丟出錯誤（不能回 0 被當成已送出），並刪掉訂閱與提醒索引（Codex 審查 #374 P2）
  store["alert:h1"] = JSON.stringify({ wp: true }); store.alerts = new Set(["h1"]);
  await assert.rejects(deliver({ h: "h1", chat: null, text: "x", tg: tgOk, kv, push: async () => ({ ok: false, gone: true }) }), /推播訂閱已失效/);
  assert.equal(store["wp:h1"], undefined, "失效的訂閱刪掉"); assert.equal(store["alert:h1"], undefined, "沒有 Telegram：提醒設定一起移除"); assert.equal(store.alerts.has("h1"), false, "移出 alerts 清單");
  // 還綁著 Telegram：Telegram 照送，提醒設定保留但 wp 改成 false
  store["wp:h3"] = JSON.stringify(SUB); store["alert:h3"] = JSON.stringify({ wp: true, chat: "1" }); store.alerts.add("h3");
  assert.equal(await deliver({ h: "h3", chat: "1", text: "x", tg: tgOk, kv, push: async () => ({ ok: false, gone: true }) }), 1);
  assert.equal(store["wp:h3"], undefined); assert.deepEqual(JSON.parse(store["alert:h3"]), { wp: false, chat: "1" }); assert.equal(store.alerts.has("h3"), true);
  // 沒有任何可用的通道（同一輪前一個事件剛清掉訂閱、或從來沒訂閱）：丟錯，不回 0 假裝送出（Codex 重審 #374 P2）
  await assert.rejects(deliver({ h: "h2", chat: null, text: "x", tg: tgOk, kv, push: async () => assert.fail("沒訂閱不送") }), /沒有可用的通知管道/);
  await assert.rejects(deliver({ h: "h1", chat: null, text: "x", tg: tgOk, kv, push: async () => assert.fail("訂閱已清掉，同一輪後面的事件不再送") }), /沒有可用的通知管道/, "同輪第二個事件");
  // 綁了 Telegram，但這次排程沒有 Telegram token、推播又失效：提醒設定保留（只把 wp 關掉），而且要丟錯（Codex 重審 #374 P2）
  store["wp:h4"] = JSON.stringify(SUB); store["alert:h4"] = JSON.stringify({ wp: true, chat: "9" }); store.alerts.add("h4");
  await assert.rejects(deliver({ h: "h4", chat: "9", text: "x", tg: null, kv, push: async () => ({ ok: false, gone: true }) }), /推播訂閱已失效/);
  assert.equal(store["wp:h4"], undefined); assert.deepEqual(JSON.parse(store["alert:h4"]), { wp: false, chat: "9" }, "有綁 Telegram 不刪提醒"); assert.equal(store.alerts.has("h4"), true);
  await assert.rejects(deliver({ h: "h4", chat: "9", text: "x", tg: null, kv, push: async () => assert.fail("沒訂閱") }), /沒有可用的通知管道/, "沒 token 又沒推播：丟錯");
});

test("sw.js：推播與通知的網址只開本站（解析後比對 origin），外站與省略協定的網址回首頁（Codex 審查 #374 P2）", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../learner/sw.js", import.meta.url), "utf8"), m = src.match(/const siteUrl = [^\n]+;/);
  assert.ok(m, "sw.js 要有 siteUrl");
  const self = { registration: { scope: "https://kline.example.test/learner/" }, location: { origin: "https://kline.example.test" } };
  const siteUrl = new Function("self", `${m[0]}; return siteUrl;`)(self);
  assert.equal(siteUrl("./watch.html#monitor"), "https://kline.example.test/learner/watch.html#monitor");
  assert.equal(siteUrl("/learner/watch.html"), "https://kline.example.test/learner/watch.html");
  for (const bad of ["//evil.example.com/x", "https://evil.example.com/", "javascript:alert(1)", "data:text/html,x", "http://kline.example.test/", "", null, 42]) assert.equal(siteUrl(bad), "./", String(bad));
  assert.match(src, /addEventListener\("push"[\s\S]*?siteUrl\(m\.url\)/, "push 事件用 siteUrl");
  assert.match(src, /addEventListener\("notificationclick"[\s\S]*?siteUrl\(raw\)/, "點通知時再驗一次");
});
