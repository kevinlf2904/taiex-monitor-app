// 審查收件匣：node scripts/pr-inbox.mjs [--pr N…] [--json] [--me "Claude Code"]
// 掃開著的 PR，只列出需要「我」（預設 Claude Code）動手的事；沒事就印「無待處理」。
// 用途：取代「長對話一直訂閱 PR 通知」——開工先跑這一行，或由 workflow 先跑它、有事才啟動 AI（省下沒事可做的叫醒）。
// 只讀不寫：用 gh CLI 呼叫 GitHub REST API（GET），不留言、不貼標籤。留言格式判斷沿用 scripts/pr-guard.mjs。
//
// 判斷規則（以最新 head SHA 為準）：
// - request：有「請求（… → 我）」，之後我沒有任何協作留言回覆（機器人帳號代我發的協作留言也算我的）
// - review：我是實作者（分支前綴，Claude Code 是 claude/），最新 head 上有別人的審查（結論不是「可以合併」或看不出結論），之後我沒有「處置（我）」
// - ci：我是實作者，最新 head 的 CI test 已結束且失敗
// - rereview：我不是實作者，但我審查過舊 SHA；最新 head 的 CI test 已通過，而我還沒審查最新 head
import { pathToFileURL } from "node:url";
import { parseAiComment, sameSha, ciStatus, isBoard } from "./pr-guard.mjs";
import { ghGet, isBot } from "./pr-brief.mjs";

const REPO = process.env.PR_BRIEF_REPO || "kevinlf2904/taiex-monitor-app";

// 工具名稱 → 它開發時用的分支前綴（AGENTS.md「工具分工」）
export const BRANCH_PREFIX = { "Claude Code": "claude/", "Codex": "codex/", "Gemini Antigravity": "gemini/", "Antigravity": "gemini/", "ChatGPT": "chatgpt/" };

const norm = s => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
export const isMe = (name, me) => !!name && norm(name) === norm(me);
const later = (a, b) => String(a || "") > String(b || "");

// 單一 PR 的待處理事項。comments：[{ id, created_at, body, bot, source, commit_id }]；checkRuns：GitHub check-runs
export function pendingFor({ pr, comments = [], checkRuns = [] }, me = "Claude Code") {
  const head = pr.head?.sha || "";
  const mine = (BRANCH_PREFIX[me] && String(pr.head?.ref || "").startsWith(BRANCH_PREFIX[me])) || false;
  // pr-guard 看板不算協作留言；其他機器人留言只要第一行是協作格式就算（自動審查 workflow 用機器人帳號留言），
  // Vercel 部署通知等不是協作格式，parseAiComment 自然略過。同一來源同一 id 只算一次
  const seen = new Set();
  const ai = [];
  for (const c of comments) {
    const key = `${c.source || "comment"}:${c.id}`;
    if (isBoard(c) || seen.has(key)) continue;
    seen.add(key);
    const p = parseAiComment(c.body);
    if (!p) continue;
    const sha = p.sha || c.commit_id || null;
    ai.push({ ...p, id: c.id, at: c.created_at || "", sha, latest: sameSha(sha, head) });
  }
  ai.sort((a, b) => a.at.localeCompare(b.at));
  const byMe = ai.filter(x => isMe(x.from, me));
  const lastMine = kinds => byMe.filter(x => !kinds || kinds.includes(x.kind)).reduce((t, x) => (later(x.at, t) ? x.at : t), "");
  const items = [];

  // 請求：之後我只要回過任何協作留言就算處理過（回覆內容由我自己判斷）
  const answered = lastMine();
  for (const r of ai.filter(x => x.kind === "請求" && isMe(x.to, me) && !isMe(x.from, me) && !later(answered, x.at))) {
    items.push({ type: "request", id: r.id, at: r.at, text: r.line });
  }

  const ci = head ? ciStatus(checkRuns, head) : { ok: false, text: "沒有 head SHA" };
  const ciDone = checkRuns.some(r => r.name === "test" && r.head_sha === head && r.status === "completed");

  if (mine) {
    const handled = lastMine(["處置"]);
    for (const r of ai.filter(x => x.kind === "審查" && !isMe(x.from, me) && x.latest && x.verdict !== "可以合併" && later(x.at, handled))) {
      items.push({ type: "review", id: r.id, at: r.at, text: r.line });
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

// 讀一個 PR 需要的資料（不讀其他 PR 的檔案清單，比 pr-brief 的 collect 省 API 呼叫）
export function collectLite(pr, get = ghGet, repo = REPO) {
  const n = pr.number;
  const comments = [
    ...get(`repos/${repo}/issues/${n}/comments?per_page=100`).map(c => ({ id: c.id, created_at: c.created_at, body: c.body, bot: isBot(c), source: "comment" })),
    ...get(`repos/${repo}/pulls/${n}/reviews?per_page=100`).map(r => ({ id: r.id, created_at: r.submitted_at, body: r.body, commit_id: r.commit_id, bot: isBot(r), source: "review" })),
    ...get(`repos/${repo}/pulls/${n}/comments?per_page=100`).map(c => ({ id: c.id, created_at: c.created_at, body: c.body, commit_id: c.commit_id, bot: isBot(c), source: "inline" })),
  ];
  const checkRuns = [].concat(get(`repos/${repo}/commits/${pr.head.sha}/check-runs?per_page=100`)).flatMap(p => p.check_runs || []);
  return { pr, comments, checkRuns };
}

// numbers：只看這些 PR（空陣列＝全部開著的）；單一 PR 讀取失敗不影響其他 PR，回報在 error
export function inbox({ numbers = [], me = "Claude Code", get = ghGet, repo = REPO } = {}) {
  const open = get(`repos/${repo}/pulls?state=open&per_page=100`);
  const list = numbers.length ? open.filter(p => numbers.includes(p.number)) : open;
  return list.map(pr => {
    const base = { number: pr.number, title: pr.title, head: pr.head?.sha, draft: !!pr.draft };
    try { return { ...base, items: pendingFor(collectLite(pr, get, repo), me) }; }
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
