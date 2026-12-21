// 排程資料改從 GitHub 讀（learner/datasrc.js）與 Vercel 略過只改資料的部署（scripts/vercel-ignore.mjs）：全部用假 fetch／假 git，不連外部網站
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { dataOnly, decide, errLine, fetchPlans, nonSite, previewDecide } from "../scripts/vercel-ignore.mjs";

const SRC = await readFile(new URL("../learner/datasrc.js", import.meta.url), "utf8");
const RAW = "https://raw.githubusercontent.com/kevinlf2904/taiex-monitor-app/main/learner/data/";
// 在假瀏覽器裡載入 datasrc.js；fetchImpl(url) 回假回應，calls 記下每次請求的網址
function load(href, fetchImpl) {
  const calls = [], loc = new URL(href);
  const ctx = { URL, location: loc, calls, fetch: async (u, init) => { calls.push(String(u)); return fetchImpl(String(u), init); } };
  ctx.self = ctx; vm.createContext(ctx); vm.runInContext(SRC, ctx);
  return ctx;
}
const res = (ok, body) => ({ ok, status: ok ? 200 : 404, json: async () => body });

test("datasrc：網站上（https）learner/data/ 改問 GitHub main，其他請求不動", () => {
  const c = load("https://kline-school.vercel.app/learner/watch.html", () => res(true, {}));
  assert.equal(c.dataSrc("data/market/breadth.json?t=1"), RAW + "market/breadth.json?t=1");
  assert.equal(c.dataSrc("/learner/data/f13.json"), RAW + "f13.json");
  assert.equal(c.dataSrc("/api/market"), null, "API 不改");
  assert.equal(c.dataSrc("version.json"), null, "其他靜態檔不改");
  assert.equal(c.dataSrc("https://example.com/learner/data/x.json"), null, "別的網站不改");
});

test("datasrc：本機與測試（http://localhost）照舊讀網站上的檔案", () => {
  for (const h of ["http://localhost:8080/learner/watch.html", "http://127.0.0.1:3000/learner/", "https://localhost/learner/"]) assert.equal(load(h, () => res(true, {})).dataSrc("data/f13.json"), null, h);
});

test("datasrc：先讀 GitHub；GitHub 404 或連不上時退回網站上的那份", async () => {
  const ok = load("https://kline-school.vercel.app/learner/", u => res(true, { from: u.startsWith(RAW) ? "github" : "site" }));
  assert.equal((await (await ok.fetch("data/f13.json")).json()).from, "github"); assert.deepEqual(ok.calls, [RAW + "f13.json"]);
  const miss = load("https://kline-school.vercel.app/learner/", u => res(!u.startsWith(RAW), { from: "site" }));
  assert.equal((await (await miss.fetch("data/new.json")).json()).from, "site"); assert.equal(miss.calls.length, 2, "GitHub 404 → 網站");
  const down = load("https://kline-school.vercel.app/learner/", u => { if (u.startsWith(RAW)) throw new TypeError("Failed to fetch"); return res(true, { from: "site" }); });
  assert.equal((await (await down.fetch("data/f13.json")).json()).from, "site", "GitHub 連不上 → 網站（離線時再由 sw.js 快取接手）");
  const api = load("https://kline-school.vercel.app/learner/", () => res(true, {}));
  await api.fetch("/api/market"); await api.fetch("data/f13.json", { method: "POST" }); assert.deepEqual(api.calls, ["/api/market", "data/f13.json"], "API 與非 GET 不改");
});

test("vercel-ignore：只改 learner/data/ 才略過部署；其他檔、判斷不了都照常部署", () => {
  assert.equal(dataOnly(["learner/data/a.json", "learner/data/market/b.json"]), true);
  assert.equal(dataOnly(["learner/data/a.json", "learner/watch.html"]), false);
  assert.equal(dataOnly(["learner/datasrc.js"]), false, "learner/datasrc.js 不是資料");
  assert.equal(dataOnly([]), false);
  const P = "9a8e4c241a57421078f2046c10a358825411e6c3";
  const git = out => a => { if (a[0] !== "diff") return ""; if (out instanceof Error) throw out; return out; };
  assert.equal(decide({ prev: P, git: git("learner/data/x.json\nlearner/data/y/z.json\n") }).skip, true);
  assert.equal(decide({ prev: P, git: git("learner/data/x.json\nscripts/macro.mjs\n") }).skip, false, "排程腳本改了要部署");
  assert.equal(decide({ prev: "", git: git("learner/data/x.json") }).skip, false, "沒有上次部署的 SHA");
  assert.equal(decide({ prev: "--upload-pack=x", git: git("learner/data/x.json") }).skip, false, "SHA 格式不對不交給 git");
  assert.equal(decide({ prev: P, git: git(new Error("bad object")) }).skip, false, "抓不到上次部署的提交");
  let n = 0; const deepen = a => { if (a[0] === "fetch") return ""; if (++n === 1) throw new Error("bad object"); return "learner/data/x.json"; };
  assert.equal(decide({ prev: P, git: deepen }).skip, true, "淺層 clone：抓到上次部署的提交後比得出來");
});

