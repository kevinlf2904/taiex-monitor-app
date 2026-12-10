// 審查收件匣：node scripts/pr-inbox.mjs [--pr N…] [--json] [--me "Claude Code"]
// 掃開著的 PR，只列出需要「我」（預設 Claude Code）動手的事；沒事就印「無待處理」。
// 用途：取代「長對話一直訂閱 PR 通知」——開工先跑這一行，或由 workflow 先跑它、有事才啟動 AI（省下沒事可做的叫醒）。
// 只讀不寫：用 gh CLI 呼叫 GitHub REST API（GET），不留言、不貼標籤。留言格式判斷沿用 scripts/pr-guard.mjs。
//
// 判斷規則（以最新 head SHA 為準）：
// - request：有「請求（… → 我）」，之後我沒有任何協作留言回覆（機器人帳號代我發的協作留言也算我的）。
//   一則回覆只抵一個請求（依時間先後配對），兩個請求只回一次時另一個仍列出——寧可多列，不漏接
// - review：我是實作者（本 repo 的分支、前綴相符，Claude Code 是 claude/、Orca 是 orca/；fork 的同名分支不算），最新 head 上有別人的審查
//   （結論不是「可以合併」或看不出結論），之後我沒有「處置（我）」。審查沒附 SHA、也沒有 commit_id 時無法核對，照樣列出請人工確認
// - ci：我是實作者，最新 head 最新一次 CI test 已結束且失敗（較早失敗、重跑進行中不算）
// 留言者身分（芙莉蓮審查 P2）：所有 AI 共用同一個 GitHub 帳號，留言第一行的工具名稱無法用帳號驗證；
//   能做的是只採信「有寫入權限的帳號」與本 repo 的 workflow 機器人（github-actions[bot]）留的協作留言，
//   沒有寫入權限的人照格式寫「審查（Claude Code）：… 可以合併」也不算。權限 API 對非協作者回 404，當成沒有權限
//   （否則任何訪客留一則協作格式留言就能讓整個 PR 讀取失敗，Codex 審查 P2）；403／429／5xx 等查詢失敗才讓整個 PR 回報讀取失敗（請人工確認）。
// 時間相同時：同一來源（留言／review／行內）依 id 先後；不同來源無法確定先後，一律往「多列」的方向判斷：
//   同秒跨來源的回覆不算回覆了請求（請求照列並註明請人工確認），同秒跨來源的審查算在處置之後（審查照列）
// - rereview：我不是實作者，但我審查過舊 SHA；最新 head 的 CI test 已通過，而我還沒審查最新 head
import { pathToFileURL } from "node:url";
import { parseAiComment, sameSha, ciStatus, isBoard, httpStatus } from "./pr-guard.mjs";
import { ghGet, isBot } from "./pr-brief.mjs";

const REPO = process.env.PR_BRIEF_REPO || "kevinlf2904/taiex-monitor-app";

// 工具名稱 → 它開發時用的分支前綴（AGENTS.md「工具分工」）
// Orca 派工的分支是 orca/<模型 ID>/<主題>，不論模型（orca/claude-…、orca/gpt-…、orca/codex…）一律歸 Orca，不算 Claude Code 自己的 PR
// （owner 要把 Orca 開的 PR 和自己用 Claude Code 開的 PR 分開）；Orca 的待處置用 --me Orca 查。
// Claude Code 的前綴要與 .github/workflows/claude-review.yml gate 的 startsWith 排除條件一致（測試會比對）
export const BRANCH_PREFIX = { "Claude Code": ["claude/"], "Orca": ["orca/"], "Codex": ["codex/"], "Gemini Antigravity": ["gemini/"], "Antigravity": ["gemini/"], "ChatGPT": ["chatgpt/"] };

const norm = s => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
export const isMe = (name, me) => !!name && norm(name) === norm(me);
// 名稱不分大小寫與空白（--me "claude code" 也認得 claude/ 分支）；不認得的工具回空陣列
export const prefixesOf = me => Object.entries(BRANCH_PREFIX).find(([k]) => norm(k) === norm(me))?.[1] || [];
// 相容舊介面：只回第一個前綴
export const prefixOf = me => prefixesOf(me)[0] || "";
// b 是否在 a 之後：先比時間；同秒同來源比 id；同秒不同來源無法確定，回傳 tie（呼叫端依「寧可多列」決定）
export const after = (b, a, tie = true) => {
  if (!a) return !!b;
  if (!b) return false;
  if (b.at !== a.at) return String(b.at) > String(a.at);
  if (b.source === a.source) return Number(b.id) > Number(a.id);
  return tie;
};
const ambiguous = (b, a) => !!a && !!b && b.at === a.at && b.source !== a.source;

