// #393 SEC-02：全站安全標頭（vercel.json headers）。只放不影響功能的標頭：
// 防點擊劫持（只允許同源嵌入，站內 iframe 照常）、禁止 MIME 嗅探、跨站只送來源網域。
// 限制 script 的完整 CSP 先用 report-only 觀察（不擋任何東西），確認要放行的來源後才改成正式 CSP。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const V = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));

test("vercel.json：全站套用安全標頭", () => {
  const all = (V.headers || []).find(h => h.source === "/(.*)");
  assert.ok(all, "要有套用到全站的 headers");
  const H = Object.fromEntries(all.headers.map(h => [h.key.toLowerCase(), h.value]));
  assert.equal(H["x-content-type-options"], "nosniff");
  assert.equal(H["x-frame-options"], "SAMEORIGIN");
  assert.equal(H["content-security-policy"], "frame-ancestors 'self'", "CSP 只限制誰能嵌入，不限制 script／style（避免擋掉 inline script）");
  assert.equal(H["referrer-policy"], "strict-origin-when-cross-origin");
});

// #429 SEC-02 完整 CSP 第一步：report-only 只在瀏覽器 console 回報違規、不擋任何東西，先在 Preview 觀察要放行哪些來源
test("vercel.json：CSP report-only 只觀察，不加回報網址、不取代正式 CSP", () => {
  const all = (V.headers || []).find(h => h.source === "/(.*)");
  const H = Object.fromEntries(all.headers.map(h => [h.key.toLowerCase(), h.value]));
  const ro = H["content-security-policy-report-only"];
  assert.ok(ro, "要有 Content-Security-Policy-Report-Only");
  const D = Object.fromEntries(ro.split(";").map(x => x.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(D["default-src"], ["'self'"]);
  assert.deepEqual(D["object-src"], ["'none'"]);
  assert.ok(D["script-src"].includes("'self'"));
  assert.ok(D["connect-src"].includes("https://raw.githubusercontent.com"), "learner/datasrc.js 從 raw.githubusercontent.com 讀資料");
  assert.ok(D["style-src"].includes("https://fonts.googleapis.com") && D["font-src"].includes("https://fonts.gstatic.com"), "Google Fonts");
  assert.deepEqual(D["frame-src"], ["'self'"], "站內 iframe（看盤、存股）");
  assert.deepEqual(D["worker-src"], ["'self'"], "learner/sw.js");
  assert.deepEqual(D["manifest-src"], ["'self'"], "app.webmanifest／watch.webmanifest");
  for (const s of ["'self'", "data:", "blob:", "https:"]) assert.ok(D["img-src"].includes(s), `img-src 要有 ${s}`);
  assert.ok(!("report-uri" in D) && !("report-to" in D), "不把違規回報送到任何網址（不收集使用者資料）");
  assert.ok(!("report-to" in H) && !("reporting-endpoints" in H), "也不設 Report-To／Reporting-Endpoints 標頭");
  assert.equal(H["content-security-policy"], "frame-ancestors 'self'", "正式 CSP 維持原樣");
});

test("vercel.json：原本的設定不變", () => {
  assert.deepEqual(V.regions, ["hnd1"]);
  assert.equal(V.ignoreCommand, "node scripts/vercel-ignore.mjs");
  assert.deepEqual(V.redirects.map(r => r.source), ["/", "/watch", "/pro"]);
});

// 只讓 main 觸發 Vercel 部署，其他分支（claude/…、dependabot/…、gemini/… 等）與 PR 都不建預覽，省部署額度。
// Vercel 用 minimatch 比對分支名稱：「*」不跨「/」，對不到 claude/xxx 這類分支，所以要用「**」。
// 同一分支對到多條規則時只要有一條是 true 就會部署（Vercel 文件），main 同時對到 main:true 與 **:false，照常部署。
test("vercel.json：只有 main 觸發部署，其他分支一律不部署", () => {
  assert.deepEqual(V.git?.deploymentEnabled, { main: true, "**": false });
});

// #393 SEC-02 第二步：站內 iframe 之間的 postMessage 只送同源、只收同源（外層與 iframe 都比對 e.origin）
const SRC = ["learner/index.html", "learner/watch.html", "learner/savings.html", "learner/core.js"].map(f => [f, readFileSync(new URL("../" + f, import.meta.url), "utf8")]);
test("postMessage：送出不用 \"*\"，一律指定同源", () => {
  for (const [f, s] of SRC) {
    const calls = s.match(/postMessage\([^;]*?\)\s*[;}]/g) || [];
    for (const c of calls) assert.doesNotMatch(c, /,\s*"\*"\s*\)/, `${f}：${c.slice(0, 80)}`);
  }
});
test("message 事件：每個接收端都比對 e.origin 與 e.source", () => {
  for (const [f, s] of SRC) {
    const ls = s.split("addEventListener(\"message\"").slice(1).map(x => x.slice(0, 400));
    for (const l of ls) { assert.match(l, /e\.origin\s*[!=]==\s*location\.origin/, `${f}：${l.slice(0, 80)}`); assert.match(l, /e\.source|kline-big/, `${f}：${l.slice(0, 80)}`); }
  }
});