test("vercel-ignore：淺層 clone 依序從 origin、公開 GitHub、往前 200 個提交抓上次部署的提交", () => {
  const P = "9a8e4c241a57421078f2046c10a358825411e6c3";
  const env = { VERCEL_GIT_PROVIDER: "github", VERCEL_GIT_REPO_OWNER: "kevinlf2904", VERCEL_GIT_REPO_SLUG: "taiex-monitor-app" };
  assert.deepEqual(fetchPlans(P, env).map(a => a.slice(-2).join(" ")), [`origin ${P}`, `https://github.com/kevinlf2904/taiex-monitor-app.git ${P}`, "--quiet --deepen=200"]);
  assert.equal(fetchPlans(P, {}).length, 2, "不是 GitHub（或沒有 repo 資訊）就不試公開網址");
  assert.equal(fetchPlans(P, { ...env, VERCEL_GIT_REPO_SLUG: "a b;rm" }).length, 2, "repo 名稱怪異不組網址");
  // origin 抓失敗、公開 GitHub 抓得到：只抓那一個提交就能比
  const calls = []; let have = false;
  const g = a => {
    calls.push(a.join(" "));
    if (a[0] === "diff") { if (!have) throw new Error(`fatal: bad object ${P}`); return "learner/data/a.json\n"; }
    if (a.includes("origin")) throw Object.assign(new Error("x"), { stderr: "fatal: could not read Username for 'https://github.com': terminal prompts disabled\n" });
    have = true; return "";
  };
  const r = decide({ prev: P, head: "HEAD", env, git: g });
  assert.equal(r.skip, true, r.why);
  assert.equal(calls.filter(c => c.includes("--deepen")).length, 0, "抓到了就不再往前抓 200 個");
  // 全部失敗：照常部署，原因寫進紀錄，網址遮掉
  const all = decide({ prev: P, env, git: a => { throw Object.assign(new Error("x"), { stderr: "fatal: unable to access 'https://x-access-token:abc@github.com/o/r.git/': 403\n" }); } });
  assert.equal(all.skip, false);
  assert.match(all.why, /從 origin 抓.*從 GitHub 抓.*往前抓 200 個/);
  assert.doesNotMatch(all.why, /abc|x-access-token/, "遠端網址可能帶權杖，不能寫進紀錄");
  assert.equal(errLine(""), "未知錯誤");
  assert.equal(errLine({ stderr: "\nfatal: bad object x\nmore" }), "fatal: bad object x", "只留第一行非空白");
});