// 單一 PR 的待處理事項。comments：[{ id, created_at, body, bot, source, commit_id }]；checkRuns：GitHub check-runs
export function pendingFor({ pr, comments = [], checkRuns = [] }, me = "Claude Code") {
  const head = pr.head?.sha || "";
  const prefixes = prefixesOf(me);
  // 分支名稱誰都能取：fork 開的 claude/… 分支不算我的 PR（head 與 base 要是同一個 repo）
  const sameRepo = !!pr.head?.repo?.full_name && pr.head.repo.full_name === pr.base?.repo?.full_name;
  // 不分大小寫：與 workflow 運算式的 startsWith（GitHub 不分大小寫）一致
  const ref = String(pr.head?.ref || "").toLowerCase();
  const mine = sameRepo && prefixes.some(p => ref.startsWith(p));
  // pr-guard 看板不算協作留言；其他機器人留言只要第一行是協作格式就算（自動審查 workflow 用機器人帳號留言），
  // Vercel 部署通知等不是協作格式，parseAiComment 自然略過。同一來源同一 id 只算一次
  const seen = new Set();
  const ai = [];
  for (const c of comments) {
    const key = `${c.source || "comment"}:${c.id}`;
    if (isBoard(c) || seen.has(key) || c.trusted === false) continue;
    seen.add(key);
    const p = parseAiComment(c.body);
    if (!p) continue;
    const sha = p.sha || c.commit_id || null;
    ai.push({ ...p, id: c.id, at: c.created_at || "", source: c.source || "comment", user: c.user || "", sha, latest: sameSha(sha, head) });
  }
  ai.sort((a, b) => (after(a, b, false) ? 1 : after(b, a, false) ? -1 : 0));
  const byMe = ai.filter(x => isMe(x.from, me));
  const lastMine = kinds => byMe.filter(x => !kinds || kinds.includes(x.kind)).reduce((t, x) => (after(x, t) ? x : t), null);
  const items = [];

  // 請求：依時間先後，每個請求配對它之後、還沒被用掉的第一則我的協作留言（回覆內容由我自己判斷）
  const used = new Set();
  for (const r of ai.filter(x => x.kind === "請求" && isMe(x.to, me) && !isMe(x.from, me))) {
    const reply = byMe.find(x => !used.has(x) && after(x, r, false));
    if (reply) { used.add(reply); continue; }
    const tied = byMe.some(x => !used.has(x) && ambiguous(x, r));
    items.push({ type: "request", id: r.id, at: r.at, user: r.user, text: tied ? `${r.line}（我有同秒、不同來源的留言，無法確定是否已回覆，請人工確認）` : r.line });
  }

  const ci = head ? ciStatus(checkRuns, head) : { ok: false, text: "沒有 head SHA" };
  // 只看最新一次 test（與 ciStatus 同樣挑最新）：它已結束且不是 success 才算失敗；較早失敗、重跑進行中不算
  const latestRun = checkRuns.filter(r => r.name === "test" && r.head_sha === head)
    .sort((x, y) => String(y.started_at).localeCompare(String(x.started_at)) || (y.id || 0) - (x.id || 0))[0];
  const ciDone = latestRun?.status === "completed";

  if (mine) {
    const handled = lastMine(["處置"]);
    for (const r of ai.filter(x => x.kind === "審查" && !isMe(x.from, me) && (x.latest || !x.sha) && x.verdict !== "可以合併" && after(x, handled))) {
      items.push({ type: "review", id: r.id, at: r.at, text: r.sha ? r.line : `${r.line}（未附 SHA，請人工確認是否針對最新 head）` });
    }
    if (ciDone && !ci.ok) items.push({ type: "ci", text: `CI ${ci.text}（${head.slice(0, 7)}）`, url: ci.url });
  } else {
    const reviewed = byMe.filter(x => x.kind === "審查");
    if (reviewed.length && !reviewed.some(x => x.latest) && ci.ok) {
      items.push({ type: "rereview", text: `新的 head ${head.slice(0, 7)} CI 已通過，我上次審查的是 ${String(reviewed[reviewed.length - 1].sha || "未附 SHA").slice(0, 7)}` });
    }
  }
  return items;
}

const LABEL = { request: "未回覆的請求", review: "審查待處置", ci: "CI 失敗", rereview: "新 head 待重審" };

