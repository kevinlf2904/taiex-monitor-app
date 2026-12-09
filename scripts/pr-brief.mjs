// 開工摘要（#312 PR B）：node scripts/pr-brief.mjs <PR 編號>
// 不能訂閱 PR 事件的 AI 開工時跑一行，就能看到最新 head SHA、CI test、風險標籤、大檔衝突，以及哪些 AI 留言是針對舊 SHA。
// 只讀不寫：用本機的 gh CLI 呼叫 GitHub REST API（GET），不留言、不貼標籤、不改任何東西。判斷邏輯在 scripts/pr-guard.mjs。
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { formatBrief, closingRefs, httpStatus, VERSION_FILES, touchesVersionFiles, lastReviewToCompare, reviewDiff, parseAiComment, isBoard, FOOTER_FILES, footerLine } from "./pr-guard.mjs";

const REPO = process.env.PR_BRIEF_REPO || "kevinlf2904/taiex-monitor-app";

export function ghGet(path) {
  const out = execFileSync("gh", ["api", "-X", "GET", "--paginate", "--slurp", path], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
  const pages = JSON.parse(out);
  // --slurp 會把每一頁包成陣列：清單型的 API 把每頁接起來；物件型（例如 check-runs）只有一頁就回物件，多頁回各頁物件
  return Array.isArray(pages[0]) ? pages.flat() : pages.length === 1 ? pages[0] : pages;
}

// 機器人留言（Vercel 部署通知等）：GitHub 的 user.type 是 Bot
export const isBot = x => x?.user?.type === "Bot";

// GitHub Contents API 回傳 base64 物件（或測試假資料直接給字串）；超過 1MB 時 content 為空、改由 git/blobs/<sha> 讀取
export function decodeContent(res, get = ghGet, repo = REPO) {
  if (typeof res === "string") return res;
  if (res && typeof res === "object" && !res.content && res.sha && (res.encoding === "none" || res.size > 0)) {
    res = get(`repos/${repo}/git/blobs/${res.sha}`);
  }
  if (res && typeof res.content === "string") {
    return res.encoding === "base64" || !res.encoding ? Buffer.from(res.content, "base64").toString("utf8") : res.content;
  }
  return "";
}

// 審查後程式變動只對照可信的審查：本 repo 的 workflow 機器人，或有寫入權限的帳號（所有 AI 共用同一帳號，工具名稱無法驗證；
// 沒有寫入權限的人照格式貼一則「審查（…）：`中間 SHA` 可以合併」就能讓看板錯寫「無」，#485 Codex 審查 P2）。
// 權限 API 對非協作者回 404，當成不可信；其他查詢失敗丟錯，由呼叫端標示無法判斷
export const TRUSTED_BOTS = ["github-actions[bot]"];
export function trustedReviewer(c, { get = ghGet, repo = REPO, perms = new Map() } = {}) {
  const login = c.user || "";
  if (c.bot) return TRUSTED_BOTS.includes(login);
  if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) return false;
  if (!perms.has(login)) {
    let res;
    try { res = get(`repos/${repo}/collaborators/${login}/permission`); }
    catch (e) { if (httpStatus(e) === 404) { perms.set(login, false); return false; } throw e; }
    const p = Array.isArray(res) ? res[0] : res;
    perms.set(login, ["admin", "maintain", "write"].includes(p?.permission) || ["admin", "maintain", "write"].includes(p?.role_name));
  }
  return perms.get(login);
}

// base...sha 的檔案差異，給 reviewDiff 用（collect 與 scripts/claude-review-gate.mjs 共用）：{ files, truncated, footers }
// 頁尾檔案要讀實際內容確認真正頁尾的行號（舊側是 merge base、新側是該 SHA）；讀不到就不給，照算變動（#484 Codex 第 3 輪 P2）
export function reviewCompare(get, repo, baseRef, sha) {
  const res = get(`repos/${repo}/compare/${encodeURIComponent(baseRef)}...${encodeURIComponent(sha)}`);
  const page = Array.isArray(res) ? res[0] : res; // 多頁時只有第一頁帶 files
  const fs = page?.files || [];
  const footers = {};
  for (const f of fs) {
    if (!FOOTER_FILES.includes(f.filename) || f.status !== "modified" || typeof f.patch !== "string") continue;
    try {
      const read = ref => decodeContent(get(`repos/${repo}/contents/${f.filename.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`), get, repo);
      const mb = page?.merge_base_commit?.sha;
      const line = { old: mb ? footerLine(read(mb), f.filename) : null, new: footerLine(read(sha), f.filename) };
      if (line.old && line.new) footers[f.filename] = line;
    } catch { /* 讀不到就不正規化 */ }
  }
  return { files: fs, truncated: fs.length >= 300, footers };
}

