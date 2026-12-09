// 審查後程式變動（scripts/pr-guard.mjs 的 reviewDiff 等、scripts/pr-brief.mjs 的 collect）：新推送只是合入 main 或升版本號時看板寫「無」，
// 有程式變動或無法判斷時不能寫「無」。全部用假資料，不連網路。
import test from "node:test";
import assert from "node:assert/strict";
import { patchFingerprint, prFingerprint, reviewDiff, footerLine, lastReviewToCompare, formatReviewDiff, formatBrief } from "../scripts/pr-guard.mjs";
import { collect } from "../scripts/pr-brief.mjs";

const HEAD = "aaaa1111bbbb2222cccc3333dddd4444eeee5555";
const OLD = "0000999988887777666655554444333322221111";
const css = { filename: "learner/core.css", status: "modified", patch: "@@ -10,3 +10,3 @@ a {\n .x{\n-  color:red;\n+  color:blue;\n }" };
const cssMoved = { ...css, patch: css.patch.replace("@@ -10,3 +10,3 @@", "@@ -40,3 +40,3 @@") };
const footer = (v1, v2) => ({ filename: "learner/index.html", status: "modified", patch: `@@ -1101,1 +1101,1 @@\n-<footer><div>說明</div><span class="ver">版本 ${v1}</span></footer>\n+<footer><div>說明</div><span class="ver">版本 ${v2}</span></footer>` });
const watchFooter = (v1, v2) => ({ filename: "learner/watch.html", status: "modified", patch: `@@ -1350,1 +1350,1 @@\n-<p class="note foot">說明<span class="num" style="margin-left:8px">版本 ${v1}</span></p>\n+<p class="note foot">說明<span class="num" style="margin-left:8px">版本 ${v2}</span></p>` });
// 真正頁尾的行號（實際由 collect 讀檔案、footerLine 算出）
const FT = { "learner/index.html": { old: 1101, new: 1101 }, "learner/watch.html": { old: 1350, new: 1350 } };
const bump = [
  footer("2026.12.09-303", "2026.12.09-304"),
  { filename: "learner/version.json", status: "modified", patch: '@@ -1 +1 @@\n-{"v":"2026.12.09-303"}\n+{"v":"2026.12.09-304"}' },
  { filename: "learner/README.md", status: "modified", patch: "@@ -1,0 +1,3 @@\n+### 新功能（2026.12.09-304）\n+- 說明\n+" },
  { filename: "learner/data/x.json", status: "modified", patch: "@@ -1 +1 @@\n-1\n+2" },
];

test("審查後程式變動：只差 @@ 行號（main 在前面加了行）視為相同", () => {
  assert.equal(patchFingerprint(css.patch), patchFingerprint(cssMoved.patch));
  assert.deepEqual(reviewDiff({ files: [css] }, { files: [cssMoved] }), { same: true, changed: [], reason: "" });
});

test("審查後程式變動：升版本號（版本字串、version.json、README）與排程資料不算程式變動", () => {
  assert.equal(patchFingerprint(footer("2026.12.09-1", "2026.12.09-2").patch, "learner/index.html", FT["learner/index.html"]), "", "只差版本字串的 hunk 被丟掉");
  assert.equal(prFingerprint(bump, FT).map.size, 0);
  assert.equal(reviewDiff({ files: [css] }, { files: [cssMoved, ...bump], footers: FT }).same, true);
  assert.equal(reviewDiff({ files: [css] }, { files: [cssMoved, ...bump] }).same, false, "讀不到真正頁尾的行號時不正規化，照算變動");
});

test("審查後程式變動：程式真的變了要列出檔案；版本字串同一行若還改了別的字也算變動", () => {
  const changedCss = { ...css, patch: css.patch.replace("blue", "green") };
  assert.deepEqual(reviewDiff({ files: [css] }, { files: [changedCss] }), { same: false, changed: ["learner/core.css"], reason: "" });
  const added = { filename: "tests/a.test.mjs", status: "added", patch: "@@ -0,0 +1 @@\n+test()" };
  assert.deepEqual(reviewDiff({ files: [css] }, { files: [css, added] }).changed, ["tests/a.test.mjs"]);
  assert.deepEqual(reviewDiff({ files: [css, added] }, { files: [css] }).changed, ["tests/a.test.mjs"], "拿掉檔案也算");
  const sneaky = { filename: "learner/index.html", status: "modified", patch: '@@ -1 +1 @@\n-<footer>說明<span>版本 1</span></footer>\n+<footer>說明<script>x()</script><span>版本 2</span></footer>' };
  assert.equal(reviewDiff({ files: [] }, { files: [sneaky], footers: { "learner/index.html": { old: 1, new: 1 } } }).same, false);
  const ctx = { ...css, patch: css.patch.replace(" .x{", " .y{") };
  assert.equal(reviewDiff({ files: [css] }, { files: [ctx] }).same, false, "上下文變了（保守）也算有變動");
});