export function formatInbox(results, me = "Claude Code") {
  const withItems = results.filter(r => r.items.length || r.error);
  if (!withItems.length) return `收件匣（${me}）：無待處理（掃了 ${results.length} 個開著的 PR）`;
  const lines = [`收件匣（${me}）：${withItems.length} 個 PR 有事`];
  for (const r of withItems) {
    lines.push(`#${r.number} ${r.title}｜head ${String(r.head || "").slice(0, 7)}`);
    if (r.error) lines.push(`  - 讀取失敗：${r.error}（請手動確認這個 PR）`);
    for (const it of r.items) lines.push(`  - ${LABEL[it.type]}：${it.text}${it.url ? `（${it.url}）` : ""}`);
  }
  return lines.join("\n");
}

export const TRUSTED_BOTS = ["github-actions[bot]"];
const WRITE = ["admin", "maintain", "write"];
// 留言者是否可信：workflow 機器人，或有寫入權限的帳號（perms 快取同一人的查詢結果；查詢失敗直接丟錯）
export function trustedAuthor(c, { get = ghGet, repo = REPO, perms = new Map() } = {}) {
  const login = c.user || "";
  if (c.bot) return TRUSTED_BOTS.includes(login);
  if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) return false;
  if (!perms.has(login)) {
    let res;
    try { res = get(`repos/${repo}/collaborators/${login}/permission`); }
    catch (e) { if (httpStatus(e) === 404) { perms.set(login, false); return false; } throw e; }
    const p = Array.isArray(res) ? res[0] : res;
    perms.set(login, WRITE.includes(p?.permission) || WRITE.includes(p?.role_name));
  }
  return perms.get(login);
}

// 讀一個 PR 需要的資料（不讀其他 PR 的檔案清單，比 pr-brief 的 collect 省 API 呼叫）
// 只有第一行是協作格式的留言才查留言者權限（Vercel 通知等不查，省 API 呼叫）
export function collectLite(pr, get = ghGet, repo = REPO, perms = new Map()) {
  const n = pr.number;
  const raw = [
    ...get(`repos/${repo}/issues/${n}/comments?per_page=100`).map(c => ({ id: c.id, created_at: c.created_at, body: c.body, bot: isBot(c), source: "comment", user: c.user?.login || "" })),
    ...get(`repos/${repo}/pulls/${n}/reviews?per_page=100`).map(r => ({ id: r.id, created_at: r.submitted_at, body: r.body, commit_id: r.commit_id, bot: isBot(r), source: "review", user: r.user?.login || "" })),
    ...get(`repos/${repo}/pulls/${n}/comments?per_page=100`).map(c => ({ id: c.id, created_at: c.created_at, body: c.body, commit_id: c.commit_id, bot: isBot(c), source: "inline", user: c.user?.login || "" })),
  ];
  const comments = raw.map(c => (parseAiComment(c.body) && !isBoard(c) ? { ...c, trusted: trustedAuthor(c, { get, repo, perms }) } : c));
  const checkRuns = [].concat(get(`repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`)).flatMap(p => p.check_runs || []);
  return { pr, comments, checkRuns };
}

// numbers：只看這些 PR（空陣列＝全部開著的）；單一 PR 讀取失敗不影響其他 PR，回報在 error
export function inbox({ numbers = [], me = "Claude Code", get = ghGet, repo = REPO } = {}) {
  const open = get(`repos/${repo}/pulls?state=open&per_page=100`);
  const list = numbers.length ? open.filter(p => numbers.includes(p.number)) : open;
  const perms = new Map();
  return list.map(pr => {
    // fork：head 不在本 repo（或已刪除）。自動審查不處理 fork 的 PR
    const base = { number: pr.number, title: pr.title, head: pr.head?.sha, draft: !!pr.draft, fork: !pr.head?.repo?.full_name || pr.head.repo.full_name !== pr.base?.repo?.full_name };
    try { return { ...base, items: pendingFor(collectLite(pr, get, repo, perms), me) }; }
    catch (e) { return { ...base, items: [], error: String(e?.stderr || e?.message || e).split("\n")[0] }; }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const args = process.argv.slice(2);
  const numbers = [];
  let me = "Claude Code", json = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--json") json = true;
    else if (args[i] === "--me") me = args[++i] || me;
    else if (args[i] === "--pr") { while (/^\d+$/.test(args[i + 1] || "")) numbers.push(Number(args[++i])); }
    else { console.error(`不認得的參數：${args[i]}\n用法：node scripts/pr-inbox.mjs [--pr N…] [--json] [--me "Claude Code"]`); process.exit(2); }
  }
  try {
    const results = inbox({ numbers, me });
    if (json) console.log(JSON.stringify({ me, pending: results.some(r => r.items.length || r.error), prs: results }, null, 2));
    else console.log(formatInbox(results, me));
  } catch (e) {
    console.error(`收件匣讀取失敗：${String(e?.stderr || e?.message || e).split("\n")[0]}`);
    process.exit(1);
  }
}
