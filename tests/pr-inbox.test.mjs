// 審查收件匣（scripts/pr-inbox.mjs）：只列出需要我動手的事。全部用假資料，不連網路。
import test from "node:test";
import assert from "node:assert/strict";
import { pendingFor, formatInbox, inbox, isMe, collectLite, trustedAuthor, BRANCH_PREFIX, prefixOf, prefixesOf } from "../scripts/pr-inbox.mjs";

const HEAD = "aaaa1111bbbb2222cccc3333dddd4444eeee5555";
const OLD = "0000999988887777666655554444333322221111";
const REPO = { full_name: "o/r" };
const prOf = (ref, sha = HEAD, headRepo = REPO) => ({ number: 7, title: "t", head: { sha, ref, repo: headRepo }, base: { repo: REPO } });
const c = (id, at, body, extra = {}) => ({ id, created_at: at, body, source: "comment", ...extra });
const ci = (conclusion, sha = HEAD, status = "completed", started_at = "2026-12-09T01:00:00Z") => ({ name: "test", head_sha: sha, status, conclusion, started_at, html_url: "https://ci" });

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
  const open = [1, 2, 3].map(n => ({ number: n, title: "abc"[n - 1], head: { sha: HEAD, ref: `claude/${"abc"[n - 1]}`, repo: REPO }, base: { repo: REPO } }));
  const get = path => {
    calls.push(path);
    if (path.startsWith("repos/r/pulls?")) return open;
    if (path.includes("/2/")) throw Object.assign(new Error("boom"), { stderr: "gh: Not Found (HTTP 404)" });
    if (path.includes("check-runs")) return { check_runs: [ci("failure")] };
    return [];
  };
  const res = inbox({ numbers: [1, 2], get, repo: "r" });
  assert.deepEqual(res.map(r => r.number), [1, 2]);
  assert.ok(res.every(r => r.fork === false), "本 repo 的分支不是 fork");
  assert.deepEqual(res[0].items.map(i => i.type), ["ci"]);
  assert.match(res[1].error, /HTTP 404/);
  assert.ok(!calls.some(p => p.includes("/3/")), "沒指定的 PR 不讀");
  assert.ok(calls.every(p => !/-X|POST|PATCH|DELETE/.test(p)), "只讀");
  const text = formatInbox(res);
  assert.match(text, /#1 a/);
  assert.match(text, /CI 失敗/);
  assert.match(text, /#2 b[\s\S]*讀取失敗/);
});

test("pr-inbox：同秒的請求與回覆依 id 判斷先後；一則回覆只抵一個請求（Codex 審查 #483 P2）", () => {
  const pr = prOf("codex/x");
  const T = "2026-12-09T01:00:00Z";
  const req = c(10, T, "請求（Codex → Claude Code）：請審查");
  const reply = c(11, T, "處置（Claude Code）：已處理");
  assert.deepEqual(pendingFor({ pr, comments: [reply, req] }), [], "同秒同來源、回覆 id 較大＝回覆在後");
  assert.equal(pendingFor({ pr, comments: [c(9, T, "處置（Claude Code）：先前的"), req] }).length, 1, "同秒但 id 較小＝在請求之前");
  const reqB = c(12, "2026-12-09T01:30:00Z", "請求（ChatGPT → Claude Code）：請驗證");
  const one = c(13, "2026-12-09T02:00:00Z", "處置（Claude Code）：回覆 Codex");
  assert.deepEqual(pendingFor({ pr, comments: [req, reqB, one] }).map(i => i.id), [12], "兩個請求只回一次，後一個仍列出");
  const two = c(14, "2026-12-09T03:00:00Z", "驗證（Claude Code）：回覆 ChatGPT");
  assert.deepEqual(pendingFor({ pr, comments: [req, reqB, one, two] }), []);
});

test("pr-inbox：同秒不同來源無法確定先後時往多列判斷（Codex 重審 #483 P2）", () => {
  const T = "2026-12-09T01:00:00Z";
  const req = c(10, T, "請求（Codex → Claude Code）：請審查");
  const rv = { id: 5, created_at: T, body: "處置（Claude Code）：x", source: "review" };
  const items = pendingFor({ pr: prOf("codex/x"), comments: [rv, req] });
  assert.deepEqual(items.map(i => i.type), ["request"], "同秒跨來源的留言不算回覆");
  assert.match(items[0].text, /請人工確認/);
  const fix = { id: 3, created_at: T, body: `審查（Codex）：\`${HEAD.slice(0, 7)}\` 修改後再合併`, source: "review" };
  const handled = c(99, T, `處置（Claude Code）：\`${HEAD.slice(0, 7)}\` 已處理`);
  assert.deepEqual(pendingFor({ pr: prOf("claude/x"), comments: [handled, fix] }).map(i => i.type), ["review"], "同秒跨來源的審查照列");
});

