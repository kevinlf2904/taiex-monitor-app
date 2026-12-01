// 排程失敗提醒（scripts/sched-alert.mjs、.github/workflows/sched-alert.yml）：固定假資料，不連 GitHub
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { summarize, plan, errorLines, issueBody, MARK, LABEL, main, taipei, redact } from "../scripts/sched-alert.mjs";

const run = (id, conclusion, o = {}) => ({ id, run_number: id, conclusion, head_branch: "main", event: "schedule", html_url: `https://example.test/runs/${id}`, run_started_at: "2026-11-27T03:40:14Z", ...o });

test("sched-alert：連續失敗次數只算 main、非 PR，cancelled／skipped 跳過", () => {
  const S = summarize([run(9, "failure"), run(8, "cancelled"), run(7, "timed_out"), run(6, "failure", { event: "pull_request" }), run(5, "failure", { head_branch: "x" }), run(4, "success"), run(3, "failure")]);
  assert.equal(S.latest.id, 9); assert.equal(S.streak, 2); assert.equal(S.lastFail.id, 9);
  assert.equal(summarize([run(2, "success"), run(1, "failure")]).streak, 0);
  assert.deepEqual(summarize([run(1, "cancelled")]), { latest: null, streak: 0, lastFail: null });
  assert.equal(summarize([]).latest, null);
  // probe-live：只算排程（正式站資料健檢），手動除錯執行的失敗不開提醒、成功也不關提醒
  const P = [run(3, "failure", { event: "workflow_dispatch" }), run(2, "success", { event: "workflow_dispatch" }), run(1, "failure", { event: "schedule" })];
  assert.deepEqual([summarize(P, "probe-live").latest.run_number, summarize(P, "probe-live").streak], [1, 1]);
  assert.equal(summarize(P, "chipx").latest.run_number, 3, "其他 workflow 照舊");
});

test("sched-alert：plan 依最近一次的結果與門檻決定開／更新／關／不動", () => {
  const f = run(1, "failure"), s = run(2, "success"), I = { number: 5 };
  assert.equal(plan({ latest: f, streak: 1, issue: null }), "open");
  assert.equal(plan({ latest: f, streak: 2, threshold: 3, issue: null }), "none", "沒到門檻不開");
  assert.equal(plan({ latest: f, streak: 3, threshold: 3, issue: null }), "open");
  assert.equal(plan({ latest: f, streak: 1, threshold: 3, issue: I }), "update", "已經開著就更新");
  assert.equal(plan({ latest: s, streak: 0, issue: I }), "close");
  assert.equal(plan({ latest: s, streak: 0, issue: null }), "none");
  assert.equal(plan({ latest: null, streak: 0, issue: I }), "none", "沒有紀錄不動");
});

test("sched-alert：錯誤摘要去掉時間戳、略過 DeprecationWarning、不讓 ``` 跑出程式碼區塊", () => {
  const log = ["2026-11-27T03:40:22.3662791Z   if (!day) throw new Error(x)", "2026-11-27T03:40:22.3Z (node:1) [DEP0169] DeprecationWarning: Error-ish", "2026-11-27T03:40:22.3665820Z Error: HTTP 403", "2026-11-27T03:40:22.4Z ##[error]Process completed with exit code 1.", "ok line", "Error: ```boom```"].join("\n");
  assert.deepEqual(errorLines(log), ["  if (!day) throw new Error(x)", "Error: HTTP 403", "##[error]Process completed with exit code 1.", "Error: '''boom'''"]);
  assert.equal(errorLines("Error: " + "upstream timeout ".repeat(40))[0].length, 200);
  assert.deepEqual(errorLines(""), []);
});

test("sched-alert：Issue 內文有記號、執行連結、台北時間與步驟", () => {
  const b = issueBody({ name: "fut-1m", streak: 2, run: run(7, "failure"), failed: [{ job: "run", step: "Run node scripts/fut-1m.mjs" }], errors: ["Error: HTTP 403"] });
  assert.ok(b.startsWith(MARK("fut-1m")));
  assert.ok(b.includes("連續失敗 2 次") && b.includes("[#7](https://example.test/runs/7)") && b.includes("台北 2026-11-27 11:40"));
  assert.ok(b.includes("`run` → `Run node scripts/fut-1m.mjs`") && b.includes("```\nError: HTTP 403\n```"));
  assert.equal(taipei(null), "?");
});