test("vercel-ignore：PR 預覽只改不影響網站的檔案才略過；網站檔、判斷不了、非預覽都照常部署", () => {
  assert.equal(nonSite(["scripts/a.mjs", ".github/workflows/x.yml", "docs/a.md", "tests/a.test.mjs", ".agent/rules/klinelab.md", "AGENTS.md", "learner/data/x.json"]), true);
  for (const f of ["learner/watch.html", "learner/README.md", "api/_lib/quote.js", "vercel.json", "package.json", "package-lock.json", "docs.html", "learner/datasrc.js"]) assert.equal(nonSite(["docs/a.md", f]), false, f);
  assert.equal(nonSite([]), false, "沒有差異交給 Vercel");
  const B = "a".repeat(40), env = { VERCEL_ENV: "preview", VERCEL_GIT_PROVIDER: "github", VERCEL_GIT_REPO_OWNER: "kevinlf2904", VERCEL_GIT_REPO_SLUG: "taiex-monitor-app" };
  const calls = [];
  const M = "b".repeat(40), g = files => a => { calls.push(a.join(" ")); if (a[0] === "rev-parse") return M + "\n"; if (a[0] === "merge-base") { assert.deepEqual(a, ["merge-base", M, "HEAD"], "用先記下的 main，不用被 --deepen 改寫的 FETCH_HEAD"); return B + "\n"; } if (a[0] === "diff") { assert.deepEqual(a, ["diff", "--name-only", B, "HEAD"], "三點差異：從共同祖先比"); return files; } return ""; };
  assert.equal(previewDecide({ head: "HEAD", env, git: g("scripts/x.mjs\nAGENTS.md\n") }).skip, true);
  assert.ok(calls.some(c => c === "fetch --quiet --no-tags --depth=200 origin main"), "先抓 main");
  assert.equal(previewDecide({ head: "HEAD", env, git: g("scripts/x.mjs\nlearner/watch.html\n") }).skip, false, "改到網站要建預覽");
  assert.equal(previewDecide({ head: "HEAD", env: { ...env, VERCEL_ENV: "production" }, git: g("docs/a.md") }).skip, false, "正式站不適用");
  assert.equal(previewDecide({ head: "HEAD", env: {}, git: g("docs/a.md") }).skip, false, "沒有 VERCEL_ENV 不適用");
  // origin 抓不到改用公開 GitHub；都失敗照常部署，網址不寫進紀錄
  const viaGh = a => { if (a.includes("origin")) throw new Error("x"); if (a[0] === "rev-parse") return M; if (a[0] === "merge-base") return B; if (a[0] === "diff") return "docs/a.md"; return ""; };
  assert.equal(previewDecide({ head: "HEAD", env, git: viaGh }).skip, true);
  const fail = previewDecide({ head: "HEAD", env, git: () => { throw Object.assign(new Error("x"), { stderr: "fatal: unable to access 'https://x-access-token:abc@github.com/o/r.git/': 403\n" }); } });
  assert.equal(fail.skip, false); assert.doesNotMatch(fail.why, /abc|x-access-token/);
  assert.equal(previewDecide({ head: "HEAD", env, git: a => a[0] === "rev-parse" ? M : "" }).skip, false, "找不到共同祖先照常部署");
  assert.equal(previewDecide({ head: "HEAD", env, git: () => "" }).skip, false, "讀不到 main 照常部署");
});


const MARKET_CENTER_SRC = await readFile(new URL("../learner/market-center.js", import.meta.url), "utf8");
test("今日市場決策中心：五工作區定義穩定，無效工作區回到總覽", () => {
  const window = {};
  vm.runInNewContext(MARKET_CENTER_SRC, { window });
  const api = window.KLMarketCenter;
  assert.ok(api, "模組應在 window 暴露整合 API");
  assert.deepEqual(Array.from(api.workspaces, x => x.id), ["overview", "capital", "global", "research", "technical"]);
  assert.equal(api.normalizeWorkspace("capital"), "capital");
  assert.equal(api.normalizeWorkspace("unknown"), "overview");
  const W = {};
  const state = api.ensureState(W);
  assert.equal(state.workspace, "overview");
  assert.equal(state.selectedSector, null);
  assert.equal(state.selectedStock, null);
  assert.equal(state.analysisDate, null);
  assert.equal(api.ensureState(W), state, "重複初始化應沿用同一份執行期狀態");
  W.marketCenter.workspace = "not-a-workspace";
  assert.equal(api.ensureState(W).workspace, "overview");
  assert.equal(W.store, undefined, "整合狀態不得自行寫入既有使用者儲存層");
});

// GitHub Pages 備援站（learner/datasrc.js、docs/backup-pages.md）：子路徑改寫、isBackupHost、/api 短路、載入 backup.js
// opt.top：iframe 時最上層視窗的網址；opt.doc：要不要給假 document（記下插入的 script）
function loadB(href, fetchImpl = () => res(true, {}), { top = null, doc = true, extra = {} } = {}) {
  const calls = [], scripts = [], ev = {}, loc = new URL(href);
  const ctx = { URL, URLSearchParams, Response, Request, location: loc, calls, scripts, ev, fetch: async (u, init) => { calls.push(String(u?.url ?? u)); return fetchImpl(String(u?.url ?? u), init); },
    addEventListener: (t, f) => { ev[t] = f; }, ...extra };
  if (doc) ctx.document = { currentScript: { src: new URL("datasrc.js", loc).href }, createElement: () => ({}), head: { appendChild: s => scripts.push(s) } };
  ctx.self = ctx; ctx.top = top ? { location: new URL(top) } : ctx; vm.createContext(ctx); vm.runInContext(SRC, ctx);
  return ctx;
}
const GH = "https://kevinlf2904.github.io/taiex-monitor-app/learner/";

