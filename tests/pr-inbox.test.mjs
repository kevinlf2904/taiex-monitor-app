// 審查收件匣（scripts/pr-inbox.mjs）：只列出需要我動手的事。全部用假資料，不連網路。
import test from "node:test";
import assert from "node:assert/strict";
import { pendingFor, formatInbox, inbox, isMe } from "../scripts/pr-inbox.mjs";

const HEAD = "aaaa1111bbbb2222cccc3333dddd4444eeee5555";
const OLD = "0000999988887777666655554444333322221111";
const prOf = (ref, sha = HEAD) => ({ number: 7, title: "t", head: { sha, ref } });
const c = (id, at, body, extra = {}) => ({ id, created_at: at, body, source: "comment", ...extra });
const ci = (conclusion, sha = HEAD, status = "completed") => ({ name: "test", head_sha: sha, status, conclusion, started_at: "2026-12-09T01:00:00Z", html_url: "https://ci" });

test("pr-inbox：工具名稱比對不分大小寫與空白", () => {
  assert.ok(isMe("Claude Code", "claude  code"));
  assert.ok(!isMe("Codex", "Claude Code"));
  assert.ok(!isMe(null, "Claude Code"));
});

test("pr-inbox：給我的請求沒回覆才列出；我回過任何協作留言就算處理", () => {
  const pr = prOf("codex/x");
  const req = c(1, "2026-12-09T01:00:00Z", `請求（Codex → Claude Code）：請重審 \`${HEAD.slice(0, 7)}\``);
  assert.deepEqual(pendingFor({ pr, comments: [req] }).map(i => i.type), ["request"]);
  const reply = c(2, "2026-12-09T02:00:00Z", `審查（Claude Code）：\`${HEAD.slice(0, 7)}\` 可以合併`);
  assert.deepEqual(pendingFor({ pr, comments: [req, reply] }), []);
  const earlierReply = c(3, "2026-12-09T00:30:00Z", "處置（Claude Code）：已修正");
  assert.equal(pendingFor({ pr, comments: [earlierReply, req] }).length, 1, "請求之前的回覆不算");
  assert.deepEqual(pendingFor({ pr, comments: [c(4, "2026-12-09T01:00:00Z", "請求（Claude Code → Codex）：請審查")] }), [], "我發給別人的請求不算");
  assert.deepEqual(pendingFor({ pr, comments: [c(5, "2026-12-09T01:00:00Z", "請求（ChatGPT → Codex）：請審查")] }), [], "別人之間的請求不算");
});

test("pr-inbox：pr-guard 看板與 Vercel 通知忽略；機器人帳號發的協作留言（自動審查）照算", () => {
  const pr = prOf("codex/x");
  const board = c(1, "2026-12-09T01:00:00Z", `檢查（pr-guard）：\`${HEAD}\`\n<!-- pr-guard -->`, { bot: true });
  const vercel = c(2, "2026-12-09T01:00:00Z", "[vc]: 部署預覽", { bot: true });
  assert.deepEqual(pendingFor({ pr, comments: [board, vercel], checkRuns: [ci("success")] }), []);
  const req = c(3, "2026-12-09T01:00:00Z", "請求（Codex → Claude Code）：請審查");
  const botReply = c(4, "2026-12-09T02:00:00Z", `審查（Claude Code）：\`${HEAD.slice(0, 7)}\` 可以合併`, { bot: true });
  assert.equal(pendingFor({ pr, comments: [req] }).length, 1);
  assert.deepEqual(pendingFor({ pr, comments: [req, botReply] }), [], "自動審查回覆後不再列，避免重複觸發");
  const old = c(5, "2026-12-09T00:00:00Z", `審查（Claude Code）：\`${OLD.slice(0, 7)}\` 修改後再合併`, { bot: true });
  assert.deepEqual(pendingFor({ pr, comments: [old], checkRuns: [ci("success")] }).map(i => i.type), ["rereview"]);
});

test("pr-inbox：我是實作者——最新 head 上別人的審查要處置；可以合併、舊 SHA、已處置都不列", () => {
  const pr = prOf("claude/x");
  const fix = c(1, "2026-12-09T01:00:00Z", `審查（Codex）：\`${HEAD.slice(0, 7)}\` 修改後再合併`);
  assert.deepEqual(pendingFor({ pr, comments: [fix] }).map(i => i.type), ["review"]);
  assert.deepEqual(pendingFor({ pr, comments: [c(2, "2026-12-09T01:00:00Z", `審查（Codex）：\`${HEAD.slice(0, 7)}\` 可以合併`)] }), []);
  assert.deepEqual(pendingFor({ pr, comments: [c(3, "2026-12-09T01:00:00Z", `審查（Codex）：\`${OLD.slice(0, 7)}\` 修改後再合併`)] }), [], "舊 SHA 的審查不算");
  const handled = c(4, "2026-12-09T02:00:00Z", `處置（Claude Code）：\`${HEAD.slice(0, 7)}\` 全部採納`);
  assert.deepEqual(pendingFor({ pr, comments: [fix, handled] }), []);
  const noVerdict = c(5, "2026-12-09T03:00:00Z", `審查（ChatGPT）：\`${HEAD.slice(0, 7)}\` 有幾點建議`);
  assert.deepEqual(pendingFor({ pr, comments: [fix, handled, noVerdict] }).map(i => i.id), [5], "處置之後的新審查要再列");
  const review = { id: 6, created_at: "2026-12-09T01:00:00Z", body: "審查（Codex）：修改後再合併", source: "review", commit_id: HEAD };
  assert.equal(pendingFor({ pr, comments: [review] }).length, 1, "review 沒寫 SHA 時用 commit_id 判斷");
});

