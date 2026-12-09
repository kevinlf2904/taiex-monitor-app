@AGENTS.md

# Claude Code 專用

- 開發分支用 `claude/…`；經 Orca 派工時改用 `orca/<實際模型 ID>/<主題>`（例 `orca/claude-opus-5-5/<主題>`），與 Claude Code 自己開的 PR 區分。
- 日常本機測試：只跑相關檔案，`PW=/opt/node22/lib/node_modules/playwright node --test --test-concurrency=1 tests/<相關>.test.mjs tests/e2e/<相關>.test.mjs`；完整測試以同一 head SHA 的 CI `test` 為準（AGENTS.md「測試與品質」）。
- 需要在本機完整重現時才跑 `PW=/opt/node22/lib/node_modules/playwright node scripts/test-summary.mjs`（一樣是跑整套 `tests/run.mjs`，只印通過／失敗數與失敗項目）；要看完整輸出才直接跑 `node tests/run.mjs`。這個開發環境有 1 項已知失敗（Issue #236 第 2 項：手機分頁從 iframe 上觸控捲動；第 1 項已由 #261 修正）。是否通過仍以同一 head SHA 的 CI 實際結果為準，不得預設 CI 一定成功。
- 合併前改版本號：`node scripts/bump-version.mjs "標題" "這次改了什麼"`。
- 「直接幫我合併」的步驟見 `docs/merge.md`（只在要合併時讀）。GitHub GraphQL 在這個環境不能用，開 PR／合併改用 REST：`gh api repos/kevinlf2904/taiex-monitor-app/pulls …`。
- 讀大檔（`learner/watch.html`、`index.html`、`core.js`、`brief.js`）先用 grep 找行號，一次讀 200 行以內，不整檔讀。
- 不讀 `node_modules/`、`*.lock`、`package-lock.json`、Playwright 報表與快照；`learner/data/` 已在 `.claude/settings.json` 擋掉 Read，要查內容用 Bash 的 `grep` 或 `node -e` 只取需要的片段。
- 看差異先用 `git diff --stat` 確認範圍，需要時再 `git diff <檔案>`；不要一次輸出整份 diff。
- 回覆精簡：改了什麼、測試結果、是否推送／開 PR／合併、還沒做的事；不貼沒改的程式。回報時機與「一定立即回報」的情況見 AGENTS.md「交接與回報」。
- token 用量與額度使用率只在整批完成、出錯需要使用者決定、或使用者要求時附在回報結尾；中途進度、純討論或簡短問答不附（省下 `get_session`／`list_events`／腳本這幾步）。附的時候這樣做：
  1. 雲端 session：用 `get_session`（不給 session_id）取 `ccr.id`，再用 `list_events`（該 id、`kinds: ["rate_limit_event"]`、`limit: 100`）取上次回報後的額度事件；`has_more` 為 true 且最舊一筆仍晚於上次回報時，用 `before_id` 往前翻。把每筆整理成 `{"t":created_at,"h5":five_hour.utilization,"d7":seven_day.utilization,"h5r":five_hour.resetsAt,"d7r":seven_day.resetsAt}` 寫進暫存區的 JSON 檔；`get_session` 回應裡的 `external_metadata.usage` 另存一個 JSON 檔（伺服器統計，含 Claude Code 背景請求）。
  2. 在專案根目錄執行 `node scripts/token-usage.mjs --quota <額度檔> --server <伺服器統計檔>`（非雲端或取不到時省略對應參數，並註明「額度：未取得」），把輸出原樣貼在回報最後。
  3. 百分比以 rate_limit_event 回報為準，不從 token 推算。
- 留言自動讀取（AGENTS.md「AI 之間的溝通與留言自動讀取」）：在雲端 session 等其他 AI 回覆審查、驗證或請求時，用 `subscribe_pr_activity` 訂閱該 PR，不必等使用者提醒；回報完成、改等使用者決定、改等 CI，或 PR 合併、關閉時，用 `unsubscribe_pr_activity` 取消。等 CI 用背景指令輪詢，不靠訂閱；CI 結束後、回報或合併前，先用 `gh api` 重讀該 PR 全部留言與審查，補接取消訂閱期間的新審查或請求。收到 GitHub 事件就用 `ReadNotifications` 讀完，依 AGENTS.md 判斷與處理；只是 pr-guard 看板、Vercel 預覽或 CI 進行中的通知，回一行即可，不呼叫其他工具。
  - 每個沒事可做的叫醒都要重讀整段對話（對話越長越貴，閒置超過 1 小時快取過期時更貴），所以不要讓已回報完的長對話一直開著訂閱。
  - 訂閱或通知工具不存在、權限不足或任何一步失敗時，立即改成手動讀取：用 `gh api` 讀該 PR 全部留言、reviews 與 review threads，並以最新 head SHA 核對；之後每次開工或回報前都再手動讀一次。同時在 PR 留言一次「處置（Claude Code）：無法訂閱留言，改為每次開工手動讀取」，不得在沒有實際讀到最新留言時宣稱已自動讀取。
- 開工先跑 `node scripts/pr-inbox.mjs`（審查收件匣）：只列出需要 Claude Code 處理的請求、審查意見與自己 PR 的 CI 失敗，依它列的事項處理；寫「無待處理」時不必逐一巡查其他 PR 的全部留言。這只取代全 repo 的巡查：使用者指定的 PR，以及正在處理、審查或驗證的 PR，未訂閱時每次開工與回報前仍照 AGENTS.md 讀該 PR 全部留言、reviews 與 review threads 並核對最新 head；合併前也照上一條重讀。
- pr-guard 看板寫「審查後程式變動：無」時，表示上次審查後的新推送只是合入 main 或升版本號（已排除 `learner/data/`、版本號檔與頁尾版本字串），PR 自身的差異可沿用原審查結論，不必為它再請其他 AI 重審；寫「⚠️ 有」或「❓ 無法判斷」時照常請重審。「無」只代表 PR 自身差異沒變，不代表合入 main 後的整合沒問題：main 新進的改動碰到本 PR 的檔案、介面或相依路徑時，仍要做針對性的整合檢查，需要時請獨立重審；影響介面時照 AGENTS.md 做 390／1280 驗證。合併門檻仍是最新 head SHA 的 CI `test` 成功。
- 等 CI 時用背景指令輪詢同一 head SHA 的 check run，不要反覆手動查；等待用的迴圈不要用 `pgrep -f` 比對會出現在自己指令列裡的字串。