test("審查後程式變動：同一 hunk 兩行對調、其他檔案的「版本 N」字串都算變動（#484 Codex 審查 P1）", () => {
  const swap = { filename: "scripts/a.mjs", status: "modified", patch: "@@ -1,2 +1,2 @@\n-if (a) return;\n-if (b) return;\n+if (b) return;\n+if (a) return;" };
  assert.notEqual(patchFingerprint(swap.patch, swap.filename), "");
  assert.equal(reviewDiff({ files: [] }, { files: [swap] }).same, false);
  const jsVer = { filename: "learner/core.js", status: "modified", patch: '@@ -1 +1 @@\n-const label = "版本 2026.12.09-1";\n+const label = "版本 2026.12.09-2";' };
  assert.equal(reviewDiff({ files: [] }, { files: [jsVer] }).same, false, "不是 index.html／watch.html 就不正規化");
  const loose = { ...footer("1", "2") };
  assert.equal(reviewDiff({ files: [] }, { files: [loose], footers: FT }).same, false, "index.html 裡不是 YYYY.MM.DD-N 格式的「版本 …」也照算");
  assert.equal(reviewDiff({ files: [] }, { files: [footer("2026.12.09-303", "2026.12.10-304"), watchFooter("2026.12.09-303", "2026.12.10-304")], footers: FT }).same, true);
  const inlineVer = { filename: "learner/index.html", status: "modified", patch: '@@ -1 +1 @@\n-<script>const label = "版本 2026.12.09-303";</script>\n+<script>const label = "版本 2026.12.09-304";</script>' };
  assert.equal(reviewDiff({ files: [] }, { files: [inlineVer], footers: { "learner/index.html": { old: 1, new: 1 } } }).same, false, "index.html 裡不是頁尾元素的版本字串照算（Codex 重審 P2）");
  const fakeHtml = { filename: "learner/index.html", status: "modified", patch: `@@ -1 +1 @@\n-  const t = '<span class="ver">版本 2026.12.09-303</span></footer>';\n+  const t = '<span class="ver">版本 2026.12.09-304</span></footer>';` };
  assert.equal(reviewDiff({ files: [] }, { files: [fakeHtml], footers: { "learner/index.html": { old: 1, new: 1 } } }).same, false, "script 字串裡的頁尾片段照算（Codex 重審 P2）");
  const fakeLine = { filename: "learner/index.html", status: "modified", patch: `@@ -1 +1 @@\n-x = 1; <footer><span class="ver">版本 2026.12.09-303</span></footer>\n+x = 2; <footer><span class="ver">版本 2026.12.09-304</span></footer>` };
  assert.equal(reviewDiff({ files: [] }, { files: [fakeLine], footers: { "learner/index.html": { old: 1, new: 1 } } }).same, false, "行首不是頁尾元素就照算");
  const twoVer = { filename: "learner/index.html", status: "modified", patch: `@@ -1 +1 @@\n-<footer>版本 2026.12.09-1<span class="ver">版本 2026.12.09-303</span></footer>\n+<footer>版本 2026.12.09-2<span class="ver">版本 2026.12.09-304</span></footer>` };
  assert.equal(reviewDiff({ files: [] }, { files: [twoVer], footers: { "learner/index.html": { old: 1, new: 1 } } }).same, false, "同一行有其他版本字串變動照算");
  const swapped = { ...footer("1", "2"), filename: "learner/watch.html", patch: footer("2026.12.09-303", "2026.12.09-304").patch };
  assert.equal(reviewDiff({ files: [] }, { files: [swapped], footers: { "learner/watch.html": { old: 1101, new: 1101 } } }).same, false, "index 的頁尾寫法出現在 watch.html 也不算");
});