test("datasrc 備援站：Pages 子路徑的 learner/data/ 也改寫到 GitHub main；不像資料路徑的不改", () => {
  const c = loadB(GH + "watch.html");
  assert.equal(c.dataSrc("https://kevinlf2904.github.io/taiex-monitor-app/learner/data/market/after.json?x=1"), RAW + "market/after.json?x=1");
  assert.equal(c.dataSrc("data/f13.json"), RAW + "f13.json", "相對路徑");
  const v = loadB("https://kline-school.vercel.app/learner/");
  assert.equal(v.dataSrc("https://kline-school.vercel.app/learner/data/a.json"), RAW + "a.json", "正式站不變");
  for (const u of ["/learner/datax/a.json", "/learner/data", "https://example.com/taiex-monitor-app/learner/data/a.json"]) assert.equal(c.dataSrc(u), null, u);
  assert.equal(loadB("http://localhost:8080/learner/?backup=1").dataSrc("http://localhost:8080/learner/data/a.json"), null, "本機（含 backup=1）照舊讀本機");
});

test("datasrc 備援站：isBackupHost 只認 *.github.io 與本機 ?backup=1", () => {
  const { isBackupHost } = loadB(GH);
  const t = h => isBackupHost(new URL(h));
  assert.equal(t("https://kevinlf2904.github.io/taiex-monitor-app/learner/"), true);
  for (const h of ["https://kline-school.vercel.app/learner/", "https://klinelab-minj3.vercel.app/learner/", "https://kline-school.vercel.app/learner/?backup=1", "https://github.io.evil.example/learner/", "http://localhost:8080/learner/", "http://localhost:8080/learner/?backup=0"]) assert.equal(t(h), false, h);
  for (const h of ["http://localhost:8080/learner/?backup=1", "http://127.0.0.1:3000/learner/watch.html?x=1&backup=1", "http://[::1]:8080/learner/?backup=1"]) assert.equal(t(h), true, h);
  assert.equal(isBackupHost(null), false, "壞掉的輸入回 false");
});

test("datasrc 備援站：/api/*（GET、POST、子路徑、Request 物件）回本機 404 text/plain，假 fetch 一次都沒被呼叫", async () => {
  for (const href of [GH + "watch.html", "http://localhost:8080/learner/watch.html?backup=1"]) {
    const c = loadB(href);
    const rs = [await c.fetch("/api/quote?codes=2330"), await c.fetch("/api/sync", { method: "POST", body: "{}" }), await c.fetch("/taiex-monitor-app/api/chat"), await c.fetch(new Request(new URL("/api/kline?code=2330", href)))];
    for (const r of rs) {
      assert.equal(r.status, 404); assert.match(r.headers.get("content-type"), /^text\/plain/); assert.equal(r.headers.get("cache-control"), "no-store");
      const t = await r.text(); assert.throws(() => JSON.parse(t), "要是非 JSON，既有程式才會進入「沒有資料服務」");
    }
    assert.deepEqual(c.calls, [], href);
  }
});

test("datasrc 備援站：資料仍讀 GitHub，GitHub 失敗退回同源那份；Request 物件也改寫", async () => {
  const ok = loadB(GH + "watch.html", u => res(true, { from: u.startsWith(RAW) ? "github" : "site" }));
  assert.equal((await (await ok.fetch("data/f13.json")).json()).from, "github");
  await ok.fetch(new Request(GH + "data/macro.json"));
  assert.deepEqual(ok.calls, [RAW + "f13.json", RAW + "macro.json"]);
  const miss = loadB(GH, u => res(!u.startsWith(RAW), { from: "site" }));
  assert.equal((await (await miss.fetch("data/new.json")).json()).from, "site");
  assert.deepEqual(miss.calls, [RAW + "new.json", "data/new.json"]);
});

test("datasrc 備援站：正式站與本機（沒帶 backup=1）的 /api/* 照常交給原本的 fetch", async () => {
  for (const href of ["https://kline-school.vercel.app/learner/watch.html", "https://kline-school.vercel.app/learner/watch.html?backup=1", "http://localhost:8080/learner/watch.html"]) {
    const c = loadB(href);
    await c.fetch("/api/quote?codes=2330"); await c.fetch("/api/sync", { method: "POST" });
    assert.deepEqual(c.calls, ["/api/quote?codes=2330", "/api/sync"], href);
    assert.equal(c.ev.DOMContentLoaded, undefined, "不載 backup.js");
  }
});

