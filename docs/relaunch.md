# 正式站重新上線手冊

給 owner 照著做的操作手冊：Vercel 停權後怎麼重新上線、怎麼調慢或停詢、每天記什麼用量、什麼時候退回、資料檔壞了怎麼還原。

- 查證日期：2026-12-23。程式行號以提交 [`f8ac3aed`](https://github.com/kevinlf2904/taiex-monitor-app/tree/f8ac3aed) 為準，之後改過程式就要重新核對。
- 本文件不代表授權。合併、部署、改 Vercel 設定、改 `learner/data/poll-policy.json`，每次仍要 owner 核准（`AGENTS.md`「核心限制」）。
- 標記：**【Owner 操作】** 只能由 owner 親自做；**【Owner 核准】** 核准後可交給 BOT；**【BOT】** 唯讀檢查，可直接交辦。
- 命令在 repo 根目錄執行，PowerShell 7 與 Git Bash 都適用。

## 先看這三件事

1. **等待期滿不會自動恢復。** Vercel 官方文件寫明，被暫停的 Hobby 團隊在期滿後不會自己恢復，要主動處理（[Functions 用量說明](https://vercel.com/docs/functions/usage-and-pricing)、[DEPLOYMENT_PAUSED](https://vercel.com/docs/errors/deployment_paused)）。確切恢復日期與後台操作方式**待確認**。
2. **一恢復就要部署最新 main。** 線上最後成功的正式版是 #508（`e49be1b9`），裡面沒有閒置停詢、舊分頁門檻，也不會讀停詢政策。沒重新部署前，改 `poll-policy.json` 對它完全無效。
3. **目前用 PR 改停詢政策，CI 一定失敗。** `tests/cpu-polling.test.mjs:1091` 規定 `poll-policy.json` 必須是 `{}`。要先用另一個 PR 處理這項測試，慢速開站與停詢才能照正常流程合併（見第 2 節「先決條件」）。

## 現況

| 事實 | 來源 |
|---|---|
| 正式站首頁、`/learner/`、`/learner/version.json` 都回 402 `DEPLOYMENT_DISABLED` | 2026-12-23 實測 |
| Vercel 專案 `klinelab` 與網域 `kline-school.vercel.app` 都還在，團隊是 Hobby 方案 | 2026-12-23 以 Vercel 唯讀查詢確認 |
| 最後成功的正式部署是 `e49be1b9`（#508，2026-12-11），版本 `2026.12.10-309`；之後沒有成功的正式部署 | Vercel 部署清單、`git show e49be1b9:learner/version.json` |
| 停權原因是 Fluid Active CPU 的 30 天用量達 103% | [#508](https://github.com/kevinlf2904/taiex-monitor-app/pull/508) 說明 |
| 停用期間的替代站是 GitHub Pages 備援站，2026-12-23 可開啟（200） | [`docs/backup-pages.md`](backup-pages.md)、實測 |
| 排程健檢 `probe-live` 目前是手動停用狀態 | `gh workflow list --all` |
| 恢復後必須重新部署 | COO 轉述。官方文件對「手動暫停」寫的是恢復後不必重新部署，但本站是用量停權，且線上是舊版，所以仍要部署 |

## 1. 重新上線清單

### 1-1 恢復前

- [ ] **【Owner 操作】** 看 Vercel 寄來的停權信，並到 Vercel 後台確認停權原因、何時能恢復、要按什麼或要不要聯絡 [Support](https://vercel.com/help)。把答案填回本文件「待確認」。
- [ ] **【Owner 核准】** 開一則用量紀錄 Issue（第 3 節）。
- [ ] **【Owner 操作】** 後台選團隊 → **Usage**，記下恢復前第 3 節表格的四項用量（Active CPU、Function Invocations、Provisioned Memory、CDN Requests），貼成該 Issue 的第一則紀錄，當作比較基準。
- [ ] **【Owner 核准】** 處理第 2 節「先決條件」的測試，並合併。
- [ ] **【Owner 核准】** 決定開站時的速度，先把停詢政策合併進 main。建議值是 `minLiveMs: 30000`（30 秒）。政策要在部署**之前**就位，新版一打開就會讀到。
- [ ] **【BOT】** 確認 main 最新一個**會觸發 CI 的提交**，`test` 是 completed、success：
  ```bash
  git fetch origin main
  git log -1 --first-parent --format="%H %s" origin/main -- "learner/*.js" "learner/*.html" "learner/*.css" api scripts tests .github/workflows vercel.json package.json package-lock.json
  gh api "repos/kevinlf2904/taiex-monitor-app/commits/<上一行的 SHA>/check-runs?check_name=test" --jq ".check_runs[] | [.head_sha, .status, .conclusion] | @tsv"
  ```
  不能直接查 main 最新的提交：它多半是排程資料提交，帶 `[skip ci]`，沒有 `test` 結果（2026-12-23 查 `7d4b373c` 是 0 筆）。路徑清單照 `.github/workflows/ci.yml:12`。查不到結果就當作沒通過。
- [ ] **【Owner 操作】** 到 Vercel 專案的 Environment Variables 確認 `KL_CLIENT_GATE` 沒有設成 `0`（設成 `0` 會關掉舊分頁門檻，`api/[route].js:79-81`）。只看名稱與這一項，不要把其他值貼出來。
- [ ] **【Owner 操作】** 關掉自己裝置上所有 KLineLab 正式站、預覽、舊部署分頁。
- [ ] **【Owner 核准】** 約好開站時段。建議選台股與台指期都沒交易的時間，例如週日，讓第一批流量小一點。
- [ ] **【BOT】** 開站當天暫停合併其他 PR，避免部署到還沒打算上線的內容。
- [ ] **【Owner 核准】** 先決定部署失敗時用 1-4 的甲或乙停止自動部署。選乙的話，先存好排程清單。

> **注意：恢復後可能不等人就自動部署，失敗也會一直重試。**
>
> - `vercel.json` 讓 main 的每次推送都嘗試部署，再由 `scripts/vercel-ignore.mjs` 和**上次成功部署**的提交比對，決定要不要略過。
> - 用這支腳本比對 `e49be1b9` 與 main，結果是「照常部署」：差異有約 140 個非資料檔（2026-12-23 的數字，之後會增加）。只要還沒有新的成功部署，每次資料推送都會再部署一次。
> - 2026-12-16 到 12-22（台北時間整天），main 每天有 23–65 個提交，七天共 339 個，其中 298 個是帶 `[skip ci]` 的排程資料。首次部署若失敗，同樣的失敗可能一天重複數十次，用掉每天 100 次的部署上限。停止方法見 1-4。
>   - 2026-12-23 用下面的指令算出（電腦時區要是台北；PowerShell 把 `| sort | uniq -c` 換成 `| Group-Object -NoElement`）。起訖一定要寫時間與時區，只寫日期的話，git 會補上執行當下的時刻，首日會少算。
>     ```bash
>     git log --first-parent --format="%cd" --date=format-local:%Y-%m-%d --since="2026-12-16T00:00:00+08:00" --until="2026-12-23T00:00:00+08:00" origin/main | sort | uniq -c
>     ```
> - 首次部署成功後，只改資料的推送會被略過，但官方寫明**被略過的部署仍計入每日上限**（[Ignored Build Step](https://vercel.com/docs/project-configuration/project-settings#ignored-build-step)）。
>
> 以上由程式與官方文件推得，平台恢復後的實際行為待確認。政策必須在恢復前就位。

### 1-2 恢復當下

- [ ] **【Owner 操作】** 在 Vercel 後台恢復服務。**實際方式待確認**：網站現在回的是 `DEPLOYMENT_DISABLED`，不是手動暫停的 `DEPLOYMENT_PAUSED`，不保證有 **Resume Project** 按鈕可按。不要為了恢復而升級付費方案，除非 owner 另外決定。
- [ ] **【BOT】** 確認不再是 402：`curl.exe -s -o NUL -w "%{http_code}" https://kline-school.vercel.app/learner/version.json`（Git Bash 把 `NUL` 換成 `/dev/null`）
- [ ] **【Owner 操作】** **部署前先核對，避免重複部署。** 後台 → 專案 → **Deployments**，篩選 Production：
  - 有 Queued 或 Building：等它結束，不要再觸發。
  - 最新一筆是失敗（Error）：直接到 1-4。較舊的失敗紀錄不算。
  - 沒有以上情況：抄下網域目前使用的那一筆 Ready 部署的提交 SHA，由 BOT 比對：
    ```bash
    git fetch origin main
    git diff --stat <Production 的 SHA> origin/main -- . ":(exclude)learner/data"
    ```
    **沒有輸出**，代表正式站已是最新，跳過下一步。只差資料檔不必部署，資料本來就從 GitHub 讀。輸出只有 `docs/`、`tests/`、`.github/` 或根目錄的 `*.md` 時，網站內容相同，也可以跳過。其他情況才做下一步。
- [ ] **【Owner 核准】** 需要部署時，讓最新 main 部署**一次**：合併一個已核准的 PR，或等下一次資料推送觸發，兩者擇一。
- [ ] **【Owner 操作】** 回到 **Deployments**，確認新的 Production 狀態是 Ready，再用上面的 `git diff` 確認已是最新。
  - 不要只對 #508 那一筆按 **Redeploy** 就當作完成：那一筆對應的是舊提交，要以 1-3 的版本號為準。
- [ ] 只要有一次正式部署失敗，就照 1-4 停止自動部署，不要等下一次。main 有新推送後 30 分鐘內（建議值）沒有新部署，則先查 Git 連線與部署次數上限，不要反覆觸發。

### 1-3 恢復後驗證

部署完成後立刻做：

- [ ] **【BOT】** 版本號與 main 相同，不是 `2026.12.10-309`：
  ```bash
  curl.exe -s https://kline-school.vercel.app/learner/version.json
  git fetch origin main
  git show origin/main:learner/version.json
  ```
- [ ] **【BOT】** 舊分頁門檻有效：不帶標頭要回 404，帶標頭要回 200。
  ```bash
  curl.exe -s -o NUL -w "%{http_code}" "https://kline-school.vercel.app/api/quote?codes=2330"
  curl.exe -s -o NUL -w "%{http_code}" -H "X-KL-Client: 2" "https://kline-school.vercel.app/api/quote?codes=2330"
  ```
- [ ] **【BOT】** 停詢政策內容正確：`curl.exe -s https://raw.githubusercontent.com/kevinlf2904/taiex-monitor-app/main/learner/data/poll-policy.json`
- [ ] **【BOT】** 手機 390px、桌面 1280px 各開一次首頁與看盤頁：沒有錯誤訊息、報價有日期時間、版面正常。看完關掉分頁。
- [ ] **【BOT】** 下一個台股盤中，開發者工具 Network 篩選 `/api/quote`，確認間隔約等於 `minLiveMs`（會有 ±0.5–1 秒的隨機差）。

穩定後再做：

- [ ] **【Owner 操作】** 第 1 小時、當天收盤後各看一次 Usage，之後照第 3 節每天記。
- [ ] **【Owner 核准】** 用量連續 3 天正常（建議值）後，再把 `minLiveMs` 降到 15000，再過 3 天才恢復 `{}`。
- [ ] **【Owner 核准】** 需要時重新啟用 `probe-live`：`gh workflow enable probe-live.yml`。它平日排 4 次，每次打 5 支正式站 API（`.github/workflows/probe-live.yml:10-13`、`scripts/health-check.mjs`）。
- [ ] 保留備援站，不必下線（`docs/backup-pages.md`「Owner 步驟」第 5 點）。

### 1-4 部署失敗時：停止自動部署，再恢復

**本節的停止與恢復步驟都沒有實際試過**，只試過其中的唯讀查詢。每次執行都要 owner 核准。

首次部署失敗時，網域應仍指向上一個成功的版本，也就是沒有停詢保護的 #508。如果網站已能開啟、用量又在上升，同時做第 4 節的 C 暫停專案。

| | 甲：中斷 Vercel 的 Git 連線（建議） | 乙：停用資料排程 |
|---|---|---|
| 擋得住 | main 的所有推送，含 PR 合併 | 只有排程推送；合併 PR 仍會部署 |
| 副作用 | 期間不能靠推送部署 | 所有排程資料停止更新，**備援站的資料也會停在舊的**，因為它同樣從 GitHub 的 main 讀（`docs/backup-pages.md`）；有些資料事後不一定補得回來 |
| 步驟數 | 一個動作 | 25 支排程 |

**甲、中斷 Git 連線【Owner 操作】**

1. Vercel 專案 → **Settings** → **Git** → **Connected Git Repository** → **Disconnect**（[官方步驟](https://vercel.com/docs/project-configuration/git-settings)）。
2. 到 **Deployments** 把還在 Queued 或 Building 的部署取消。
3. 看失敗那一筆的 Build Logs，開 PR 修正，等 CI `test` 成功。
4. **【Owner 核准】** **還在斷線時**就合併修正 PR，這時推送不會觸發部署。再用 1-1 的 CI 查詢指令，確認 main 上那個合併提交的 `test` 是 completed、success。沒有成功就先不要重新連接。
5. 重新連接：在同一頁連回 `kevinlf2904/taiex-monitor-app`，確認 Production Branch 是 `main`。先修好再連接，之後不論由什麼觸發，部署的都是已修正的 main。
6. **先看 Deployments，再決定下一步。** 重新連接後會不會立刻部署，**尚未確認**：
   - 已有新的 Production 部署：等它結束，不要再觸發。Ready 就回到 1-2 的核對步驟；失敗就回到第 1 步。
   - 沒有新部署：等下一次資料推送觸發，不要另外合併 PR 或重複觸發。main 有新推送後 30 分鐘內（建議值）仍沒有，先查 Git 連線與部署次數上限。

**乙、停用資料排程【Owner 核准】**（以下用 PowerShell 7）

1. 存下目前啟用中、會推送資料的排程清單。這一步不會改動 GitHub，2026-12-23 試跑得到 25 支。**停用之後不要再跑這一步**，否則清單會被空的結果蓋掉：
   ```powershell
   $data = git grep -l "commit-data.sh" -- .github/workflows
   $active = gh workflow list --limit 100 --json path | ConvertFrom-Json | ForEach-Object path
   $list = $data | Where-Object { $active -contains $_ } | ForEach-Object { Split-Path $_ -Leaf }
   $list | Set-Content "$HOME\relaunch-paused-workflows.txt"
   $list.Count
   ```
2. 停用清單內的排程：
   ```powershell
   Get-Content "$HOME\relaunch-paused-workflows.txt" | ForEach-Object { gh workflow disable $_ }
   ```
3. 停用不會中止已經開始的執行。用 `gh run list --status in_progress` 等它們結束，並暫停合併 PR。
4. 看失敗那一筆的 Build Logs，開 PR 修正，CI 通過、owner 核准後合併，觸發一次部署。
5. 正式部署 Ready 並通過 1-3 後，只啟用清單內的排程，不要動原本就停用的：
   ```powershell
   Get-Content "$HOME\relaunch-paused-workflows.txt" | ForEach-Object { gh workflow enable $_ }
   ```
6. 用 `gh workflow list --all` 核對狀態，隔天確認資料有更新；缺的日期另外處理。

## 2. 慢速開站（`minLiveMs`）與停詢（`stop`）

### 先決條件

`tests/cpu-polling.test.mjs:1091-1094` 斷言政策檔必須等於 `{}`；`.github/workflows/ci.yml:49` 又把 `learner/*` 列為要測的範圍。2026-12-23 在暫存副本把政策改成 `{"minLiveMs":30000,…}` 實跑，這支測試 41 項通過、1 項失敗，失敗的就是這一項。

影響有兩個：政策 PR 自己過不了 CI；政策若進了 main，在改回 `{}` 之前，其他要跑測試的 PR 也會失敗。

**恢復前要先開一個獨立 PR 處理這項測試**，例如改成檢查欄位格式與範圍。這會改到既有斷言，需要 owner 核准並獨立審查，本文件的 PR 不處理。不可為了上線而略過 CI 或直接推 main。

### 欄位

檔案是 `learner/data/poll-policy.json`，現在的內容是 `{}`（不限制）。

| 欄位 | 意義 | 單位與範圍 | 依據 |
|---|---|---|---|
| `minLiveMs` | 自動更新報價的最短間隔，只能讓網站變慢 | 毫秒，要寫數字、不加引號。低於 5000 當 5000；上限 2147483647；不是數字當 5000 | `learner/poll.js:612`、`:18`、`:797-798` |
| `stop` | 停止自動更新報價 | 只有不加引號的 `true` 有效 | `learner/poll.js:719`、`:799` |
| `until` | 到期時間，到期後**整份政策失效**，含 `minLiveMs` | 帶時區的 ISO 時間字串，例如 `2027-01-15T14:00:00+08:00`。格式錯誤時整份政策也失效；不寫就是沒有期限 | `learner/poll.js:788-796` |

用現行程式實際算出的間隔：

| 政策 | 看盤頁（原 5 秒） | 首頁頂部指數（原 10 秒） |
|---|---|---|
| `{}` | 5 秒 | 10 秒 |
| `{"minLiveMs":15000}` | 15 秒 | 15 秒 |
| `{"minLiveMs":30000}` | 30 秒 | 30 秒 |
| `{"stop":true}` | 不自動更新 | 不自動更新 |

原本間隔的依據：`learner/watch.html:2223`、`:2527-2528`，`learner/index.html:4681-4682`。設 10000 以下時，首頁不會變慢。

### 多久生效

合併進 main 就會生效，**不需要重新部署**，因為正式站的 `learner/data/` 是從 GitHub 的 main 讀（`learner/datasrc.js:9`、`:46`）。但線上版本必須包含 #552（`67352eba`）。

| 情況 | 時間 |
|---|---|
| GitHub 檔案快取 | 最多約 5 分鐘（2026-12-23 實測標頭 `max-age=300`） |
| 已開著、在前景的分頁 | 每 30 秒檢查一次，但 10 分鐘最多重讀一次政策（`learner/watch.html:2437`、`:2465`；`learner/index.html:4604`、`:4632`） |
| 合計 | 建議預留 **16 分鐘**，`minLiveMs` 還要再加目前這一輪的間隔 |
| 新打開的分頁 | 開頁就讀政策（`learner/watch.html:2466`、`learner/index.html:4633`），仍受 5 分鐘快取影響 |
| 背景分頁 | 不輪詢也不讀政策，切回前景後才更新 |
| `until` 到期 | 前景分頁約 30 秒內自動恢復，不必改檔 |

GitHub 暫時讀不到時，網頁改讀網站部署當時的那一份；兩邊都連不上或回 5xx，才沿用目前的政策（`learner/datasrc.js:46`、`learner/watch.html:2436-2444`）。

### 管不到的範圍

- `minLiveMs` 不影響看盤頁「盤中監控」自己的 60 秒循環（`learner/monitor.js:187`）；`stop` 會一起停掉它。
- `stop` 期間，**到價提醒與網頁上的盤中監控也不會更新**，要先告知使用者。畫面會顯示「網站暫停自動更新報價」，使用者按「更新一次」仍會抓一次。
- `stop` 不是關站。開頁載入、迷你走勢、AI、同步等其他 `/api` 請求照常（`tests/e2e/cpu-idle-gate.test.mjs` 的 `NOT_POLL` 註解）。要完全止血，用第 4 節的「暫停專案」。

### 未來怎麼改（每次都要【Owner 核准】）

1. 從最新 main 開分支：`git fetch origin main`，再 `git switch -c orca/<模型 ID>/poll-policy origin/main`。
2. 把 `learner/data/poll-policy.json` 換成下面其中一種。`until` 建議一定要寫，避免忘記解除。
   - 慢速開站：`{"minLiveMs":30000,"until":"2027-01-31T18:00:00+08:00"}`
   - 停詢：`{"stop":true,"until":"2027-01-15T14:00:00+08:00"}`
   - 解除：`{}`

   日期只是格式範例，不是預計恢復日。
3. 跑 `node --test tests/cpu-polling.test.mjs`，開 PR，等 CI `test` 成功，owner 核准後用 merge 合併。
4. 用 1-3 的 raw 網址確認內容，等 16 分鐘，再看 Network 的間隔。

走 PR 與 CI 需要時間。情況緊急時先用第 4 節的「暫停專案」，不要等政策。

`AGENTS.md` 規定 `learner/data/` 是排程產物、只能改產生它的腳本。`poll-policy.json` 沒有對應的排程腳本，屬於例外，因此每次修改都要 owner 明確核准。

## 3. 每日用量記錄

- **誰、多久一次**：**【Owner 操作】** 每天一次，建議台北 16:30。Vercel 自訂日期以太平洋時間的整天計算（[Usage 說明](https://vercel.com/docs/pricing/manage-and-optimize-usage)），台北 16:00（夏令 15:00）後前一天才結束。開站第一天多記兩次：第 1 小時、收盤後。
- **在哪裡看**：Vercel 後台左上選團隊 → 側欄 **Usage**。Hobby 每個指標各有一張圖，可用 **Projects** 分開看。這是免費功能。
- **也可以用指令**（文件寫明 Hobby 可看近 30 天，本次未實測）：`vercel billing usage --since 30d --group-by project`
- **記到哪裡**：一則固定的 GitHub Issue，標題「正式站每日用量紀錄」，每天加一則留言。Issue 是公開的，只貼數字，不貼後台截圖、帳號、信箱或金鑰。
- **注意**：額度算整個團隊。這個團隊還有另一個專案，所以團隊合計與 `klinelab` 都要記，判斷門檻看**團隊合計**。
- **不使用**：Observability Plus、Spend Management、Log Drains 等付費功能。

| 指標 | Hobby 額度（[官方](https://vercel.com/docs/plans/hobby)） | 換算每天平均 |
|---|---|---|
| Active CPU | 4 CPU 小時 | 8 分鐘 |
| Function Invocations | 1,000,000 次 | 約 33,000 次 |
| Provisioned Memory | 360 GB 小時 | 12 GB 小時 |
| CDN Requests | 1,000,000 次 | 約 33,000 次 |

每天平均是額度除以 30 天。每日留言範本：

```text
日期（台北）：
目前政策：{} ／ minLiveMs=____ ／ stop
線上版本（version.json）：
Active CPU：今日 ____ 分鐘｜近 30 天 ____ 小時（____%）｜其中 klinelab ____
Function Invocations：今日 ____｜近 30 天 ____（____%）
Provisioned Memory：近 30 天 ____ GB 小時（____%）
CDN Requests：近 30 天 ____（____%）
今天的部署次數：
異常或處置：
```

## 4. 退回條件

**下列用量門檻都是建議值**，沒有官方來源；官方只有額度本身。累積一週數據後再調整。

| 情況（符合任一項） | 動作 |
|---|---|
| Active CPU 單日超過 8 分鐘，或近 30 天超過 50% | A. 調慢 |
| 調慢後隔天仍超過 8 分鐘，或近 30 天超過 75%，或 1 小時內用掉 8 分鐘 | B. 停詢 |
| 近 30 天超過 90%，或停詢 30 分鐘後仍快速上升，或收到 Vercel 用量警告信 | C. 暫停專案 |
| 新版造成白畫面、報價錯誤、API 持續 5xx | D. 退回程式 |
| 正式部署失敗 | 1-4，停止自動部署 |
| 只有某個資料區塊數字錯誤或空白 | 第 5 節，不必退版 |

恢復初期，近 30 天的數字可能還包含停權前的用量，這時先看單日用量。

**A. 調慢【Owner 核准】**：`minLiveMs` 依序用 15000 → 30000 → 60000，照第 2 節修改。

**B. 停詢【Owner 核准】**：`stop: true` 並寫 `until`，照第 2 節修改。

**C. 暫停專案【Owner 操作】**：Vercel 專案 → **Settings** → **General** → **Pause Project**，輸入專案名稱確認。訪客會看到 503。恢復用同一處的 **Resume Project**（[官方步驟](https://vercel.com/docs/projects/managing-projects)）。暫停後請使用者改用備援站。

**D. 退回程式**，優先順序如下：

1. **開 revert PR【Owner 核准】（建議）**。先看要退的提交有幾個上層提交：`git show -s --format=%p <提交>`。
   - 兩個（merge 提交）：`git revert -m 1 <提交>`
   - 一個：`git revert <提交>`

   推分支、開 PR、CI 通過、核准後合併，會自動部署。
2. **Instant Rollback【Owner 操作】**：專案首頁 Production Deployment → **Instant Rollback**。秒級生效，但有三個限制（[官方說明](https://vercel.com/docs/instant-rollback)）：
   - Hobby 只能退到**前一個**正式部署。
   - 退回後，新的 main 推送不會自動上線。要到 **Manage** 選一個部署並 **Confirm**，才會恢復。
   - 環境變數維持舊部署當時的值。

> **重新上線後的第一次部署，前一版就是 #508。** 退回去等於拿掉閒置停詢、舊分頁門檻與停詢政策，用量可能再次衝高。這時不要用 Instant Rollback，改用 C 暫停專案，再開 revert PR。等 #552 之後的版本成功部署過兩次，Instant Rollback 才是安全選項。

## 5. 資料檔還原

適用 `learner/data/` 的資料壞掉，例如 JSON 壞掉、內容變空、數字明顯錯誤。以下用 `learner/data/macro.json` 示範，換成實際檔名即可。

### 步驟

1. **找出是哪支排程寫的**：
   ```bash
   git grep -n "commit-data.sh" -- .github/workflows
   ```
2. **【Owner 核准】先停那支排程**，否則還原後可能又被寫壞：`gh workflow disable macro.yml`。資料來源或腳本本身有問題時，要先修 `scripts/` 的腳本，不然重新啟用後會再壞一次。
3. **從最新 main 開分支**：
   ```bash
   git fetch origin main
   git switch -c orca/<模型 ID>/restore-macro origin/main
   ```
4. **列出最近的版本，並檢查各版 JSON 是否完整**：
   ```bash
   git log -10 --format="%h %ad %s" --date=iso-local -- learner/data/macro.json
   node -e "const {execFileSync:x}=require('child_process');const f=process.argv[1];for(const h of x('git',['log','-10','--format=%h','--',f],{encoding:'utf8'}).trim().split(/\s+/)){let r;try{const s=x('git',['show',h+':'+f],{encoding:'utf8',maxBuffer:1e9});r='OK '+s.length+' '+Object.keys(JSON.parse(s)).slice(0,8)}catch(e){r='BAD '+String(e.message).split(/\n/)[0]}console.log(h,r)}" learner/data/macro.json
   ```
   `OK` 只代表 JSON 可以解析，後面是字元數與欄位。字元數突然變很小、欄位變少，也可能是壞的。
5. **看可疑版本改了什麼**，選出良好版本：`git diff --stat <良好版本> HEAD -- learner/data/macro.json`
6. **還原那一個檔案**：
   ```bash
   git restore --source=<良好版本> -- learner/data/macro.json
   ```
   整個資料夾都壞才對資料夾還原，例如 `learner/data/market`。不要對整個 `learner/data` 還原，會連其他排程的新資料一起倒退。
7. **驗證**：
   ```bash
   node -e "const fs=require('fs');const f=process.argv[1];const s=fs.readFileSync(f,'utf8');const j=JSON.parse(s);console.log('OK',s.length,Object.keys(j).join(','))" learner/data/macro.json
   git hash-object learner/data/macro.json
   git rev-parse <良好版本>:learner/data/macro.json
   git diff --stat
   ```
   兩個雜湊要相同，`git diff --stat` 只能出現要還原的檔案。再跑 `npm run dev`，打開用到這份資料的頁面，確認數字與**資料日期**。
   想放棄還原：`git restore -- learner/data/macro.json`
8. **【Owner 核准】提交、開 PR、合併**。PR 寫明壞掉的提交、採用的良好版本、資料會倒退到哪一天。`learner/data/` 不適用 `docs/merge.md` 的低風險例外，必須由 owner 核准。
9. **合併後**：約 5 分鐘內生效，不需要重新部署；只改資料的提交會被 `scripts/vercel-ignore.mjs` 略過部署。
10. **【Owner 核准】重新啟用排程**：`gh workflow enable macro.yml`。看下一次寫入後的檔案是否正常，再關閉事件。

### 排程會再次覆寫

- 排程寫回時使用 `git pull --rebase -X theirs`，同一處有衝突時**以排程的新內容為準**（`scripts/commit-data.sh`）。還原 PR 等待期間若排程又寫入，PR 可能衝突，或還原結果被蓋掉。
- 還原只是把舊版內容放回來，中間幾次更新的資料會消失，要等排程補抓；不是每支排程都會補歷史資料。
- `poll-policy.json` 沒有排程會寫，不會被覆寫。

### 試跑紀錄

2026-12-23 在本機以 `macro.json` 試過（PowerShell 7 與 Git Bash 都跑過步驟 4），沒有提交，也沒有推送：故意寫壞檔案後驗證會失敗；用 `git restore --source=eed9f618` 還原後驗證通過，雜湊與來源相同；最後復原，工作目錄乾淨。步驟 2、8、9、10 會影響正式環境，**沒有試**。

## 待確認

| 項目 | 目前知道的 | 誰確認 |
|---|---|---|
| 確切可恢復日期 | 官方只寫「多數情況需等 30 天」，沒有本帳號的日期。任何日期都不能當成已確定 | Owner 看後台或問 Support |
| 後台實際恢復方式 | 官方有「聯絡 Support」與「Resume Project」兩種說法，本站的 `DEPLOYMENT_DISABLED` 適用哪一種不明 | Owner |
| 恢復後會不會自動部署、失敗後會不會每次推送都重試 | 依設定與腳本推得會，未在恢復後的平台驗證 | 恢復當天看 Deployments |
| 中斷再重新連接 Git 後，專案設定是否完整保留、重新連接是否會立刻部署 | 官方文件沒有寫明，沒有試。1-4 甲的順序是先合併修正再連接，兩種情況都適用 | Owner，操作前可問 Support，連接後看 Deployments |
| 恢復後 30 天用量怎麼算 | 是否歸零或仍含停權前用量不明 | Owner 看 Usage |
| 目前各項用量數字 | 本次沒有讀取 Usage | Owner |
| 正式站環境變數 | 本次沒有讀取，`KL_CLIENT_GATE` 是否存在不明 | Owner |
| `vercel billing usage` 在本帳號能否使用 | 官方文件寫 Hobby 可用，未實測 | Owner |
| 新版實際省下多少 CPU | #543、#545、#552 都是停權後才合併，沒有正式站數據 | 上線後看第 3 節紀錄 |