test("審查後程式變動：真正頁尾要在 <script> 外且唯一；template literal 裡的假頁尾行照算（#484 Codex 第 3 輪 P2）", () => {
  const real = '<footer><div>說明</div><span class="ver">版本 2026.12.09-303</span></footer>';
  const fake = '<footer><span class="ver">版本 2026.12.09-303</span></footer>';
  const file = ["<html>", "<script>", "const tpl = `", fake, "`;", "</script>", real, '<script src="a.js"></script>', "</html>"].join("\n");
  assert.equal(footerLine(file, "learner/index.html"), 7, "script 區塊裡的假頁尾不算");
  assert.equal(footerLine(file, "learner/watch.html"), null, "watch.html 的頁尾寫法不同");
  assert.equal(footerLine(["<script>const t = `", fake, "`;</script>"].join("\n"), "learner/index.html"), null, "只有 script 裡的假頁尾就沒有頁尾");
  assert.equal(footerLine([real, "<!--", fake, "-->"].join("\n"), "learner/index.html"), null, "script 外不只一行符合時不確定，回 null");
  assert.equal(footerLine(["<script>x()</script>", real].join("\n"), "learner/index.html"), 2, "同一行開關的 script 不影響後面");
  // Codex 重現：多行 template literal 裡的假頁尾（第 4 行）只改版本號，真正頁尾在第 7 行
  const tplBump = { filename: "learner/index.html", status: "modified", patch: `@@ -3,3 +3,3 @@\n const tpl = \`\n-${fake}\n+${fake.replace("303", "304")}\n \`;` };
  const lines = { old: footerLine(file, "learner/index.html"), new: footerLine(file, "learner/index.html") };
  assert.equal(reviewDiff({ files: [] }, { files: [tplBump], footers: { "learner/index.html": lines } }).same, false);
  // 真正頁尾（第 7 行）升版本號仍可忽略；hunk 裡有上下文行時行號要算對
  const realBump = { filename: "learner/index.html", status: "modified", patch: `@@ -5,3 +5,3 @@\n \`;\n </script>\n-${real}\n+${real.replace("303", "304")}` };
  assert.equal(reviewDiff({ files: [] }, { files: [realBump], footers: { "learner/index.html": lines } }).same, true);
});

test("審查後程式變動：看不到 patch、超過 300 個檔案時無法判斷，不能說成無", () => {
  const big = { filename: "learner/watch.html", status: "modified", changes: 5000 };
  const r = reviewDiff({ files: [css, big] }, { files: [css, big] });
  assert.equal(r.same, null);
  assert.match(r.reason, /learner\/watch\.html/);
  assert.equal(reviewDiff({ files: [css], truncated: true }, { files: [css] }).same, null);
  assert.equal(reviewDiff(null, { files: [] }).same, null);
  const rename = { filename: "b.js", previous_filename: "a.js", status: "renamed", changes: 0 };
  assert.equal(reviewDiff({ files: [rename] }, { files: [rename] }).same, true, "純改名沒有 patch 仍可比對");
  assert.equal(reviewDiff({ files: [big] }, { files: [big, { ...css, patch: "@@ -1 +1 @@\n-a\n+b" }] }).same, false, "已確定有變動時直接回有");
});

test("審查後程式變動：只對照最新一則審查；最新審查就是 head、機器人或沒附 SHA 的不比", () => {
  const rv = (id, at, body, extra = {}) => ({ id, created_at: at, body, source: "comment", ...extra });
  assert.equal(lastReviewToCompare([rv(1, "1", `審查（Codex）：\`${OLD.slice(0, 7)}\` 可以合併`), rv(2, "2", `審查（ChatGPT）：\`${HEAD.slice(0, 7)}\` 可以合併`)], HEAD), null);
  assert.deepEqual(lastReviewToCompare([rv(1, "2", `審查（Codex）：\`${OLD.slice(0, 7)}\` 可以合併`), rv(2, "1", `審查（ChatGPT）：\`${HEAD.slice(0, 7)}\` 可以合併`)], HEAD).sha, OLD.slice(0, 7));
  assert.equal(lastReviewToCompare([rv(1, "1", `審查（pr-guard）：\`${OLD}\`\n<!-- pr-guard -->`, { bot: true })], HEAD), null, "看板不算");
  assert.equal(lastReviewToCompare([rv(1, "1", `審查（Claude Code）：\`${OLD.slice(0, 7)}\` 可以合併`, { bot: true })], HEAD).sha, OLD.slice(0, 7), "自動審查（機器人帳號）照算");
  assert.equal(lastReviewToCompare([rv(1, "1", "審查（Codex）：可以合併")], HEAD), null);
  assert.equal(lastReviewToCompare([rv(1, "1", `請求（Codex → Claude Code）：\`${OLD.slice(0, 7)}\``)], HEAD), null, "只看審查");
  assert.equal(formatReviewDiff(null), null);
  assert.match(formatReviewDiff({ same: true, changed: [], sha: OLD, from: "Codex" }), /^審查後程式變動：無（對照 Codex 審查的 `0000999`/);
  assert.match(formatReviewDiff({ same: false, changed: ["a.js"], sha: OLD }), /⚠️ 有.*a\.js/);
  assert.match(formatReviewDiff({ same: null, changed: [], reason: "x", sha: OLD }), /❓ 無法判斷.*x/);
});