test("datasrc 備援站：最上層視窗插入一支 backup.js；iframe 不插入但照樣短路 /api；非備援站不插入", async () => {
  const c = loadB(GH + "index.html");
  c.ev.DOMContentLoaded();
  assert.equal(c.scripts.length, 1); assert.equal(c.scripts[0].src, GH + "backup.js"); assert.equal(c.scripts[0].defer, true);
  const f = loadB(GH + "watch.html?embed=1", undefined, { top: GH + "index.html" });
  assert.equal(f.ev.DOMContentLoaded, undefined, "iframe 不顯示提示條");
  // 本機測試：iframe 網址沒帶 backup=1，最上層帶了就跟著算備援站
  const lf = loadB("http://localhost:8080/learner/watch.html?embed=1", undefined, { top: "http://localhost:8080/learner/index.html?backup=1" });
  await lf.fetch("/api/quote"); assert.deepEqual(lf.calls, []);
  const ln = loadB("http://localhost:8080/learner/watch.html?embed=1", undefined, { top: "http://localhost:8080/learner/index.html" });
  await ln.fetch("/api/quote"); assert.deepEqual(ln.calls, ["/api/quote"], "最上層不是備援站就照常");
  assert.equal(loadB("https://kline-school.vercel.app/learner/").ev.DOMContentLoaded, undefined);
  assert.doesNotThrow(() => loadB(GH, undefined, { doc: false }), "沒有 document（例如 worker）也不會壞");
});

// 備援站旗標 self.__klIsBackup：各 loader（sigstudy.js、fundx.js、earn.js）只讀這個布林值判斷「W.off 是假 404 造成的、靜態檔照讀」
test("datasrc 備援站旗標：__klIsBackup 只在 github.io 與本機 ?backup=1 為 true，iframe 跟著最上層，正式站一律 false", () => {
  for (const h of [GH + "watch.html", GH + "index.html", "http://localhost:8080/learner/watch.html?backup=1", "http://127.0.0.1:3000/learner/watch.html?backup=1"]) assert.equal(loadB(h).__klIsBackup, true, h);
  for (const h of ["https://taiex-monitor-app.vercel.app/learner/watch.html?backup=1", "https://taiex-monitor-app-git-x-kevinlf2904.vercel.app/learner/watch.html", "https://kline-school.vercel.app/learner/watch.html", "http://localhost:8080/learner/watch.html", "http://localhost:8080/learner/watch.html?backup=0"]) assert.equal(loadB(h).__klIsBackup, false, h);
  assert.equal(loadB("http://localhost:8080/learner/watch.html?embed=1", undefined, { top: "http://localhost:8080/learner/index.html?backup=1" }).__klIsBackup, true, "iframe：最上層帶 backup=1");
  assert.equal(loadB("http://localhost:8080/learner/watch.html?embed=1", undefined, { top: "http://localhost:8080/learner/index.html" }).__klIsBackup, false, "iframe：最上層沒帶");
  assert.equal(loadB(GH + "watch.html?embed=1", undefined, { top: GH + "index.html" }).__klIsBackup, true, "github.io 的 iframe");
  for (const v of [true, false]) assert.equal(typeof loadB(v ? GH : "https://kline-school.vercel.app/learner/").__klIsBackup, "boolean", "一定是布林值，loader 用 === true 判斷");
});

test("datasrc 備援站旗標：不支援 fetch 的環境不設旗標；頁面上有 #klBackup 元素（named access）也不會被誤判", () => {
  const nf = { URL, URLSearchParams, location: new URL(GH) }; nf.self = nf; vm.createContext(nf); vm.runInContext(SRC, nf);
  assert.equal(nf.__klIsBackup, undefined, "沒有 fetch：不 patch，也不設旗標（=== true 判斷為 false）");
  const el = { id: "klBackup", tagName: "DIV" }; // 模擬 window.klBackup 指向 backup.js 插入的提示條元素
  const v = loadB("https://kline-school.vercel.app/learner/watch.html", undefined, { extra: { klBackup: el } });
  assert.equal(v.__klIsBackup, false, "旗標名稱不能和元素 id 撞名");
  assert.doesNotMatch(SRC, /self\.klBackup\b/, "不得用 self.klBackup 當旗標");
});