// 假的 gh api：記下呼叫，依路徑回固定資料
function fakeApi({ runs, issues = [], jobs = [], logs = "Error: HTTP 403" }) {
  const calls = [];
  const api = (m, p, b) => {
    calls.push([m, p, b]);
    if (m === "GET" && p.includes("/actions/workflows/")) return JSON.stringify({ workflow_runs: runs });
    if (m === "GET" && p.includes("/issues?")) return JSON.stringify(issues);
    if (m === "GET" && p.endsWith("/jobs?per_page=50")) return JSON.stringify({ jobs });
    if (m === "GET" && p.endsWith("/logs")) return logs;
    if (m === "POST" && p.endsWith("/labels")) throw new Error("HTTP 422");
    return "{}";
  };
  return { api, calls, writes: () => calls.filter(c => c[0] !== "GET") };
}
const env = { WF_NAME: "fut-1m", WF_ID: "123" }, quiet = () => {};

test("sched-alert main：第一次失敗開 Issue（標籤已存在也照開），帶失敗步驟與錯誤摘要", async () => {
  const F = fakeApi({ runs: [run(7, "failure"), run(6, "success")], jobs: [{ id: 70, name: "run", conclusion: "failure", steps: [{ name: "Set up", conclusion: "success" }, { name: "Run node scripts/fut-1m.mjs", conclusion: "failure" }] }] });
  assert.equal(await main({ env, api: F.api, log: quiet }), "open");
  const w = F.writes(), post = w.find(c => c[1].endsWith("/issues"));
  assert.deepEqual(w.map(c => c[1].split("/").pop()), ["labels", "issues"]);
  assert.equal(post[2].title, "排程失敗：fut-1m"); assert.deepEqual(post[2].labels, [LABEL.name]);
  assert.ok(post[2].body.includes("Run node scripts/fut-1m.mjs") && post[2].body.includes("Error: HTTP 403"));
});

test("sched-alert main：已經有提醒時只原地更新內容，不留言；另一支 workflow 的提醒不算", async () => {
  const other = { number: 3, body: MARK("tw-officials") }, mine = { number: 8, body: MARK("fut-1m") + "\n舊內容" };
  const F = fakeApi({ runs: [run(9, "failure"), run(7, "failure")], issues: [other, mine] });
  assert.equal(await main({ env, api: F.api, log: quiet }), "update");
  const w = F.writes(); assert.equal(w.length, 1); assert.equal(w[0][0], "PATCH"); assert.ok(w[0][1].endsWith("/issues/8"));
  assert.ok(w[0][2].body.includes("連續失敗 2 次") && !("state" in w[0][2]));
});

test("sched-alert main：恢復成功時留言並關閉；沒有提醒時不動", async () => {
  const F = fakeApi({ runs: [run(10, "success"), run(9, "failure")], issues: [{ number: 8, body: MARK("fut-1m") }] });
  assert.equal(await main({ env, api: F.api, log: quiet }), "close");
  const w = F.writes(); assert.deepEqual(w.map(c => c[0]), ["POST", "PATCH"]);
  assert.ok(w[0][2].body.includes("已恢復") && w[0][2].body.includes("#10")); assert.deepEqual(w[1][2], { state: "closed", state_reason: "completed" });
  const G = fakeApi({ runs: [run(10, "success")] });
  assert.equal(await main({ env, api: G.api, log: quiet }), "none"); assert.equal(G.writes().length, 0);
});

test("sched-alert main：較舊的失敗晚到時以最近一次（成功）為準；monitor 要連續 3 次才開；dry-run 不寫；參數錯誤丟出", async () => {
  const F = fakeApi({ runs: [run(10, "success"), run(9, "failure")] });
  assert.equal(await main({ env, api: F.api, log: quiet }), "none");
  const M = fakeApi({ runs: [run(3, "failure"), run(2, "failure"), run(1, "success")] });
  assert.equal(await main({ env: { WF_NAME: "monitor", WF_ID: "1" }, api: M.api, log: quiet }), "none");
  const D = fakeApi({ runs: [run(3, "failure")] });
  assert.equal(await main({ env, api: D.api, dry: true, log: quiet }), "open"); assert.equal(D.writes().length, 0);
  const B = fakeApi({ runs: [run(3, "failure")], jobs: [{ id: 1, name: "run", conclusion: "failure", steps: [] }] });
  const api = (m, p, b) => { if (p.endsWith("/logs")) throw new Error("HTTP 410"); return B.api(m, p, b); };
  assert.equal(await main({ env, api, log: quiet }), "open", "讀不到 log 也照開");
  await assert.rejects(main({ env: { WF_NAME: "x", WF_ID: "abc" }, api: F.api, log: quiet }), /WF_ID/);
});

