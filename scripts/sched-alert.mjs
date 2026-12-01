// 排程失敗提醒（.github/workflows/sched-alert.yml 用）：資料排程或 main 的 CI 跑完時執行一次。
// 以前排程失敗（外部網站 403、逾時、GitHub 502…）沒有任何通知，要等畫面資料變舊才發現。
// 做法：讀這支 workflow 在 main 上最近幾次的結果（新到舊）→
//   最近一次失敗：沒有開著的提醒就開一則 Issue（標籤 sched-fail），已經有就原地更新內容（不另外留言，避免一直通知）；
//   最近一次成功：有開著的提醒就留言「已恢復」並關閉。
// 一支 workflow 只會有一則開著的提醒（用內文的記號 MARK 找）。只讀執行紀錄、開關 Issue；不重跑、不推送、不改程式。
// 本機也能跑（gh 要有 issues 寫入權限）：WF_NAME=fut-1m WF_ID=<id> node scripts/sched-alert.mjs --dry-run 只印出會做什麼。
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const REPO = process.env.GITHUB_REPOSITORY || "kevinlf2904/taiex-monitor-app";
export const LABEL = { name: "sched-fail", color: "b60205", description: "排程或 main 的 CI 失敗（sched-alert 自動開關）" };
export const MARK = name => `<!-- sched-alert:${name} -->`;
// 連續失敗幾次才開提醒（沒列的是 1 次）：盤中巡檢每 5 分鐘一次，偶爾一次連不上不必開。
// 通知量：每支 workflow 最多一則開著的提醒，再失敗只改內容；同一個上游故障讓多支排程同時失敗時會各開一則——
// 資料排程彼此獨立、各自要補跑，刻意不合併成一則（Codex 審查 #382 P2，選擇接受這個通知量）
export const THRESHOLD = { monitor: 3 };
const BAD = new Set(["failure", "timed_out", "startup_failure"]), GOOD = "success";

// 只算某種觸發方式的 workflow：probe-live 手動執行是除錯用（結果看 log），只有排程（正式站資料健檢）的成敗要開／關提醒
export const ONLY_EVENT = { "probe-live": "schedule" };
// 只看 main 上非 PR 觸發的執行；cancelled／skipped／neutral 不算成功也不算失敗
const relevant = (runs, name) => (runs || []).filter(r => r.head_branch === "main" && r.event !== "pull_request" && (!ONLY_EVENT[name] || r.event === ONLY_EVENT[name]) && (BAD.has(r.conclusion) || r.conclusion === GOOD));
// runs：新到舊。回傳最近一次的結果與連續失敗次數
export function summarize(runs, name) {
  const R = relevant(runs, name);
  let streak = 0; for (const r of R) { if (r.conclusion === GOOD) break; streak++; }
  return { latest: R[0] || null, streak, lastFail: R.find(r => BAD.has(r.conclusion)) || null };
}

// 要做什麼：open／update／close／none。以執行紀錄裡最近一次為準（比觸發這次的事件可靠：較舊的失敗晚到時不會重開）
export function plan({ latest, streak, threshold = 1, issue }) {
  if (!latest) return "none";
  if (latest.conclusion === GOOD) return issue ? "close" : "none";
  if (issue) return "update";
  return streak >= threshold ? "open" : "none";
}

// 寫進公開 Issue 前的第二層遮蔽（GitHub 已遮蔽 secrets，這裡再擋動態 token、網址查詢參數、授權標頭；Codex 審查 #382 P2）
// 只遮「敏感欄位的值」與已知憑證格式；一般英文字、非敏感網址參數（code=2330）、commit SHA 等診斷資訊保留（Codex 重審 #382 P2：遮太寬會看不出失敗原因）
const SECRET_KEYS = "api[_-]?key|apikey|key|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|client[_-]?secret|secret|password|passwd|pwd|private[_-]?key|session[_-]?id|token|sig|signature|auth|credential|credentials";
export const redact = s => String(s)
  // 敏感欄位：JSON、一般 key-value、網址參數都適用（{"api_key":"…"}、access_token=…、password: …、?token=…&code=2330 只遮 token）
  .replace(new RegExp(`(["']?\\b(?:${SECRET_KEYS})\\b["']?\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s,;&#}\\]]+)`, "gi"), (m, k, v) => k + (/^["']/.test(v) ? v[0] + "***" + v[0] : "***"))
  // 授權類標頭：Authorization: Bearer xxx、x-api-key: xxx、Cookie: …
  .replace(/\b(authorization|proxy-authorization|x-[a-z-]*(?:key|token)|cookie|set-cookie)\s*:\s*(?:(?:bearer|basic|token)\s+)?\S+/gi, "$1: ***")
  // Bearer／Basic 後面接憑證；「token」只在 key-value 時遮，避免把 token unavailable 之類的一般句子遮掉
  .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+\/=-]{8,}/gi, "$1 ***")
  // 已知憑證格式
  .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|xox[abp]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]{10,})\b/g, "***");