test("pr-inbox：我是實作者——CI 跑完且失敗才列；進行中、舊 SHA、通過都不列", () => {
  const pr = prOf("claude/x");
  assert.deepEqual(pendingFor({ pr, checkRuns: [ci("failure")] }).map(i => i.type), ["ci"]);
  assert.deepEqual(pendingFor({ pr, checkRuns: [ci(null, HEAD, "in_progress")] }), []);
  assert.deepEqual(pendingFor({ pr, checkRuns: [ci("failure", OLD)] }), []);
  assert.deepEqual(pendingFor({ pr, checkRuns: [ci("success")] }), []);
  assert.deepEqual(pendingFor({ pr: prOf("codex/x"), checkRuns: [ci("failure")] }), [], "別人的 PR CI 失敗不是我的事");
});

test("pr-inbox：我是審查者——新 head CI 通過、我只審過舊 SHA 才列重審", () => {
  const pr = prOf("gemini/x");
  const old = c(1, "2026-12-09T01:00:00Z", `審查（Claude Code）：\`${OLD.slice(0, 7)}\` 修改後再合併`);
  assert.deepEqual(pendingFor({ pr, comments: [old], checkRuns: [ci("success")] }).map(i => i.type), ["rereview"]);
  assert.deepEqual(pendingFor({ pr, comments: [old], checkRuns: [ci(null, HEAD, "in_progress")] }), [], "CI 還沒過先不重審");
  const now = c(2, "2026-12-09T02:00:00Z", `審查（Claude Code）：\`${HEAD.slice(0, 7)}\` 可以合併`);
  assert.deepEqual(pendingFor({ pr, comments: [old, now], checkRuns: [ci("success")] }), []);
  assert.deepEqual(pendingFor({ pr, checkRuns: [ci("success")] }), [], "沒審過的 PR 不主動列");
});

test("pr-inbox：--me 換成其他工具時，判斷跟著換", () => {
  const pr = prOf("codex/x");
  const fix = c(1, "2026-12-09T01:00:00Z", `審查（Claude Code）：\`${HEAD.slice(0, 7)}\` 修改後再合併`);
  assert.deepEqual(pendingFor({ pr, comments: [fix] }, "Codex").map(i => i.type), ["review"]);
  assert.deepEqual(pendingFor({ pr, comments: [fix] }, "Claude Code"), []);
});

test("pr-inbox：inbox 只讀指定 PR；單一 PR 讀取失敗不影響其他 PR", () => {
  const calls = [];
  const open = [{ number: 1, title: "a", head: { sha: HEAD, ref: "claude/a" } }, { number: 2, title: "b", head: { sha: HEAD, ref: "claude/b" } }, { number: 3, title: "c", head: { sha: HEAD, ref: "claude/c" } }];
  const get = path => {
    calls.push(path);
    if (path.startsWith("repos/r/pulls?")) return open;
    if (path.includes("/2/")) throw Object.assign(new Error("boom"), { stderr: "gh: Not Found (HTTP 404)" });
    if (path.includes("check-runs")) return { check_runs: [ci("failure")] };
    return [];
  };
  const res = inbox({ numbers: [1, 2], get, repo: "r" });
  assert.deepEqual(res.map(r => r.number), [1, 2]);
  assert.deepEqual(res[0].items.map(i => i.type), ["ci"]);
  assert.match(res[1].error, /HTTP 404/);
  assert.ok(!calls.some(p => p.includes("/3/")), "沒指定的 PR 不讀");
  assert.ok(calls.every(p => !/-X|POST|PATCH|DELETE/.test(p)), "只讀");
  const text = formatInbox(res);
  assert.match(text, /#1 a/);
  assert.match(text, /CI 失敗/);
  assert.match(text, /#2 b[\s\S]*讀取失敗/);
});

test("pr-inbox：沒有開著的 PR 或都沒事時印「無待處理」", () => {
  assert.match(formatInbox([]), /無待處理（掃了 0 個/);
  assert.match(formatInbox([{ number: 1, title: "a", head: HEAD, items: [] }]), /無待處理（掃了 1 個/);
  assert.deepEqual(inbox({ get: () => [], repo: "r" }), []);
});
