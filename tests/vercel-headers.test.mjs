// #393 SEC-02：全站安全標頭（vercel.json headers）。只放不影響功能的標頭：
// 防點擊劫持（只允許同源嵌入，站內 iframe 照常）、禁止 MIME 嗅探、跨站只送來源網域。
// 限制 script 的完整 CSP 需要先在 Preview 用 report-only 觀察，這裡刻意不加，避免擋掉頁面裡的 inline script。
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

test("vercel.json：原本的設定不變", () => {
  assert.deepEqual(V.regions, ["hnd1"]);
  assert.equal(V.ignoreCommand, "node scripts/vercel-ignore.mjs");
  assert.deepEqual(V.redirects.map(r => r.source), ["/", "/watch", "/pro"]);
});