// 從 job 的 log 取錯誤摘要：##[error] 與含 Error 的行，最後 n 行、去掉時間戳、遮蔽憑證、每行最多 200 字
export function errorLines(log, n = 6) {
  const L = String(log || "").split(/\r?\n/).map(s => s.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s?/, ""))
    .filter(s => /##\[error\]|\bError\b|\bERR_|HTTP [45]\d\d/.test(s) && !/DeprecationWarning/.test(s));
  return L.slice(-n).map(s => redact(s).replace(/`{3,}/g, "'''").slice(0, 200));
}

export const taipei = iso => iso ? new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 16).replace("T", " ") : "?";

export function issueBody({ name, streak, run, failed = [], errors = [] }) {
  const steps = failed.length ? failed.map(f => `\`${f.job}\` → \`${f.step || "（沒有標出步驟）"}\``).join("、") : "（讀不到）";
  return [
    MARK(name),
    `**${name}** 在 main 上連續失敗 ${streak} 次。`,
    "",
    `- 最近一次失敗：[#${run.run_number}](${run.html_url})（台北 ${taipei(run.run_started_at || run.created_at)}，觸發方式 ${run.event}）`,
    `- 失敗的步驟：${steps}`,
    ...(errors.length ? ["- 錯誤摘要：", "", "```", ...errors, "```"] : []),
    "",
    "這支 workflow 下一次在 main 上成功時，這則會自動關閉。外部網站暫時錯誤（403、逾時、5xx）可以等下一次排程，或用 workflow_dispatch 手動重跑；連續失敗或程式錯誤請另開 PR 修正。",
    "",
    "---",
    "_sched-alert 自動產生（.github/workflows/sched-alert.yml、scripts/sched-alert.mjs）；再失敗時原地更新這段內容，只是提醒，不會重跑或改程式。_",
  ].join("\n");
}
export const closeBody = run => `已恢復：[#${run.run_number}](${run.html_url})（台北 ${taipei(run.run_started_at || run.created_at)}）成功，自動關閉。\n\n---\n_sched-alert 自動產生_`;

function ghCli(method, path, body) {
  const args = ["api", "-X", method, path];
  if (body) args.push("--input", "-");
  return execFileSync("gh", args, { encoding: "utf8", input: body ? JSON.stringify(body) : undefined, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 << 20 });
}

export async function main({ env = process.env, api = ghCli, dry = false, log = console.log } = {}) {
  const name = env.WF_NAME, id = env.WF_ID;
  if (!name || !/^\d+$/.test(String(id || ""))) throw new Error("需要 WF_NAME 與數字的 WF_ID");
  const J = (m, p, b) => { const t = api(m, p, b); return t ? JSON.parse(t) : null; };
  const runs = J("GET", `/repos/${REPO}/actions/workflows/${id}/runs?branch=main&status=completed&per_page=30`)?.workflow_runs || [];
  const S = summarize(runs, name);
  const open = J("GET", `/repos/${REPO}/issues?state=open&labels=${LABEL.name}&per_page=100`) || [];
  const issue = open.find(i => !i.pull_request && String(i.body || "").includes(MARK(name))) || null;
  const act = plan({ ...S, threshold: THRESHOLD[name] ?? 1, issue });
  log(`${name}：最近 ${S.latest?.conclusion ?? "沒有紀錄"}、連續失敗 ${S.streak} 次、提醒 ${issue ? "#" + issue.number : "沒有"} → ${act}`);
  if (act === "none") return act;
  if (act === "close") {
    if (dry) return act;
    J("POST", `/repos/${REPO}/issues/${issue.number}/comments`, { body: closeBody(S.latest) });
    J("PATCH", `/repos/${REPO}/issues/${issue.number}`, { state: "closed", state_reason: "completed" });
    return act;
  }
  // open／update：讀最近一次失敗的 job、步驟與錯誤摘要（讀不到就略過，不影響開提醒）
  const run = S.lastFail, failed = [], errors = [];
  try {
    const jobs = J("GET", `/repos/${REPO}/actions/runs/${run.id}/jobs?per_page=50`)?.jobs || [];
    for (const j of jobs.filter(j => BAD.has(j.conclusion)).slice(0, 3)) {
      failed.push({ job: j.name, step: (j.steps || []).find(s => BAD.has(s.conclusion))?.name });
      try { errors.push(...errorLines(api("GET", `/repos/${REPO}/actions/jobs/${j.id}/logs`))); } catch {}
    }
  } catch {}
  const body = issueBody({ name, streak: S.streak, run, failed, errors: errors.slice(-8) });
  if (dry) { log(body); return act; }
  if (act === "update") { J("PATCH", `/repos/${REPO}/issues/${issue.number}`, { body }); return act; }
  try { J("POST", `/repos/${REPO}/labels`, LABEL); } catch {} // 已經有這個標籤（422）就沿用
  J("POST", `/repos/${REPO}/issues`, { title: `排程失敗：${name}`, body, labels: [LABEL.name] });
  return act;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main({ dry: process.argv.includes("--dry-run") }).catch(e => { console.error(e.message); process.exit(1); });
}
