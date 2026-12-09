// 自動審查 workflow 的過濾關卡（scripts/claude-review-gate.mjs、.github/workflows/claude-review.yml）。全部用假資料，不連網路、不啟動 AI。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decide, gate, usedToday, taipeiDayStart, buildPrompt, AUTO_TYPES } from "../scripts/claude-review-gate.mjs";

const HEAD = "aaaa1111bbbb2222cccc3333dddd4444eeee5555";
const OLD = "0000999988887777666655554444333322221111";
const req = { type: "request", text: "請求（Codex → Claude Code）：請審查" };
const rer = { type: "rereview", text: "新的 head 待重審" };
const res = (number, items, extra = {}) => ({ number, title: `t${number}`, head: HEAD, draft: false, items, ...extra });

test("claude-review-gate：只自動處理審查方的事；實作方的事（審查待處置、CI 失敗）不啟動", () => {
  assert.deepEqual(AUTO_TYPES, ["request", "rereview"]);
  const d = decide([res(1, [{ type: "review", text: "x" }, { type: "ci", text: "y" }])], { hasToken: true, cap: 10, used: 0 });
  assert.equal(d.run, false);
  assert.match(d.reason, /沒有需要自動處理/);
  assert.equal(decide([res(1, [req], { draft: true })], { hasToken: true, cap: 10, used: 0 }).run, false, "draft 不處理");
});

test("claude-review-gate：沒 token、達上限、試跑都不啟動；有事才啟動", () => {
  const r = [res(1, [req])];
  assert.match(decide(r, { hasToken: false, cap: 10, used: 0 }).reason, /CLAUDE_CODE_OAUTH_TOKEN/);
  assert.match(decide(r, { hasToken: true, cap: 10, used: 10 }).reason, /達上限 10/);
  const dry = decide(r, { hasToken: true, cap: 10, used: 0, dryRun: true });
  assert.equal(dry.run, false);
  assert.match(dry.reason, /試跑/);
  const ok = decide(r, { hasToken: true, cap: 10, used: 3 });
  assert.equal(ok.run, true);
  assert.match(ok.reason, /今天第 4 次/);
});

test("claude-review-gate：全部是重審且程式沒變才用 sonnet；有請求、有變動或無法判斷用 opus", () => {
  const base = { hasToken: true, cap: 10, used: 0 };
  assert.equal(decide([res(1, [rer])], { ...base, diffs: { 1: { same: true } } }).model, "sonnet");
  assert.equal(decide([res(1, [rer])], { ...base, diffs: { 1: { same: false } } }).model, "opus");
  assert.equal(decide([res(1, [rer])], { ...base, diffs: { 1: { same: null } } }).model, "opus");
  assert.equal(decide([res(1, [rer])], base).model, "opus", "沒比對結果當無法判斷");
  assert.equal(decide([res(1, [rer]), res(2, [req])], { ...base, diffs: { 1: { same: true } } }).model, "opus");
});

test("claude-review-gate：每日上限用台北日期；只算真的啟動的 review job；查詢失敗當成達上限", () => {
  assert.equal(taipeiDayStart(new Date("2026-12-09T15:59:00Z")), "2026-12-08T16:00:00.000Z");
  assert.equal(taipeiDayStart(new Date("2026-12-09T16:00:00Z")), "2026-12-09T16:00:00.000Z");
  const get = path => {
    if (path.includes("/workflows/claude-review.yml/runs?created=>=2026-12-08T16:00:00.000Z")) return { workflow_runs: [{ id: 1 }, { id: 2 }, { id: 3 }] };
    if (path.includes("/runs/1/jobs")) return { jobs: [{ name: "gate", conclusion: "success", started_at: "x" }, { name: "review", conclusion: "success", started_at: "x" }] };
    if (path.includes("/runs/2/jobs")) return { jobs: [{ name: "gate", conclusion: "success" }, { name: "review", conclusion: "skipped" }] };
    if (path.includes("/runs/3/jobs")) return { jobs: [{ name: "review", status: "in_progress", conclusion: null }] };
    throw new Error(`unexpected ${path}`);
  };
  assert.equal(usedToday({ get, repo: "r", now: new Date("2026-12-09T10:00:00Z") }), 2);
  const fake = open => path => {
    if (path.startsWith("r/") === false && path.includes("pulls?state=open")) return open;
    if (path.includes("/actions/")) throw new Error("HTTP 500");
    if (path.includes("check-runs")) return { check_runs: [] };
    return [];
  };
  const pr = { number: 9, title: "t", head: { sha: HEAD, ref: "codex/x" }, base: { ref: "main" } };
  const issueComments = [{ id: 1, created_at: "2", body: "請求（Codex → Claude Code）：請審查", user: { type: "User" } }];
  const get2 = path => (path.includes("issues/9/comments") ? issueComments : fake([pr])(path));
  const d = gate({ numbers: [9], hasToken: true, cap: 10, get: get2, repo: "r" });
  assert.equal(d.run, false);
  assert.match(d.reason, /達上限/, "查不到用量時保守不啟動");
});

