# GitHub Pages 靜態降級備援站

Vercel 暫停或故障時，存股族仍能打開 KLineLab，看學習內容與每天收盤後排程整理的資料。

- 網址：`https://kevinlf2904.github.io/taiex-monitor-app/learner/`（根目錄 `…/taiex-monitor-app/` 會轉址到 `learner/`）
- 提供：學堂課程與練習、存股試算、以排程資料（`learner/data/`）呈現的區塊。資料照正式站的方式從 `raw.githubusercontent.com` 讀，讀不到才退回部署當時那份。
- 不提供：即時報價、K 線查詢、AI 助理、雲端同步、推播等所有 `/api/*` 功能。備援站上 `learner/datasrc.js` 會把 `/api/*` 請求在瀏覽器內直接回「非 JSON 的 404」，**不送出任何網路請求**；既有程式碰到這種 404 會顯示「沒有資料服務」並停止輪詢。
  - 例外：只讀靜態檔的區塊在備援站照樣看得到。`datasrc.js` 另設 `self.__klIsBackup`（只在備援站為 `true`；不能叫 `klBackup`，會被提示條元素 `#klBackup` 的 named access 占用），各 loader 以 `W.off && self.__klIsBackup !== true` 判斷，所以「選股 › 訊號回測」（`signal-study.json`）、「財報 › 事件回測」（`event-study.json`）、「美股財報」（`us-earn.json`）照常讀檔並顯示各檔的資料日期。「盤後 › 外資持股」只顯示 `data/market/after.json` 已算好的個股增減榜，並標出資料日期（`frDate`）；類股比率與前 20 名要 `/api/oapi`，不提供。需要 `/api/oapi` 的台股財報檢視仍顯示「需要部署到網站才有財報資料。」。正式站與本機的旗標一律是 `false`，行為不變（`tests/e2e/backup-static.test.mjs`）。
- 不放上備援站：`pro.html`、`demo-matrix.html`、`learner/README.md`。通往 `pro.html` 的連結由 `backup.js` 用 CSS 隱藏（之後才動態加進來的也算）。
- 分享圖卡與分享文字（`learner/sharecard.js`）在備援站只放品牌名稱：正式站網址那時打不開，備援站網址不主動宣傳。
- 頁面頂部顯示「備援站」提示條（`learner/backup.js`，只在備援站最上層視窗載入）：說明暫時無法使用的功能、資料可能延遲一天以上、以官方公告為準、建置時間（台北時間）、自選股與帳本不互通（可用「匯出 JSON 備份」搬移）、不構成投資建議。可以收合，但不能永久關閉。不寫恢復日期。
- 帳本與自選股在備援站維持可寫；localStorage 依網域分開，和正式站互不相通。

## 怎麼判斷是備援站

`learner/datasrc.js` 的 `isBackupHost()`：網域結尾是 `.github.io` 才算。本機測試用 `http://localhost:<port>/learner/index.html?backup=1` 模擬（只認 `localhost`、`127.0.0.1`、`[::1]`）；`*.vercel.app` 帶 `?backup=1` 也不算，正式站行為不變（`tests/datasrc.test.mjs` 鎖住）。

## 發布

`.github/workflows/pages.yml`：main 的 `ci` 成功後（`workflow_run`）或手動執行時，把 `learner/` 打包成 artifact 部署到 Pages。不用 `gh-pages` 分支，不把產物提交回 repo。

- 不用 `on: push`：`tests/data-push-token.test.mjs` 規定除了 `ci.yml` 沒有 workflow 會被推到 main 觸發。`ci` 在 main 只有改到程式時才跑；排程資料提交帶 `[skip ci]`，不會觸發部署（資料本來就從 raw 讀）。
- 建置時間寫進 `backup.js` 的佔位字串 `__KL_BACKUP_BUILT__`（台北時間 `YYYY-MM-DD HH:MM`）；本機沒取代時面板顯示「本機測試版」。
- 權限：workflow 預設 `contents: read`；`pages: write`、`id-token: write` 只給 deploy job。action 都釘完整 commit SHA。
- `sched-alert.yml` 有列 `pages`：main 上部署失敗會開「排程失敗：pages」Issue，成功後自動關閉。

## Owner 步驟（只有 Owner 能做）

1. 合併實作 PR。**在下一步之前，合併後第一次自動執行的 `pages` workflow 會失敗（`deploy-pages` 找不到 Pages 設定），這是預期的，不影響正式站**；可能順帶開一則「排程失敗：pages」Issue，下一次成功時會自動關閉。
2. 到 repo 的 Settings → Pages → Build and deployment → Source，選「**GitHub Actions**」。
3. 到 Actions 頁選「pages」workflow，按「Run workflow」手動執行一次（`workflow_dispatch`），確認 build 與 deploy 都成功。
4. 打開 `https://kevinlf2904.github.io/taiex-monitor-app/learner/`，確認頂部有「備援站」提示條、「了解更多」面板的建置時間正確，看盤頁沒有對 `/api/` 的請求（開發者工具 Network）。
5. 正式站恢復後保留備援站，但不主動宣傳。

## 回滾

- 下線：Settings → Pages 按「Unpublish site」，或把 Source 改回 None；備援站立刻下線，正式站不受影響。
- 停止自動部署：Actions 頁把「pages」workflow 設成 Disable。
- 程式：revert 實作 PR。改動只在 `*.github.io`（與本機 `?backup=1`）生效，正式站不需要任何回滾步驟。

## 維護注意事項

- 改 `learner/datasrc.js` 時，`tests/datasrc.test.mjs` 的備援站測試要一起過：正式站與本機的 `/api/*` 不可被短路。
- 改提示條或面板文字時，同步改 `tests/backup.test.mjs` 的文案常數。用字規則：不用「即時」「最新」「立即」形容備援站資料、不寫恢復日期、不出現買賣建議或報酬暗示。
- 新頁面若要放上備援站，必須先載入 `datasrc.js`（第一支 script），否則它的 `/api/*` 請求不會被短路；不載入的頁面要加進 `pages.yml` 的排除清單。
- 新的 `/api` 呼叫一律用 `fetch`。`XMLHttpRequest`、`EventSource`、`sendBeacon`、`WebSocket` 不會被短路（目前 `learner/` 沒有使用）。
- 備援站上既有錯誤訊息仍寫「部署到網站後才能用」（寫給開發環境的）；要改文案得動大檔，另開 PR。