test("sched-alert.yml：清單涵蓋所有排程與 ci（只排除 pr-guard 與自己），並限制在 main、非 PR、最小權限", () => {
  const dir = new URL("../.github/workflows/", import.meta.url), names = readdirSync(dir).filter(f => f.endsWith(".yml")).map(f => readFileSync(new URL(f, dir), "utf8").match(/^name: (\S+)/m)[1]);
  const y = readFileSync(new URL("sched-alert.yml", dir), "utf8"), listed = y.match(/workflows: \[(.*)\]/)[1].split(/,\s*/);
  assert.deepEqual([...listed].sort(), names.filter(n => !["pr-guard", "sched-alert"].includes(n)).sort(), "新增排程 workflow 時要加進 sched-alert.yml");
  assert.ok(listed.includes("ci"));
  assert.match(y, /permissions:\n  contents: read\n  actions: read\n  issues: write\njobs:/);
  for (const k of ["head_branch == github.event.repository.default_branch", "head_repository.full_name == github.repository", "event != 'pull_request'", "persist-credentials: false", "ref: ${{ github.event.repository.default_branch }}"]) assert.ok(y.includes(k), k);
  for (const m of y.matchAll(/uses:\s*(\S+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/);
  const runStep = y.split("- run:")[1]; assert.ok(!/\$\{\{[^}]*workflow_run\.(name|display_title|head_commit)/.test(runStep.split("env:")[0]), "事件值不直接寫進指令");
});

test("sched-alert：錯誤摘要寫進 Issue 前遮蔽憑證、網址查詢參數與授權標頭（Codex 審查 #382 P2）", () => {
  const log = [
    "Error: HTTP 403 https://api.example.test/v1/quote?token=abc123secret&code=2330",
    "Error: request failed Authorization: Bearer abcdefghijklmnop.qrstuvwx",
    "Error: bad key AIzaSyA1234567890abcdefghijklmnopqrstuv",
    "Error: gh token ghp_abcdefghijklmnopqrstuvwxyz0123456789 leaked",
    "Error: x-api-key=supersecretvalue123 rejected",
    "Error: jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig",
    "Error: HTTP 502: Server Error (https://api.github.com/repos/o/r/releases/assets/784367079)",
  ].join("\n");
  const out = errorLines(log, 10).join("\n");
  for (const leak of ["abc123secret", "abcdefghijklmnop", "AIzaSyA123", "ghp_abc", "supersecretvalue123", "eyJhbGciOi"]) assert.ok(!out.includes(leak), "不能外露：" + leak);
  assert.match(out, /quote\?token=\*\*\*&code=2330/, "只遮敏感參數，code=2330 這種診斷值保留（Codex 重審 #382 P2）"); assert.match(out, /Authorization: \*\*\*/);
  assert.match(out, /HTTP 502: Server Error \(https:\/\/api\.github\.com\/repos\/o\/r\/releases\/assets\/784367079\)/, "一般錯誤訊息與網址路徑保留，才看得出原因");
  assert.equal(redact("Error: HTTP 403"), "Error: HTTP 403");
});

test("sched-alert：一般 key-value 與 JSON 裡的敏感欄位也遮蔽（Codex 重審 #382 P2）", () => {
  const log = [
    "Error: upstream failed api_key=dynamic-secret",
    "Error: refresh failed access_token=abc.def-ghi expires_in=3600",
    'Error: bad body {"api_key":"k-123","client_secret":"cs-456","ok":false}',
    "Error: login failed password: hunter2; user=bot",
    "Error: SECRET=xyz TOKEN='t-789'",
  ].join("\n");
  const out = errorLines(log, 10).join("\n");
  for (const leak of ["dynamic-secret", "abc.def-ghi", "k-123", "cs-456", "hunter2", "xyz", "t-789"]) assert.ok(!out.includes(leak), "不能外露：" + leak);
  assert.match(out, /api_key=\*\*\*/); assert.match(out, /"client_secret":"\*\*\*"/); assert.match(out, /"ok":false/, "非敏感欄位保留");
  assert.match(out, /expires_in=3600/); assert.match(out, /user=bot/);
});

test("sched-alert：遮蔽不能誤遮一般錯誤訊息（Codex 重審 #382 P2 反例）", () => {
  const keep = [
    "Error: token unavailable from upstream",
    "Error: HTTP 400 https://example.test/api?code=2330&status=invalid",
    "Error: commit 9bf21d3213988847be31e7f9d1b723ac45ef7ac2 not found",
    "Error: The operation was aborted due to timeout",
    "Error: monkey=business keyboard broken",
  ];
  for (const l of keep) assert.equal(redact(l), l, "不該遮：" + l);
  assert.equal(redact("Error: Bearer abcdefghijklmnop rejected"), "Error: Bearer *** rejected");
  assert.equal(redact("Error: GET https://x.test/a?key=AIzaSyFAKE&sig=abc123&code=2330"), "Error: GET https://x.test/a?key=***&sig=***&code=2330");
});