export async function collect(number, get = ghGet, repo = REPO) {
  const pr = get(`repos/${repo}/pulls/${number}`);
  const files = get(`repos/${repo}/pulls/${number}/files?per_page=100`);
  // AGENTS.md：開工要讀全部留言與審查——一般留言、review、行內審查留言三個來源都要讀
  const comments = [
    ...get(`repos/${repo}/issues/${number}/comments?per_page=100`).map(c => ({ id: c.id, created_at: c.created_at, body: c.body, bot: isBot(c), source: "comment", user: c.user?.login || "" })),
    ...get(`repos/${repo}/pulls/${number}/reviews?per_page=100`).map(r => ({ id: r.id, created_at: r.submitted_at, body: r.body, commit_id: r.commit_id, bot: isBot(r), source: "review", user: r.user?.login || "" })),
    ...get(`repos/${repo}/pulls/${number}/comments?per_page=100`).map(c => ({ id: c.id, created_at: c.created_at, body: c.body, commit_id: c.commit_id, path: c.path, bot: isBot(c), source: "inline", user: c.user?.login || "" })),
  ];
  const checkRuns = [].concat(get(`repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`)).flatMap(p => p.check_runs || []);
  const open = get(`repos/${repo}/pulls?state=open&per_page=100`).filter(o => o.number !== pr.number);
  const others = open.map(o => ({ number: o.number, title: o.title, draft: o.draft, files: get(`repos/${repo}/pulls/${o.number}/files?per_page=100`) }));
  // 說明裡 Closes #N 的編號是否存在、是不是 PR（issues API 對 PR 也回資料，帶 pull_request 欄位）
  // 只有 404 才算不存在；403／429／5xx 或看不出狀態碼都算「查詢失敗」，不能說編號是虛構的
  const refs = closingRefs(pr.body).map(n => {
    try { const it = get(`repos/${repo}/issues/${n}`); return { number: n, exists: true, isPR: !!it?.pull_request }; }
    catch (e) { const code = httpStatus(e); return code === 404 ? { number: n, exists: false, isPR: false } : { number: n, exists: null, isPR: false, error: code || null }; }
  });
  // 版本號檢查（#312 PR F）：方案 A 只有改到四個版本檔之一才抓 base（main 的 version.json）與 head 四檔內容比對。
  // 只有 404 才算檔案不存在（交由 checkVersion 回報缺少）；403／429／5xx 等算「查詢失敗」，不誤報為檔案缺少。
  const version = { base: {}, head: {}, errors: [] };
  if (touchesVersionFiles(files)) {
    const baseRef = pr.base?.ref || "main", headRef = pr.head?.sha || pr.head?.ref || "HEAD";
    const readVerFile = (map, file, ref, target) => {
      try { map[file] = decodeContent(get(`repos/${repo}/contents/${file}?ref=${encodeURIComponent(ref)}`), get, repo); }
      catch (e) {
        const code = httpStatus(e);
        if (code === 404) map[file] = "";
        else version.errors.push({ file, target, error: code || null });
      }
    };
    readVerFile(version.base, "learner/version.json", baseRef, `main（${baseRef}）`);
    for (const f of VERSION_FILES) readVerFile(version.head, f, headRef, `head（${String(headRef).slice(0, 7)}）`);
  }
  // 審查後程式變動：最新審查不是針對目前 head 時，比對 base...審查 SHA 與 base...head 兩份 PR 改動。查詢失敗一律當無法判斷
  let rd = null;
  let target = null, trustError = null;
  try {
    const perms = new Map();
    const usable = comments.filter(c => isBoard(c) || parseAiComment(c.body)?.kind !== "審查" || trustedReviewer(c, { get, repo, perms }));
    target = lastReviewToCompare(usable, pr.head.sha);
  } catch (e) { trustError = e; }
  if (trustError) {
    const t = lastReviewToCompare(comments, pr.head.sha);
    const code = httpStatus(trustError);
    if (t) rd = { same: null, changed: [], reason: `查不到審查者權限${code ? `（HTTP ${code}）` : ""}`, sha: t.sha, from: t.from };
  } else if (target) {
    const baseRef = pr.base?.ref || "main";
    const cmp = sha => reviewCompare(get, repo, baseRef, sha);
    try { rd = { ...reviewDiff(cmp(target.sha), cmp(pr.head.sha)), sha: target.sha, from: target.from }; }
    catch (e) { const code = httpStatus(e); rd = { same: null, changed: [], reason: `比對查詢失敗${code ? `（HTTP ${code}）` : ""}，可能是審查的 SHA 已被強制推送蓋掉`, sha: target.sha, from: target.from }; }
  }
  return { pr, files, comments, checkRuns, others, refs, version, reviewDiff: rd };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const n = Number(process.argv[2]);
  if (!Number.isInteger(n) || n <= 0) { console.error("用法：node scripts/pr-brief.mjs <PR 編號>"); process.exit(2); }
  try { console.log(formatBrief(await collect(n))); }
  catch (e) { console.error(`讀不到 PR #${n}：${String(e.stderr || e.message || e).split("\n")[0]}`); process.exit(1); }
}