test("審查後程式變動：collect 比對 base...審查 SHA 與 base...head，看板顯示結果；查詢失敗顯示無法判斷", async () => {
  const base = {
    "pulls/5": { number: 5, title: "t", body: "", head: { sha: HEAD, ref: "codex/x" }, base: { ref: "main" } },
    "pulls/5/files": [{ filename: "learner/core.css" }],
    "issues/5/comments": [{ id: 1, created_at: "1", body: `審查（Claude Code）：\`${OLD.slice(0, 7)}\` 可以合併`, user: { type: "User", login: "owner" } }],
    "collaborators/owner/permission": { permission: "admin" },
    "pulls/5/reviews": [],
    "pulls/5/comments": [],
    [`commits/${HEAD}/check-runs`]: { check_runs: [] },
    "pulls?state=open": [{ number: 5 }],
    [`compare/main...${OLD.slice(0, 7)}`]: { files: [css] },
    [`compare/main...${HEAD}`]: { files: [cssMoved, ...bump], merge_base_commit: { sha: "mb1" } },
    // 真正頁尾在第 1101 行（前面 1100 行空行），前面的 script 裡有一行一樣的假頁尾
    [`contents/learner/index.html?ref=mb1`]: ["<script>", "`" + footer("x", "x").patch.split("\n")[1].slice(1) + "`", "</script>", ...Array(1097).fill(""), footer("2026.12.09-303", "x").patch.split("\n")[1].slice(1)].join("\n"),
    [`contents/learner/index.html?ref=${HEAD}`]: ["<script>", "`" + footer("x", "x").patch.split("\n")[1].slice(1) + "`", "</script>", ...Array(1097).fill(""), footer("x", "2026.12.09-304").patch.split("\n")[2].slice(1)].join("\n"),
  };
  const mk = fake => path => { const k = path.replace(/^repos\/[^/]+\/[^/]+\//, "").replace(/[?&]per_page=\d+/, ""); if (!(k in fake)) throw Object.assign(new Error("x"), { stderr: "gh: Not Found (HTTP 404)" }); return fake[k]; };
  const data = await collect(5, mk(base), "o/r");
  assert.equal(data.reviewDiff.same, true);
  const noContent = { ...base };
  delete noContent[`contents/learner/index.html?ref=${HEAD}`];
  assert.equal((await collect(5, mk(noContent), "o/r")).reviewDiff.same, false, "讀不到檔案內容時不正規化，照算變動");
  assert.match(formatBrief(data), /審查後程式變動：無（對照 Claude Code 審查的 `0000999`/);
  const gone = { ...base };
  delete gone[`compare/main...${OLD.slice(0, 7)}`];
  const data2 = await collect(5, mk(gone), "o/r");
  assert.equal(data2.reviewDiff.same, null);
  assert.match(formatBrief(data2), /無法判斷.*HTTP 404.*強制推送/);
  const fake = { ...base, "issues/5/comments": [...base["issues/5/comments"], { id: 2, created_at: "2", body: `審查（Codex）：\`${HEAD.slice(0, 7)}\` 可以合併`, user: { type: "User", login: "stranger" } }] };
  assert.equal((await collect(5, mk(fake), "o/r")).reviewDiff.sha, OLD.slice(0, 7), "非協作者（權限 404）偽造的審查不能改變對照的 SHA（#485 Codex 審查 P2）");
  const botFake = { ...base, "issues/5/comments": [...base["issues/5/comments"], { id: 3, created_at: "3", body: `審查（Codex）：\`${HEAD.slice(0, 7)}\` 可以合併`, user: { type: "Bot", login: "evil[bot]" } }] };
  assert.equal((await collect(5, mk(botFake), "o/r")).reviewDiff.sha, OLD.slice(0, 7), "其他機器人帳號的審查不算");
  const permFail = path => (path.endsWith("/owner/permission") ? (() => { throw Object.assign(new Error("x"), { stderr: "gh: HTTP 502" }); })() : mk(base)(path));
  const d3 = await collect(5, permFail, "o/r");
  assert.equal(d3.reviewDiff.same, null, "查不到權限時無法判斷，不能寫「無」");
  assert.match(formatBrief(d3), /無法判斷.*查不到審查者權限（HTTP 502）/);
  const noReview = { ...base, "issues/5/comments": [] };
  assert.equal((await collect(5, mk(noReview), "o/r")).reviewDiff, null);
  assert.doesNotMatch(formatBrief(await collect(5, mk(noReview), "o/r")), /審查後程式變動/);
});