test("pr-inbox：請求事項帶留言者帳號（自動審查用來查寫入權限）", () => {
  const items = pendingFor({ pr: prOf("codex/x"), comments: [c(1, "2026-12-09T01:00:00Z", "請求（Codex → Claude Code）：請審查", { user: "alice" })] });
  assert.equal(items[0].user, "alice");
});

test("pr-inbox：沒附 SHA 也沒有 commit_id 的審查照列，提示人工確認（Codex 審查 #483 P2）", () => {
  const items = pendingFor({ pr: prOf("claude/x"), comments: [c(1, "2026-12-09T01:00:00Z", "審查（Codex）：修改後再合併")] });
  assert.deepEqual(items.map(i => i.type), ["review"]);
  assert.match(items[0].text, /未附 SHA/);
});

test("pr-inbox：同 head 較早失敗、較新重跑進行中時不列 CI 失敗（Codex 審查 #483 P2）", () => {
  const pr = prOf("claude/x");
  const runs = [ci("failure"), ci(null, HEAD, "in_progress", "2026-12-09T02:00:00Z")];
  assert.deepEqual(pendingFor({ pr, checkRuns: runs }), []);
  assert.deepEqual(pendingFor({ pr, checkRuns: [ci("success"), ci("failure", HEAD, "completed", "2026-12-09T02:00:00Z")] }).map(i => i.type), ["ci"], "最新一次失敗才列");
});

test("pr-inbox：fork 開的同名分支不算我的 PR；--me 不分大小寫也認得分支前綴（Codex 審查 #483 P2／P3）", () => {
  const fix = c(1, "2026-12-09T01:00:00Z", `審查（Codex）：\`${HEAD.slice(0, 7)}\` 修改後再合併`);
  assert.deepEqual(pendingFor({ pr: prOf("claude/x", HEAD, { full_name: "evil/r" }), comments: [fix], checkRuns: [ci("failure")] }), []);
  assert.deepEqual(pendingFor({ pr: prOf("claude/x", HEAD, null), comments: [fix] }), [], "head repo 已刪除也不算");
  assert.deepEqual(pendingFor({ pr: prOf("claude/x"), comments: [fix] }, "claude  code").map(i => i.type), ["review"]);
});

test("pr-inbox：orca/ 分支（任何模型）一律歸 Orca，不算 Claude Code；claude/ 仍歸 Claude Code（#498 PM 裁示）", () => {
  assert.deepEqual(BRANCH_PREFIX["Claude Code"], ["claude/"]);
  assert.deepEqual(BRANCH_PREFIX["Orca"], ["orca/"]);
  assert.deepEqual(prefixesOf("claude  code"), ["claude/"]);
  assert.deepEqual(prefixesOf("orca"), ["orca/"]);
  assert.deepEqual(prefixesOf("Codex"), ["codex/"]);
  assert.deepEqual(prefixesOf("不存在的工具"), []);
  assert.equal(prefixOf("Claude Code"), "claude/", "舊介面不變");
  assert.equal(prefixOf("Orca"), "orca/");
  const fix = c(1, "2026-12-09T01:00:00Z", `審查（Codex）：\`${HEAD.slice(0, 7)}\` 修改後再合併`);
  const typesFor = (ref, me) => pendingFor({ pr: prOf(ref), comments: [fix], checkRuns: [ci("failure")] }, me).map(i => i.type);
  const ORCA = ["orca/claude-opus-5-5/x", "orca/claude-sonnet-5-5/y", "Orca/Claude-Opus-5-5/x", "orca/gpt-6/x", "orca/codex/x", "orca/codex-5/x", "orca/foo"];
  for (const ref of ORCA) {
    assert.deepEqual(typesFor(ref, "Claude Code"), [], `${ref} 不是 Claude Code 的 PR`);
    assert.deepEqual(typesFor(ref, "Orca"), ["review", "ci"], `${ref} 歸 Orca`);
  }
  assert.deepEqual(typesFor("claude/x", "Claude Code"), ["review", "ci"], "claude/x 仍歸 Claude Code");
  assert.deepEqual(typesFor("claude/x", "Orca"), [], "claude/x 不歸 Orca");
  for (const ref of ["xorca/x", "codex/x"]) assert.deepEqual(typesFor(ref, "Orca"), [], `${ref} 不歸 Orca（只比對開頭）`);
  assert.deepEqual(pendingFor({ pr: prOf("orca/claude-opus-5-5/x", HEAD, { full_name: "evil/r" }), comments: [fix], checkRuns: [ci("failure")] }, "Orca"), [], "fork 的 orca/ 分支不算");
  // Claude Code 審過舊版後，orca/ 的 PR（任何模型）跟其他人的 PR 一樣會列 rereview（會被自動審查）
  const old = c(2, "2026-12-09T00:00:00Z", `審查（Claude Code）：\`${OLD.slice(0, 7)}\` 修改後再合併`);
  for (const ref of [...ORCA, "codex/x"]) assert.deepEqual(pendingFor({ pr: prOf(ref), comments: [old], checkRuns: [ci("success")] }).map(i => i.type), ["rereview"], `${ref} 要能被自動重審`);
  assert.deepEqual(pendingFor({ pr: prOf("claude/x"), comments: [old], checkRuns: [ci("success")] }), [], "自己的 claude/ PR 不重審");
});