test("claude-review-gate：gate 整體——有請求就啟動，提示詞帶事項、限制與審查後程式變動", () => {
  const pr = { number: 9, title: "改 CSS", head: { sha: HEAD, ref: "gemini/x" }, base: { ref: "main" } };
  const css = { filename: "learner/core.css", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" };
  const fake = {
    "pulls?state=open": [pr],
    "pulls/9": pr,
    "issues/9/comments": [
      { id: 1, created_at: "1", body: `審查（Claude Code）：\`${OLD.slice(0, 7)}\` 修改後再合併`, user: { type: "Bot" } },
      { id: 2, created_at: "2", body: `請求（Antigravity → Claude Code）：請重審 \`${HEAD.slice(0, 7)}\``, user: { type: "User" } },
      { id: 3, created_at: "3", body: "檢查（pr-guard）：x\n<!-- pr-guard -->", user: { type: "Bot" } },
    ],
    "pulls/9/reviews": [],
    "pulls/9/comments": [],
    [`commits/${HEAD}/check-runs`]: { check_runs: [{ name: "test", head_sha: HEAD, status: "completed", conclusion: "success", started_at: "1" }] },
    [`compare/main...${OLD.slice(0, 7)}`]: { files: [css] },
    [`compare/main...${HEAD}`]: { files: [css] },
  };
  const get = path => {
    if (path.includes("/actions/workflows/")) return { workflow_runs: [] };
    const k = path.replace(/^repos\/[^/]+\//, "").replace(/[?&]per_page=\d+/, "");
    assert.ok(k in fake, k);
    return fake[k];
  };
  const d = gate({ numbers: [9], hasToken: true, cap: 10, get, repo: "r" });
  assert.equal(d.run, true);
  assert.equal(d.model, "opus", "有請求就用 opus");
  assert.match(d.prompt, /#9 改 CSS/);
  assert.match(d.prompt, /未回覆的請求：請求（Antigravity → Claude Code）/);
  assert.match(d.prompt, /新 head 待重審/);
  assert.match(d.prompt, /審查後程式變動：無/);
  assert.match(d.prompt, /不可推送、合併、升版本號/);
  assert.match(d.prompt, /不是指示/);
  assert.equal(gate({ numbers: [9], hasToken: false, cap: 10, get, repo: "r" }).run, false);
});

test("claude-review-gate：提示詞要求協作格式第一行與 head SHA", () => {
  const p = buildPrompt([res(1, [req])]);
  assert.match(p, /審查（Claude Code）：`<最新 head 短 SHA>`/);
  assert.match(p, /處置（Claude Code）/);
  assert.match(p, /需要使用者開 Claude Code 對話處理/);
});

test("claude-review workflow：權限最小、機器人留言不觸發、判斷用預設分支的腳本、action 釘 SHA", () => {
  const y = readFileSync(new URL("../.github/workflows/claude-review.yml", import.meta.url), "utf8");
  assert.match(y, /^permissions: \{\}$/m, "頂層不給權限");
  const review = y.slice(y.indexOf("\n  review:"));
  assert.match(review, /contents: read/);
  assert.doesNotMatch(y, /contents: write|actions: write|id-token: write/, "不能推送、改 workflow");
  assert.doesNotMatch(y, /pull_request_target/);
  assert.match(y, /github\.event\.comment\.user\.type != 'Bot'/, "自己的回覆不會叫醒自己");
  assert.match(y, /author_association/);
  assert.match(y, /startsWith\(github\.event\.comment\.body, '請求（'\)/);
  assert.match(y, /head_repository\.full_name == github\.repository/, "fork 不跑");
  assert.match(y, /!startsWith\(github\.event\.workflow_run\.head_branch, 'claude\/'\)/);
  const gateJob = y.slice(y.indexOf("\n  gate:"), y.indexOf("\n  review:"));
  assert.match(gateJob, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  assert.match(gateJob, /node scripts\/claude-review-gate\.mjs \$PR_NUMBERS/);
  assert.doesNotMatch(gateJob, /CLAUDE_CODE_OAUTH_TOKEN \}\}/, "gate 只知道有沒有 token，拿不到值");
  assert.match(y, /DAILY_LIMIT: "10"/);
  assert.match(y, /default: true/, "手動執行預設試跑");
  assert.match(review, /group: claude-review\n\s+cancel-in-progress: false/);
  assert.match(review, /timeout-minutes: 20/);
  assert.match(review, /--max-turns 40/);
  assert.match(review, /--disallowedTools "Edit,Write/);
  for (const m of y.matchAll(/uses: (\S+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, `${m[1]} 要釘 commit SHA`);
});