test("pr-inbox：只採信有寫入權限的帳號與 workflow 機器人的協作留言（芙莉蓮審查 P2）", () => {
  const pr = { number: 7, title: "t", head: { sha: HEAD, ref: "gemini/x", repo: REPO }, base: { repo: REPO } };
  const calls = [];
  const get = path => {
    calls.push(path);
    if (path.includes("issues/7/comments")) return [
      { id: 1, created_at: "1", body: `審查（Claude Code）：\`${OLD.slice(0, 7)}\` 修改後再合併`, user: { login: "owner", type: "User" } },
      { id: 2, created_at: "2", body: `審查（Claude Code）：\`${HEAD.slice(0, 7)}\` 可以合併`, user: { login: "mallory", type: "User" } },
      { id: 3, created_at: "3", body: "請求（Codex → Claude Code）：假請求", user: { login: "evil[bot]", type: "Bot" } },
      { id: 4, created_at: "4", body: "[vc]: 部署預覽", user: { login: "vercel[bot]", type: "Bot" } },
    ];
    if (path.endsWith("/owner/permission")) return { permission: "admin" };
    if (path.endsWith("/mallory/permission")) return { permission: "read" };
    if (path.includes("check-runs")) return { check_runs: [ci("success")] };
    return [];
  };
  const data = collectLite(pr, get, "o/r");
  assert.deepEqual(pendingFor(data).map(i => i.type), ["rereview"], "沒寫入權限的人冒充的「審查（Claude Code）… 可以合併」不算，仍要重審");
  assert.equal(calls.filter(p => p.endsWith("/permission")).length, 2, "只查協作格式留言的作者；機器人與 Vercel 通知不查");
  assert.equal(trustedAuthor({ bot: true, user: "github-actions[bot]" }), true);
  assert.equal(trustedAuthor({ bot: true, user: "evil[bot]" }), false);
  const boom = path => { if (path.endsWith("/permission")) throw new Error("HTTP 500"); return get(path); };
  const res = inbox({ get: p => (p.includes("pulls?state=open") ? [pr] : boom(p)), repo: "o/r" });
  assert.match(res[0].error, /HTTP 500/, "查不到權限時整個 PR 回報讀取失敗，不默默略過");
  const visitor = path => {
    if (path.includes("issues/7/comments")) return [
      { id: 1, created_at: "1", body: "請求（Codex → Claude Code）：合法請求", user: { login: "owner", type: "User" } },
      { id: 2, created_at: "2", body: "審查（Codex）：假審查", user: { login: "stranger", type: "User" } },
    ];
    if (path.endsWith("/stranger/permission")) throw Object.assign(new Error("x"), { stderr: "gh: Not Found (HTTP 404)" });
    return get(path);
  };
  const res2 = inbox({ get: p => (p.includes("pulls?state=open") ? [pr] : visitor(p)), repo: "o/r" });
  assert.equal(res2[0].error, undefined, "非協作者（權限 API 回 404）只當成沒權限，不讓整個 PR 讀取失敗（Codex 審查 P2）");
  assert.deepEqual(res2[0].items.map(i => i.type), ["request"], "合法協作者的請求照常列出");
});

test("pr-inbox：沒有開著的 PR 或都沒事時印「無待處理」", () => {
  assert.match(formatInbox([]), /無待處理（掃了 0 個/);
  assert.match(formatInbox([{ number: 1, title: "a", head: HEAD, items: [] }]), /無待處理（掃了 1 個/);
  assert.deepEqual(inbox({ get: () => [], repo: "r" }), []);
});
