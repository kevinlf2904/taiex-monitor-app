# KLineLab IA-B 2.0 規格書（Phase 0）

- **追蹤 Issue**：`#471`（看盤平台競品研究、資訊架構整理與功能補強）
- **對應基準**：`main` 分支提交 `8d76ca9`（核心程式對應 `9089be2`；`53f37bb`～`8d76ca9` 均為排程資料更新，`learner/*.html`、`learner/*.js` 與 `tests/` 行號與 `3303e72` 一致）
- **文件定位**：Phase 0（P0）唯一交付規格書。所有後續程式 PR（PR①、PR②、PR③a–c）皆須依本規格執行，未經審查與使用者明確授權不得進入實作或合併。
- **撰寫者**：Gemini Antigravity
- **預定審查與驗收分工**：
  - **Gemini Antigravity**：P0 規格撰寫；核准後負責 PR①、PR② 實作。
  - **Claude Code**：本規格與後續 PR①② 獨立審查、390px／1280px 視覺驗收（留言以 `驗證（Claude Code）：` 開頭）。
  - **ChatGPT**：資訊架構、路由轉接與使用者流程複核。
  - **Codex**：高風險程式碼、`localStorage` 相容性與邊界邏輯複核。
  - **合併權限**：審查通過、CI 成功、視覺驗收完成均不代表自動授權合併；合併、升版與部署一律由使用者明確指示（例如「直接幫我合併」）。

---

## 1. 決策定案、範圍邊界與階段規劃

### 1.1 架構設計決策與授權狀態（區分記載）

> **紀錄與授權分離原則**：依 `AGENTS.md`，Issue／PR 上由 AI 整理轉述的摘要或審查留言皆**不可視為使用者授權**。本節明確區分「(A) 架構設計決策（設計依據）」與「(B) 各階段執行／合併授權狀態」。

#### (A) 架構設計決策（設計依據）

- **決策來源**：使用者於本專案對話中向實作者確認（先前轉述彙整見 `#471` 留言 `#7509628678`，並於本 PR 審查修訂階段經使用者同意延續）；若後續任一項調整，以使用者本人最新明確指示為準。
1. **保留五區外層架構**：維持「市場／看盤／研究／資產／學堂」五區，重新劃清「市場（看盤面與排行）／看盤（盯自選與盤中異動）／研究（篩選與深度驗證）」三區邊界。
2. **財經節目留在研究、維持原名**：`research/podcast` 保留於「研究」區且名稱維持「財經節目」（核心價值為來賓點名、超額報酬追蹤與異常推介警示，不搬移亦不改名）。
3. **分工界線**：Antigravity 主責 P0 規格及獲授權後之 PR①②；Claude Code 獨立審查與 390／1280 視覺驗收；ChatGPT／Codex 複核。
4. **P0 嚴格限縮純文件**：本階段僅新增與修訂 `docs/ia-b2-spec.md`，不動任何 HTML／JS／CSS／排程／測試／`learner/data/`；也不升版本（依 `docs/merge.md`，純文件不升版）。
5. **G5（回測歷史加深）延後評估**：待 PR① 合併後，再獨立評估資料量、排程、前端下載流量與倖存者偏差；未獲授權前不動排程或歷史資料結構。

#### (B) 執行與合併授權狀態

| 工作項目 | 目前授權狀態 | 啟動／執行條件 |
|---|---|---|
| **P0 規格撰寫與依審查修訂**（本 PR `docs/ia-b2-spec.md`） | ✅ **已授權**（使用者於對話明確指示撰寫與依審查意見修訂） | 僅限修改 `docs/ia-b2-spec.md` |
| **PR #472 合併至 `main`** | ⛔ **未授權** | 須待獨立複審通過、同 head SHA CI 綠燈，且**使用者本人明確指示合併**（不適用低風險自動合併） |
| **PR①（入口歸位）程式實作** | ⛔ **未授權** | 須待本規格 PR 合併後，由**使用者本人另行明確授權開工**（開工前依規建大檔鎖定 draft PR） |
| **PR②（`G3`）／PR③a–c（`G4`/`G2`/`G1`）程式實作** | ⛔ **未授權** | 各階段獨立由使用者授權 |
| **排程修改、付費 API、部署設定、升版本** | ⛔ **未授權** | 依 `AGENTS.md` 均須使用者本人明確授權 |

### 1.2 階段拆分與檔案鎖定清單

依 `AGENTS.md` 規則，修改 `learner/watch.html`、`learner/index.html`、`learner/core.js`、`learner/brief.js` 前須先檢查同區塊 draft PR，無衝突才建立鎖定用 draft PR（標題「`鎖：檔名＋區塊`」）。

| 階段 | 對應項目 | 核心範圍 | 預定異動檔案 | 是否須大檔鎖定 | 審查／驗收重點 |
|---|---|---|---|---|---|
| **P0（本 PR）** | 規格定案 | 入口對照、`after.js` 分流、`localStorage` 盤點、四種開啟情境、路由轉接、閉環規格、測試矩陣 | 僅 `docs/ia-b2-spec.md` | 否 | Claude Code 獨立審查；ChatGPT／Codex 複核 |
| **PR①** | 入口歸位與去重 | `watch/rank` → `market/rank`、合併台股排行(成交值)與台股熱門、`after.js` 9 榜分流、`大戶國會` 改名、`興櫃` 升平級、`多因子` 降層（L5→L4） | `learner/index.html`、`learner/watch.html`、`learner/after.js`、`learner/tpex.js`、`learner/earn.js`、`learner/official.js`、相關 E2E 測試 | **是**（`index.html`、`watch.html`） | 獨立審查＋完整 `node tests/run.mjs`＋Claude Code 390／1280 驗收 |
| **PR②** | `G3` 統一動作列 | 研究結果／排行／申報／個股標頭共用 5 動作列（加自選、多圖、提醒、寫論點、模擬單） | `learner/watch.html`、`learner/tools.js`、`learner/pf-thesis.js`、`learner/core.css`、新增 E2E 測試 | **是**（`watch.html`） | 獨立審查＋模擬單零污染真實庫存驗證＋390／1280 驗收 |
| **PR③a** | `G4` 期權籌碼卡 | 在 `market/flow` 整合期貨淨未平倉＋選擇權 Put/Call＋台指選最大痛點為獨立卡片／子頁，`market/tw` 留跳轉連結 | `learner/watch.html`、`learner/tools.js`、`learner/after.js`、E2E 測試 | **是**（`watch.html`） | 缺資料／過期標示（`>4 天`）＋390／1280 驗收 |
| **PR③b** | `G2` K 線事件標記 | 日 K 疊加除權息、法說會、月營收公布日標記（可切換，寫入獨立版本鍵） | `learner/core.js`、`learner/watch.html`、單元與 E2E 測試 | **是**（`core.js`、`watch.html`） | 切換狀態記憶＋無假資料＋圖表效能與 390／1280 驗收 |
| **PR③c** | `G1` 自選欄位視圖 | `watch/list` 4 組視圖預設（行情／估值／籌碼／營收），寫入獨立版本鍵 | `learner/watch.html`、`learner/core.css`、E2E 測試 | **是**（`watch.html`） | 不增加逐檔即時請求＋缺值顯示 `—`＋390 單手可讀性 |
| **另案（未排入本批）** | `E3` 設定與同步整合 | 若將 `watch/tools/sync` 收進設定（延續 `#457 IA-04`），須先為獨立 `watch.html`／PWA 補設定與同步入口 | `learner/index.html`、`learner/watch.html`、`learner/tools.js` | **是** | 確認獨立 PWA 仍可備份、同步、設定推播 |
| **已施作（#487）** | `E3` 設定與同步整合 | 主站備份同步與推播改為設定頁 `#settings/sync`（不屬五區，外層不選任何一區、二級列換成「⚙ 設定 › 資料備份、同步與推播」）；盯盤工具只剩多圖並排、筆記追蹤；舊網址 `#watch/tools/sync`、舊釘選、搜尋改指向新頁；`nav:v1:watchTool=sync` 只讀不改寫；獨立 `watch.html`／PWA 維持「更多 › 備份與雲端同步」與工具分頁 | `learner/index.html`、`learner/watch.html`、`learner/tools.js`、`learner/brief.js`、`learner/ledger-ui.js`、`learner/pro.html` | **是** | `tests/e2e/settings-sync.test.mjs` |
| **延後評估** | `G5` 回測歷史加深 | PR① 合併後獨立撰寫可行性與資料治理評估 | 暫不異動 | 否 | 涉及排程與資料量，須使用者另行授權 |
| **P3 觀察** | `G6` ETF 持股重疊、`G7` AI 助手清單摘要 | 暫不排入本次批次 | 暫不異動 | 否 | 視後續優先順序另開 Issue |

### 1.3 明確不做清單（Non-Goals）

- 不更動原生 HTML／JS 架構，不引入 React 或更換圖表套件。
- 不變動「資產」5 子頁與「學堂」4 子頁的外層分類結構。
- 不移動、不改名「財經節目」（`research/podcast`）。
- 不移動 OpenAPI 368 表（維持在 `market/official/oapi`、全站搜尋與個股「財務 › 官方資料」）。
- 不修改任何 `scripts/*.mjs` 排程或 `learner/data/**` 排程產物。
- 不清除、不重建、不覆寫既有使用者 `localStorage` 鍵。
- 不啟用付費 API、不變更 Vercel 部署設定、不自動合併或升版。

---

## 2. 全站五區 L1 → L2 → L3 新舊入口完整對照表

### 2.1 五區總覽（變更前後對照）

| L1 區（`ZONES` key） | 現行 L2 入口（`index.html:5098-5148`） | IA-B 2.0 目標 L2 入口 | 主要變更摘要 |
|---|---|---|---|
| **市場**（`market`，預設 `today`） | 1. 今日市場（`today`）<br>2. 台股大盤（`tw`）<br>3. 國際總經（`global`）<br>4. 資金籌碼（`flow`）<br>5. 官方公告（`official`） | 1. 今日市場（`today`）<br>2. 台股大盤（`tw`）<br>3. **市場排行（`rank`）** ← 遷入<br>4. 國際總經（`global`）<br>5. 資金籌碼（`flow`）<br>6. 官方公告（`official`） | 遷入 `rank`（6 項）；`tw` 內將 `興櫃` 升為平級；`flow` 承接盤後 6 檔籌碼排行 |
| **看盤**（`watch`，預設 `list`） | 1. 自選（`list`）<br>2. 監控與提醒（`monitor`）<br>3. 熱門排行（`rank`）<br>4. ETF（`etf`）<br>5. 盯盤工具（`tools`） | 1. 自選（`list`）<br>2. 監控與提醒（`monitor`）<br>3. ETF（`etf`）<br>4. 盯盤工具（`tools`） | 移出 `rank` 至「市場」（剩 4 項），看盤聚焦個人自選、監控提醒、ETF 與多圖／筆記 |
| **研究**（`research`，預設 `screen`） | 1. 選股（`screen`）<br>2. 財報（`earnings`）<br>3. 供應鏈（`supply`）<br>4. 大戶國會（`congress`）<br>5. 財經節目（`podcast`） | 1. 選股（`screen`）<br>2. 財報（`earnings`）<br>3. 供應鏈（`supply`）<br>4. **機構與大戶申報**（`congress`，短名 `大戶申報`）<br>5. 財經節目（`podcast`） | `screen` 多因子由 L5 升至 L4；`earnings` 承接盤後 3 檔基本面排行；`congress` 改顯示名但保留 id；`podcast` 不動 |
| **資產**（`asset`，預設 `overview`） | 1. 總覽與持股（`overview`）<br>2. 績效與風控（`risk`）<br>3. 股利與稅務（`dividend`）<br>4. 交易與論點（`journal`）<br>5. 存股規劃（`savings`） | 不變（5 項） | 維持現況；PR② `G3` 動作列由外部頁跳轉預填 `thesis` 與 `paper` |
| **學堂**（`school`，預設 `learn`） | 1. 課程（`learn`）<br>2. 圖表實驗室（`lab`）<br>3. AI 截圖診斷（`shot`）<br>4. 實戰練習（`practice`：`challenge`/`quiz`/`draw`） | 不變（4 項） | 維持現況 |

> **390px 手機 L2 分頁列評估**：`market` 由 5 項變為 6 項（`今日市場 / 大盤 / 排行 / 國際 / 資金籌碼 / 官方公告`，建議 `rank` 設定 `short: "排行"`、`flow` 視寬度維持「資金籌碼」或確認橫滑淡出邊緣提示 `subnavEdge($("#zoneNav"))` 正常運作），`research` 的 `congress` 設 `label: "機構與大戶申報", short: "大戶申報"` 避免 390px 導覽列過寬擠壓。

### 2.2 全部五區 L2 → L3 細部對照表

#### (1) 市場（`market`）

| L2 入口（`sub`） | 現行 L3 結構（`3303e72`） | IA-B 2.0 目標 L3 結構 | 變更說明與程式落點 |
|---|---|---|---|
| `market/today`（今日市場） | 盤前／盤中／盤後 3 時段早報摘要卡片（`brief.js` + `market-center.js`） | 不變 | 內文若有指向 `watch/rank` 的捷徑連結，改指 `market/rank` |
| `market/tw`（台股大盤，短名 `大盤`） | `MK_TW_OPTS`（`watch.html:5348`）：`tw`（大盤總覽）／`lst`（上市 9 頁）／`otc`（櫃買 11 頁，含 `esb` 興櫃） | `MK_TW_OPTS` 擴為 4 項：`tw`（大盤總覽）／`lst`（上市 9 頁）／`otc`（櫃買 10 頁，移除 `esb`）／**`esb`（興櫃）** | `W.mkReg === "esb"` 作為獨立平級視圖，複用現行 `offFlowPanel("esb")`（興櫃即時行情）＋ `otcEsbHtml(D)`（興櫃 EPS，`tpex.js:62-69`）。舊路由 `#market/tw/otc/esb` 與 `#market/official/esb` 一律轉接至 `#market/tw/esb` |
| **`market/rank`（市場排行，短名 `排行`）** | 原在 `watch/rank`，`rankHub` 4 項：`rank`（台股排行 6 排序）／`tw`（台股熱門，同呼叫 `/api/hot?market=tw&type=value`）／`us`（美股熱門 3 排序）／`after`（盤後資料 9 榜＋跨區捷徑） | IA 模式 `rankHub` 收斂為 **2 項**：<br>• `rank`（台股排行：漲幅 `gain`／跌幅 `loss`／成交量 `volume`／**成交值 `value`〔含原台股熱門〕**／外資買超 `foreign`／投信買超 `trust`）<br>• `us`（美股熱門：最活躍 `active`／漲幅 `gain`／跌幅 `loss`）<br>右側保留精簡跨頁捷徑：「盤後籌碼榜（資金籌碼）›」「業績與股利榜（財報）›」 | 1. 徹底消除 `rank(value)` 與 `tw` 重複（`watch.html:1819` 兩者呼叫同一端點 `/api/hot?market=tw&type=value`）。<br>2. **共用快取、去重與輪詢規格（P3-1）**：<br>　• **共用快取鍵**：`loadHot("tw")` 與 `loadHot("rank")`（`W.rankType === "value"`）指向同一端點，寫入時同步對映 `W.hot.tw` 與 `W.hot["rank:value"]`（保護研究區 `scanUniverse()`〔`watch.html:3073`〕與獨立版 `W.lt === "tw"`）。<br>　• **請求去重**：任一方已有未過期快取或同 URL 進行中請求（in-flight promise）時直接複用，避免切至「選股」或切排序時重複抓取同一端點。<br>　• **輪詢筆數**：合併後 IA 模式「台股排行（含成交值）」統一維持 `rank` 既有輪詢上限——`visibleCodes()`（`watch.html:1568`）取前 **30 檔**（受 L1578 整體 40 檔含核心指數與提醒上限約束）；獨立版 `W.lt === "tw"` 維持原行為。<br>　• **更新頻率**：沿用既有盤中輪詢節奏（`watch.html:1809-1812`：盤中 1 秒 `fastTick`、每 5 次一次完整 `tick`；收盤 30 秒／5 分鐘；美股熱門名單 30 秒重抓）。<br>3. 每列維持 `☆` 加入自選（`star: true`），PR② 補上完整動作列；獨立版 `rankHub` 維持相容（詳見 §5）。 |
| `market/global`（國際總經，短名 `國際`） | `MK_GL_OPTS`（`watch.html:5349`）：`us`（美股大盤）／`gl`（原物料外匯）／`news`（總經消息）／`macro`（總經數據）／`poly`（預測市場） | 不變 | 若美股大盤頁 `data-hotgo="us"` 跳轉美股熱門，仍切 `W.lt="us"`，同步對映至 `market/rank/us` |
| `market/flow`（資金籌碼） | `mvOpts`（`watch.html:3986`）4 項：<br>• `bubble`（動能矩陣＋跨日回放）<br>• `rank`（板塊排行：法人動向／買多漲少／逆勢買超／個股異常／外資投信）<br>• `inst`（法人資券：法人總表／三大法人歷史／融資融券／外資持股）<br>• `chips`（籌碼動向：籌碼總覽／券商進出／鉅額交易） | 新增承接 `after.js` **6 檔盤後籌碼個股榜**：<br>在 `mvOpts` 新增第 5 項 **`afchips`（盤後籌碼榜）**（路由 `#market/flow/afchips/<id>`），內含 6 榜晶片列：`chips`（籌碼總覽）／`inst`（法人買賣超）／`hold`（法人持股）／`vs`（法人散戶對做）／`ty`（土洋法人對做）／`mg`（資券增減），各保留原分頁 `tabs`（`AF_COLS` 表格渲染邏輯直接複用 `after.js`）<br>*(註：PR③a `G4` 將於 `market/flow/chips` 或獨立 `deriv` 子頁整合期權籌碼卡，見 §7.2)* | 1. 避免在 `inst`（原本已含 4 子頁）或 `chips`（已含 3 子頁）底下再疊一層 L4 選單，獨立出 `afchips` 維持 L3 扁平且各榜僅 1 層子 tab。<br>2. 載入條件：`loadAfter()` 於 `W.lt === "money"` 且 `W.mf.view` 為 `"inst"` 或 `"afchips"` 時自動觸發（`after.js:44, 51`）。<br>3. 原 `chips` 內指向「大戶國會」之文案（`tools.js:1125`）同步更新為「研究 › 機構與大戶申報」。 |
| `market/official`（官方公告） | `MK_OFF_OPTS`（`watch.html:5350`）：<br>• `ann`（公告快覽：`news` 重大訊息／`risk` 風險警示／`ipo` 新股／`holiday` 休市日）<br>• `oapi`（OpenAPI 原始表：368 表） | 結構不變；頁尾導引連結（`official.js:61`）之 `market/tw/otc/esb` 改指向 `market/tw/esb` | OpenAPI 368 表維持於此＋全站搜尋＋個股「財務 › 官方資料」 |

#### (2) 看盤（`watch`）

| L2 入口（`sub`） | 現行 L3 結構 | IA-B 2.0 目標 L3 結構 | 變更說明與程式落點 |
|---|---|---|---|
| `watch/list`（自選） | 自選群組列、排序（自訂／漲跌幅／成交量）、編輯、加股搜尋；空清單提示語含「從『熱門排行』按 ☆ 加入」（`watch.html:2304`） | 結構不變；空清單提示語改為「從『市場 › 市場排行』按 ☆ 加入」（附跳轉按鈕 `data-iago="market/rank" data-iaret="1"`，觸發外層 `watch-go` 帶 `ret: true` 以顯示 `‹ 回自選`）；PR③c `G1` 加入 4 組欄位視圖切換 | `ZONE_LT.watch` 移除 `"rank", "tw", "us", "after"`，僅留 `["watch", "mon", "etf", "tools"]` |
| `watch/monitor`（監控與提醒，短名 `監控提醒`） | `monPaneSeg`：`mon`（盤中監控）／`alert`（我的提醒：到價、指標規則、事件提醒） | 不變 | PR② `G3`「提醒」動作預填代號導向此頁或展開個股 `#alertBox` |
| `watch/etf`（ETF） | 分類篩選、規模／績效排行、年化績效排行（`ann`）、台／美 ETF | 不變 | — |
| `watch/tools`（盯盤工具） | `WATCH_TOOLS_VIEWS`：`multi`（多股同看）／`notes`（個股筆記）／`sync`（備份同步與推播） | PR① 不變（`E3` 獨立拆案） | PR② `G3`「多圖」動作加入代號並可開 `watch/tools/multi` |

#### (3) 研究（`research`）

| L2 入口（`sub`） | 現行 L3 結構 | IA-B 2.0 目標 L3 結構 | 變更說明與程式落點 |
|---|---|---|---|
| `research/screen`（選股） | `SCR_IA_CATS` 5 分組（`watch.html:3062-3068`）：<br>• `overview`（總覽：`smart`）<br>• `filter`（條件選股：`combo`、`custom`）<br>• `rank`（評分強弱：`score`〔L5 內切換 綜合評分／**多因子**〕、`rs`）<br>• `backtest`（訊號回測：`sig`）<br>• `themes`（主題快篩：`hot`、`kline`、`tech`、`fund`、`theme`、`chips`） | **`mf`（多因子）升至 L4 與 `score`/`rs` 平級**：<br>• `SCR_GROUPS` 新增 `["mf", "多因子"]`（置於 `score` 與 `rs` 之間）<br>• `SCR_IA_CATS` 的 `rank` 分組改為 `["rank", "評分強弱", ["score", "mf", "rs"]]`<br>• 進入 `score`（綜合評分）時不再顯示 L5「評分方式（綜合評分／多因子）」第二排切換列；直接顯示強勢／弱勢排行<br>• 進入 `mf` 直接渲染 `toolsBody("mf")` | 1. 路由 `#research/screen/mf` 成為一等公民路由，可被書籤、釘選與搜尋直達。<br>2. 舊鍵 `watch:scm === "factor"` 相容：首次透過預設／舊入口進入 `score` 且未指定子頁時，若使用者曾存 `watch:scm === "factor"` 且尚無 `nav:v1:scrG` 記錄，可自動導向 `mf`（只讀不刪 `watch:scm`）。<br>3. `BT_LINKS`（`watch.html:3053`）文案同步將「大戶國會」更新為「機構與大戶申報」。 |
| `research/earnings`（財報） | `ER_IA_GROUPS.tw`（`earn.js:12-18`）：<br>• `ovw`（總覽行事曆：`sum`、`cal`）<br>• `rank`（業績排行：`rev`、`streak`、`eps`、`pm`、`turn`、`ind`）<br>• `cmp`（持股與比較：`my`、`cmp`、`map`）<br>• `study`（進階研究：`evt`、`learn`）<br>`ER_IA_GROUPS.us`：`cal`／`surp`／`study` | 在台股 `rank`（業績排行）分組新增 **3 項盤後基本面排行**（來源 `data/market/after.json`）：<br>• **`mcap`（市值排行）** ← `after.js` `r:mcap`<br>• **`afrev`（營收總表）** ← `after.js` `r:rev`（與既有 `rev`「月營收」分工說明見 §3.2）<br>• **`div`（股利估值榜）** ← `after.js` `r:div`（殖利率／低本益比／低淨值比）<br>`ER_IA_GROUPS.us` 不變 | 1. 新增子路由：`#research/earnings/mcap`、`#research/earnings/afrev`、`#research/earnings/div`。<br>2. 在 `earn.js` 選中此三頁時呼叫 `loadAfter()`（若未載入），並複用 `after.js` 的排行表格與 `tabs` 切換元件，點股票可直接開個股面板。<br>3. 獨立版 `watch.html` 的 `ER_VIEWS.tw` 可選擇性保留或同列於「排行」分組，而 `after.js` 獨立版 `AF_MENU` 仍完整保留 9 榜不中斷舊習慣。 |
| `research/supply`（供應鏈） | 題材地圖（`themes`）、產業網絡（`network`）、圖解畫廊（`gallery`）、關聯個股（`rel`）、產業新聞（`news`）、收藏（`fav`） | 不變 | — |
| `research/congress`（**機構與大戶申報**，短名 **`大戶申報`**） | 標籤原為「大戶國會」；IA 分組：`美股`（美國國會 `home`、13F 機構 `f13`）／`台股`（台灣政治人物 `tw`、內部人 `ins`、千張大戶 `tdcc`）／`彙整`（大戶共識 `cons`、我的追蹤 `fol`） | **路由 `id: "congress"` 與 `#lTabs [data-l="cong"]` 不變**；<br>• `ZONES.research.items`：`{ id: "congress", label: "機構與大戶申報", short: "大戶申報" }`<br>• `renderCong()` 主標題由「大戶與國會情報」改為「機構與大戶申報」，副標補列涵蓋範圍「13F／美國國會／台灣政治人物／內部人／千張大戶」<br>• `SHARE.cong`（`watch.html:6983`）、`BT_LINKS`（`watch.html:3053`）、`tools.js:1125, 1149`、`NAV_SYN`（保留「大戶國會」作為搜尋別名）同步更新 | 保留「大戶國會」「國會」「議員」於 `NAV_SYN["research/congress"]`，確保既有使用者搜尋「大戶國會」仍可命中 |
| `research/podcast`（財經節目） | `latest`（最新摘要）／`cons`（節目共識）／`rank`（來賓與節目追蹤）／`follow`（追蹤節目） | **不變（留在研究、維持原名「財經節目」）** | — |

#### (4) 資產（`asset`）與 (5) 學堂（`school`）

| L1 區 | L2 入口與 L3 結構 | IA-B 2.0 變更 |
|---|---|---|
| **資產**（`asset`） | `overview`（總覽／持股損益／屬性分析／組合報告）、`risk`（績效／配置／風險／總經敏感度／融資）、`dividend`（股利現金流／年度報稅彙整）、`journal`（交易紀錄／持股論點／交易日記／模擬交易）、`savings`（存股規劃 `savings.html`，11 子區塊含 `dca`） | PR① 不動結構；PR② 新增路由參數支援從 `G3` 預填代號開 `asset/journal/thesis/<CODE>` 與 `asset/journal/paper/<CODE>`（既有 `asset/journal/tx/<CODE>` 已有先例，見 `watch.html:7153`） |
| **學堂**（`school`） | `learn`（課程）、`lab`（圖表實驗室）、`shot`（AI 截圖診斷）、`practice`（實戰練習：`challenge`／`quiz`／`draw`） | 不變 |

### 2.3 PR① 程式碼核心定義異動清冊（精確對照 `8d76ca9`／程式同 `3303e72`）

| 檔案 | 符號／區塊（現行行號） | PR① 預期異動內容 |
|---|---|---|
| `learner/index.html` | `ZONES`（L5098–5148） | `market.items` 第 3 位插入 `{ id: "rank", label: "市場排行", short: "排行" }`；`watch.items` 移除 `rank`；`research.items` 之 `congress` 改為 `{ id: "congress", label: "機構與大戶申報", short: "大戶申報" }` |
| `learner/index.html` | `NAV_SYN`（L5151–5161） | `watch/rank` 改鍵為 `market/rank`（關鍵字含「排行 熱門排行 漲幅 跌幅 成交量 成交值 熱門 美股熱門」）；`research/congress` 關鍵字補「機構 申報 大戶國會 千張大戶 內部人 13F」；`research/screen` 補「多因子」；`market/tw` 補「興櫃」 |
| `learner/index.html` | `NAV_EXTRA`（L5162–5171） | `"興櫃行情與 EPS"` 路由由 `market/tw/otc/esb` 改為 `market/tw/esb`；新增「多因子選股」`research/screen/mf`、「盤後籌碼排行」`market/flow/afchips`、「市值與股利排行」`research/earnings/mcap` |
| `learner/index.html` | `resolveLegacyPref`（L5201–5224） | L5218 `if (["rank", "tw", "us", "after"].includes(lt))` 由回傳 `"watch/rank"` 改為 `"market/rank"`（`after` 亦可依 `watch:af` 精準導至 `research/earnings/*` 或 `market/flow/afchips/*`，見 §6） |
| `learner/index.html` | `resolveRoute`（L5232–5275） | 新增舊路由轉址規則：`watch/rank` 及所有子路徑 → `market/rank/*`（或 `after` 對應新址，其中 `r:mcap`/`r:rev`/`r:div` 直接解析至 `research/earnings/*`）；`market/tw/otc/esb` 與 `market/official/esb` → `market/tw/esb`（詳見 §6） |
| `learner/index.html` | `markReturn`（L5434–5446）與 `watch-go` 監聽（L5589–5592） | 擴充跨 iframe 訊息協定 `{ type: "watch-go", route, ret?: boolean, replace?: boolean, stock?: { code, dtab?, dsub? } }`：<br>• 當 `e.data.ret === true` 時，外層先呼叫 `markReturn({ force: true, ...(stock ? { stock } : {}) })` 再 `goTab(e.data.route)`（**必帶 `force: true`**，以明確穿越 L5439 `CUR_ZONE === "watch"` 既有保護條件，確保從市場／看盤／研究任一區跨區皆能正確保存 `NAV_RET` 與來源子頁／個股）。<br>• 當 `e.data.replace === true`（用於舊狀態內部轉址）時，外層呼叫 `switchTab` 並以 `history.replaceState` 取代歷史紀錄，避免上一頁陷入重導迴圈。 |
| `learner/watch.html` | `ZONE_LT`、`ltZone`、`inMode`（L1401–1414） | `ZONE_LT.market` 改為 `["today", "mkt", "rank", "us", "money"]`；`ZONE_LT.watch` 改為 `["watch", "mon", "etf", "tools"]`（IA 模式不再納入已移除的 `"tw"` 與 `"after"`）。<br>**關鍵相容修正**：`inMode(lt)`（L1407）於 `IA_B` 模式改為嚴格檢查 `!!ZONE_LT[MODE]?.includes(lt)`（不依賴 `ltZone` L1403 的 `|| "watch"` 預設值），避免舊 `nav:v1:wlt:watch="after"` 或 `"tw"` 被誤判屬於 `watch` 而未降級。若因舊入口觸發 `tw`/`after`，立即依 §6.1 正規化轉址，IA 模式永不渲染舊 `after` 分頁亦不寫入 `nav:v1:wlt:*`。 |
| `learner/watch.html` | `#lTabs`（L1197） | 保留全部 14 個 `data-l` 值不變（含 `data-l="rank"` 與 `data-l="cong"`，保護 `watch:tabcfg`）；`[data-l="cong"]` 顯示文字可改為「大戶申報」，`[data-l="rank"]` 獨立版維持「熱門排行」或「市場排行」（須同步核對 `tabcfg.test.mjs`） |
| `learner/watch.html` | `visibleCodes`（L1568）、`loadHot`（L1817–1824）、`rankHub`（L2115）、`setLt`（L2136–2138）、`renderList0`（L2380–2397） | IA 模式 `rankHub()` 僅渲染 `[["rank", "台股排行"], ["us", "美股熱門"]]`；若 IA 模式進入 `tw` 自動正規化為 `W.lt = "rank"` 且 `W.rankType = "value"`；獨立版維持原 4 鈕。<br>• **快取共用與去重**：`loadHot("tw")` 與 `loadHot("rank")`（`W.rankType === "value"`）同步對映 `W.hot.tw` 與 `W.hot["rank:value"]`，並做同 URL in-flight 請求去重，保留 `W.hot.tw` 供 `scanUniverse()`（L3073）使用且不重複請求。<br>• **輪詢筆數**：IA 模式 `rank` 維持 `visibleCodes()` 前 30 檔上限（整體 40 檔含指數與提醒）。<br>• **狀態記憶**：`setLt` 在 IA 模式對 `rank`/`us` 寫入新鍵 `nav:v2:mktRank`（不動 `nav:v1:watchRank`）；對 `mkt` 寫入 `nav:v1:mktTw` 時允許 `"esb"`（不寫入 `watch:mkReg`）。 |
| `learner/watch.html` | `iaState`（L2251–2275） | L2261 `rank`/`us` 回傳 `{ zone: "market", sub: "rank", lt }`；L2256 `mkt` 當 `W.mkReg === "esb"` 回傳 `{ zone: "market", sub: "tw", lt }`。<br>**禁止跨區回報**：`IA_B` 模式下不在市場區停留於 `after` 或由 `iaState()` 回報 `research/earnings`；凡跨區需求一律由外層 `resolveRoute` 或 iframe `post({ type: "watch-go", route, ... })` 切換區域，確保外層導覽高亮與 iframe 畫面嚴格一致。 |
| `learner/watch.html` | `data-iago` 委派點擊（L3058–3059） | 支援選用屬性 `data-iaret="1"`；嵌入模式點擊時送出 `post({ type: "watch-go", route: r, ...(b.dataset.iaret ? { ret: true } : {}) })`，供跨區捷徑（如空自選清單前往市場排行）帶出外層 `‹ 回原頁` |
| `learner/watch.html` | `SCR_GROUPS` / `SCR_IA_CATS` / `renderScreen`（L3060–3140） | `SCR_GROUPS` 加入 `["mf", "多因子"]`；`SCR_IA_CATS` `rank` 改為 `["score", "mf", "rs"]`；`g === "mf"` 直接渲染 `toolsBody("mf")`；`g === "score"` 在 IA 模式移除 L5 切換列（獨立版維持相容，見 §5） |
| `learner/watch.html` | `renderMoney`（L3981–3991）、`mfRefresh`（L2420）與點擊監聽（L4264–4290） | IA 模式 `mvOpts` 加入 `["afchips", "盤後籌碼榜"]`，渲染 `afFlowChipsHtml()`（來自 `after.js`）；`mfRefresh` 支援 `afchips` 呼叫 `loadAfter(true)`；同步新增 `[data-afchip]` 切換監聽 |
| `learner/watch.html` | `MK_TW_OPTS` / `renderMkt` / `mktRefresh` / `data-mk`（L1432, L2418, L5348–5364, L5498） | `MK_TW_OPTS` 加入 `["esb", "興櫃"]`；L5362 延遲載入 `mkx` 條件擴充納入 `"esb"`（含 `otc`/`lst`/`esb`/`off`）；`IA_B && W.mkReg === "esb"` 呼叫 `renderEsb(top)`（由 `tpex.js` 匯出）；L2418 `mktRefresh` 補 `esb: f => Promise.all([offLoad(f), otcLoad(f)])`；L5498 僅 `IA_B` 存 `nav:v1:mktTw` 時允許 `"esb"`，**L1432 `watch:mkReg` 允許值與獨立版 `renderMkt` 維持原狀不新增 `"esb"`** |
| `learner/watch.html` | `applyIaRoute` / `routeOf`（L7008–7215） | 新增 `market/rank`、`market/tw/esb`、`market/flow/afchips/*`、`research/screen/mf`、`research/earnings/{mcap,afrev,div}`；保留所有舊路徑轉址，並嚴格區分 `IA_B` 與獨立版 `!IA_B` 的落地規則（詳見 §6） |
| `learner/after.js` | `AF_MENU_IA`、`afFlowOn`（L44）、`loadAfter`（L51）、`afterInit`（L162–175） | `after.js` 為同步預載腳本（`watch.html:1386`）。新增共用函式 `afRankPanelHtml(rankId)` 與 `afFlowChipsHtml()`；擴充 `loadAfter()` 重繪條件與 `afterInit()` 的 `[data-aft]` 點擊監聽（不可再於 L166 因 `W.lt !== "after"` 提早 return），讓 `money/afchips`（6 榜）與 `earn/{mcap,afrev,div}`（3 榜）皆可正常切換子分頁；獨立版 `AF_MENU` 與 `renderAfter()` 100% 不變 |
| `learner/tpex.js` | `otcViews`（L18–21）、`otcLoad`（L35）、`renderOtc`（L58–75） | IA 模式 `otcViews(MKX.otc)` 過濾掉 `"esb"`（與 `"chip"` 相同）；L35 重繪條件補上 `k === "otc" && W.mkReg === "esb"`；新增 `renderEsb(top)` 承接 `IA_B && W.mkReg === "esb"`（合併 `offFlowPanel("esb")` ＋ `otcEsbHtml(D)`）。獨立版 `otcViews` 仍保留 `"esb"` |
| `learner/earn.js` | `ER_VIEWS`、`ER_IA_GROUPS`（L9–24）、`renderEarnBody` | `ER_IA_GROUPS.tw` 的 `rank` 組加入 `mcap`、`afrev`、`div`；對應視圖呼叫 `loadAfter()` 並以 `"mcap"`、`"rev"`、`"div"` 呼叫 `afRankPanelHtml()` |
| `learner/official.js` | `offLoad`（L23）、`renderOff`（L61） | L23 `onEsb` 判斷改為支援 `W.mkReg === "esb"`（及獨立版 `otc`+`esb`）；L61 `iaLinks` 連結改指 `market/tw/esb` |

---

## 3. `after.js`、`tpex.js`、`oapi.js` 逐項分類與歸屬表

### 3.1 `after.js` 全部項目逐一歸屬（資料來源：`data/market/after.json`）

- **資料管線**：由 `.github/workflows/market-after.yml` 每個交易日 **17:40 與 21:30（台灣時間）** 執行 `scripts/market-after.mjs` 產出 `learner/data/market/after.json`（近 60 交易日大盤法人／資券歷史＋最新交易日 9 組排行，每分頁前 40 名）。
- **本階段原則**：**不改動 `scripts/market-after.mjs`、`market-after.yml` 或 `after.json` 結構**，僅調整前端呈現歸屬與路由。獨立版 `watch.html` 保留完整 `AF_MENU`。

#### (A) 9 組盤後個股排行（原 `AF_MENU[1]`）

| # | `after.js` 鍵 | 榜單名稱 | 涵蓋範圍與資料來源（`market-after.mjs`） | 內部子分頁 `tabs`（欄位） | 新歸屬（IA-B 2.0） | 目標標準路由 | 舊路由轉接 |
|---|---|---|---|---|---|---|---|
| 1 | `r:mcap` | 市值排行 | 上市櫃普通股，不含 ETF（收盤價 × 已發行股數） | `cap` 市值（`cap, v`） | **研究 › 財報 › 業績排行 › 市值排行** | `#research/earnings/mcap` | `#watch/rank/after/r:mcap` → `#research/earnings/mcap` |
| 2 | `r:rev` | 營收總表排行 | 上市櫃月營收（`t187ap05_L/O`；年增／月增／累計年增限月營收 ≥ 1 億） | `yoy` 年增率、`mom` 月增率、`cum` 累計年增、`rv` 營收最高（`rev, yoy, mom, cum`） | **研究 › 財報 › 業績排行 › 營收總表** | `#research/earnings/afrev` | `#watch/rank/after/r:rev` → `#research/earnings/afrev` |
| 3 | `r:div` | 股利總表排行 | 上市股票（證交所 `BWIBBU_ALL`，限日成交量 ≥ 300 張） | `dy` 殖利率最高、`pe` 本益比最低、`pb` 淨值比最低（`dy, pe, pb`） | **研究 › 財報 › 業績排行 › 股利估值榜** | `#research/earnings/div` | `#watch/rank/after/r:div` → `#research/earnings/div` |
| 4 | `r:chips` | 籌碼總覽排行 | 上市櫃三大法人合計買賣超＋融資融券增減（`T86`/`tpex`/`MI_MARGN`） | `ab` 法人買超、`as` 法人賣超（`f, t, d, a, mc, sc`） | **市場 › 資金籌碼 › 盤後籌碼榜 › 籌碼總覽** | `#market/flow/afchips/chips` | `#watch/rank/after/r:chips` → `#market/flow/afchips/chips` |
| 5 | `r:inst` | 法人買賣超排行 | 上市櫃外資／投信／自營／合計張數與估算金額（億元） | `fb/fs` 外資、`tb/ts` 投信、`db/ds` 自營、`abA/asA` 合計金額（共 8 tab） | **市場 › 資金籌碼 › 盤後籌碼榜 › 法人買賣超** | `#market/flow/afchips/inst` | `#watch/rank/after/r:inst` → `#market/flow/afchips/inst` |
| 6 | `r:hold` | 法人持股排行 | 上市全體外資及陸資持股比率與日增減（`MI_QFIIS`） | `fr` 外資持股最高、`fru` 持股比率增加、`frd` 持股比率減少（`fr, frc`） | **市場 › 資金籌碼 › 盤後籌碼榜 › 法人持股** | `#market/flow/afchips/hold` | `#watch/rank/after/r:hold` → `#market/flow/afchips/hold` |
| 7 | `r:vs` | 法人散戶對做 | 上市櫃三大法人合計與融資增減反向，依兩邊較小張數排序 | `ib` 法人買・散戶賣、`is` 法人賣・散戶買（`a, mc`） | **市場 › 資金籌碼 › 盤後籌碼榜 › 法人散戶對做** | `#market/flow/afchips/vs` | `#watch/rank/after/r:vs` → `#market/flow/afchips/vs` |
| 8 | `r:ty` | 土洋法人對做 | 上市櫃外資與投信方向相反，依兩邊較小張數排序 | `fbt` 外資買・投信賣、`tbf` 投信買・外資賣（`f, t`） | **市場 › 資金籌碼 › 盤後籌碼榜 › 土洋法人對做** | `#market/flow/afchips/ty` | `#watch/rank/after/r:ty` → `#market/flow/afchips/ty` |
| 9 | `r:mg` | 資券增減排行 | 上市櫃融資融券單日增減張數與券資比（融資餘額 ≥ 1000 張） | `mu` 融資增、`md` 融資減、`su` 融券增、`sd` 融券減、`sr` 券資比最高（共 5 tab） | **市場 › 資金籌碼 › 盤後籌碼榜 › 資券增減** | `#market/flow/afchips/mg` | `#watch/rank/after/r:mg` → `#market/flow/afchips/mg` |

#### (B) `after.js` 其餘非個股榜單項目（原 `AF_MENU[0]/[2]/[3]` 與 `AF_MENU_IA[1]`）

| 項目鍵 | 名稱 | IA-B 現行位置 | IA-B 2.0 歸屬（確認不重複） |
|---|---|---|---|
| `sum` | 法人資料總表（含期貨淨未平倉） | `market/flow/inst/sum`（`afFlowPanelHtml`） | 維持 `market/flow/inst/sum`（PR③a 將期貨 OI 同步整合至期權籌碼卡） |
| `inst` | 大盤三大法人買賣超金額（20 日歷史） | `market/flow/inst/inst` | 維持 `market/flow/inst/inst` |
| `margin` | 大盤融資融券餘額（60 日歷史＋個股排行） | `market/flow/inst/margin` | 維持 `market/flow/inst/margin` |
| `fr` | 外資持股（類股比率、前 20 名、增減） | `market/flow/inst/fr` | 維持 `market/flow/inst/fr` |
| `chipx` | 籌碼動向（借券、當沖、Put/Call、台指選 OI） | `market/flow/chips` | 維持 `market/flow/chips` |
| `go:etfann` | ETF 績效（年化）排行 | `watch/etf/ann` | 維持 `watch/etf/ann` |
| `go:mkt` | 台股大盤分析 | `market/tw` | 維持 `market/tw` |

### 3.2 `research/earnings` 內「月營收（`rev`）」與「營收總表（`afrev`）」分工說明

`earn.js` 既有 `rev`（資料來自即時 `/api/oapi?earn=1`，可按產業別篩選、含「產業第幾名」、點列展開 24 個月營收走勢）與 `after.js` `r:rev`（來自盤後 `after.json`，直接帶入當日收盤價與漲跌幅、並提供 4 組快速 Top 40 排行表）資料源與互動形式互補：
- PR① 先並列於 `研究 › 財報 › 業績排行`（標籤明確區分為「月營收（含產業排名）」與「營收總表（盤後 Top 40）」），確保資訊零遺失、不改寫排程。
- 若後續實測發現使用者只需單一入口，可另案評估合併。

### 3.3 `tpex.js` 上市 10 頁＋櫃買 11 頁逐項歸屬

資料來源：`data/twse.json`（`scripts/twse-daily.mjs`，17:35／21:55 更新）與 `data/tpex.json`（`scripts/tpex-daily.mjs`，17:25／21:45 更新）。

| 市場 | `view` 鍵 | 名稱 | IA-B 現行位置 | IA-B 2.0 歸屬 | 獨立版 `watch.html` |
|---|---|---|---|---|---|
| 上市（`lst`） | `ix`, `sec`, `vol`, `rev`, `hi`, `fc`, `dir`, `wt`, `sus`（共 9 頁） | 指數、類股、量值、產業營收、營收創新高、財測、董監、權證、暫停預告 | `market/tw/lst/<v>` | 維持 `market/tw/lst/<v>`（9 頁） | 維持（含 `chip` 共 10 頁） |
| 上市（`lst`） | `chip` | 籌碼（純轉址頁） | IA 模式已過濾，舊網址轉 `market/flow/inst` | 維持已移除＋舊網址轉 `market/flow/inst` | 維持（跳轉 `after`） |
| 櫃買（`otc`） | `ix`, `vol`, `rev`, `hi`, `fc`, `dir`, `wt`, `sus`, `gold`, `cb`（共 10 頁） | 指數、量值、產業營收、營收創新高、財測、董監、權證、暫停預告、黃金、可轉債 | `market/tw/otc/<v>` | 維持 `market/tw/otc/<v>`（10 頁） | 維持（含 `esb` 共 11 頁） |
| **櫃買 → 興櫃** | **`esb`** | **興櫃行情與 EPS** | 原掛在 `market/tw/otc/esb`（合併 `offFlowPanel("esb")` + `otcEsbHtml`） | **升級為 `market/tw/esb`（與大盤總覽／上市／櫃買平級）**；自 IA 模式 `otcViews` 移除 | 獨立版 `otc` 仍保留 `esb` 分頁（不破壞舊習慣）；`watch:mkReg` **不新增 `"esb"`**，收到 `#market/tw/esb` 時落地於 `mkReg = "otc"`＋`OTC("otc").view = "esb"` |

### 3.4 `oapi.js`（368 份官方 OpenAPI 資料表）歸屬確認

- **盤點結果**（`learner/oapi.js` 實測）：共 **368 份**（上市 143 份、上櫃 225 份），涵蓋 10 分類：行情交易（88）、債券基金黃金（52）、財報營收（46）、ESG（37）、董監股東（35）、公告與處置（32）、指數（25）、權證（23）、新上市櫃（18）、券商（12），其中 270 份含個股代號欄。
- **IA-B 2.0 決策**：**維持現狀、不拆分、不列入 PR①**。
  - 主入口：`市場 › 官方公告 › OpenAPI 原始表`（`#market/official/oapi`）。
  - 輔助入口：全站搜尋（`NAV_EXTRA`「官方開放資料」）、個股面板「財務 › 官方資料」、獨立版 `watch.html`「盯盤工具 › 官方資料」。

---

## 4. 完整 `localStorage` 鍵名盤點與相容策略

### 4.1 儲存層前綴與相容總原則

1. **統一前綴機制**：`learner/core.js:6-9` 的 `store.get(k, d)`／`store.set(k, v)` 一律讀寫 `localStorage["kline:" + k]`。下表同時標註「傳入 `store` 的邏輯鍵」與「實際 `localStorage` 完整鍵名」。
2. **最高紅線（`AGENTS.md`）**：
   - **禁止**呼叫 `localStorage.clear()`、刪除舊鍵、重建或強制遷移覆寫既有用戶資料鍵。
   - 任何無法對應新介面選項的舊值，一律在**讀取端記憶體降級（read-only fallback）**，絕不寫回破壞舊鍵（特別是獨立版 `watch.html` 仍仰賴的 `kline:watch:*` 鍵）。
   - 新增持久化狀態一律採用**獨立前綴與版本號**（例如 `nav:v2:*`、`kchart:v1:*`、`watch:v1:*`）。
3. **雲端同步注意**：`learner/tools.js:761-811` 的 `syncPack()`／`syncImport()` 會同步指定鍵且有 150KB 配對容量上限；新增小型設定鍵須確認是否納入同步清單（預設不把暫存快取如 `watch:stocks2`、`watch:yld` 納入）。

### 4.2 表 A：IA-B 2.0 直接受影響的導覽與狀態鍵（逐鍵相容契約）

| 實際 `localStorage` 鍵名 | `store` 邏輯鍵 | 讀寫位置（`3303e72`） | 格式／現行值域 | IA-B 2.0（PR①）讀寫契約與無損相容策略 |
|---|---|---|---|---|
| `kline:nav:v1:zone` | `nav:v1:zone` | `index.html:5226, 5358` | `"market" \| "watch" \| "research" \| "asset" \| "school"` | **不變**。五區 key 完全不改名 |
| `kline:nav:v1:subs` | `nav:v1:subs` | `index.html:5182, 5360` | `{ [zone]: subId }` | **讀相容**：既有用戶可能存有 `{ watch: "rank" }`；`subMem("watch")`（L5197）已檢核 `ZONES[z].items.some(x => x.id === s)`，自動安全降級至 `"list"`，僅於下次使用者主動切換子頁時覆寫 `subs.watch`，不強制清除 |
| `kline:nav:v1:pins` | `nav:v1:pins` | `index.html:5491, 5494` | `Array<{ r: string, t: string }>`（上限 5） | **高度關鍵**：`pinsGet()`（L5492）以 `resolveRoute(x.r)` 過濾項目！既有用戶若釘選 `watch/rank`、`watch/rank/after`、`market/tw/otc/esb` 或 `research/congress`，`resolveRoute()` **必須持續回傳有效物件**（轉導至新位置），確保釘選按鈕不消失、點擊可正常開啟且 `aria-current="page"` 比對正規化後路徑 |
| `kline:nav:v1:practice` | `nav:v1:practice` | `index.html:5184, 5361` | `"challenge" \| "quiz" \| "draw"` | **不變** |
| `kline:nav:v1:wlt:market`<br>`kline:nav:v1:wlt:watch`<br>`kline:nav:v1:wlt:research`<br>`kline:nav:v1:wlt:asset` | `nav:v1:wlt:<zone>` | `watch.html:1408, 1411, 2134` | `W.lt` 字串（各區最後開啟的子頁） | **讀相容（嚴格白名單）**：既有用戶 `nav:v1:wlt:watch` 可能存 `"rank"`、`"tw"`、`"us"` 或 `"after"`。`ZONE_LT.watch` 移除這四者且 `ZONE_LT.market` 不納入 `"tw"`／`"after"`；同時 `inMode(v)`（L1407）於 `IA_B` 改為嚴格檢查 `!!ZONE_LT[MODE]?.includes(v)`（不依賴 `ltZone` 的 `|| "watch"` 預設），確保舊值在任何分區皆安全退回 `ZONE_DEF`，絕不呈現已移除分頁、亦不刪除原鍵 |
| `kline:nav:v1:watchRank` | `nav:v1:watchRank` | `watch.html:2137, 7073` | `"rank" \| "tw" \| "us" \| "after"` | **只讀後備、不再寫入**：PR① 於 `market/rank` 改以新鍵 `kline:nav:v2:mktRank` 記憶（值域 `"rank" \| "us"`）。若 `nav:v2:mktRank` 尚未寫入，讀取 `nav:v1:watchRank`：`us` → `"us"`，`rank`/`tw`/`after` → `"rank"`（若原為 `tw` 則該次預設以 `value` 排序，不覆寫 `watch:rank`），不動舊鍵 |
| `kline:watch:tabcfg` | `watch:tabcfg` | `watch.html:1912, 1925` | `{ order: string[], hide: string[] }` | **高度關鍵（獨立版／PWA 專用）**：`#lTabs` 所有按鈕 `data-l`（特別是 `data-l="rank"`、`data-l="cong"`）**必須完整保留原 ID**，不得改為其他 `data-l`，以免既有用戶的自訂排序與隱藏清單失效（須通過 `tests/e2e/tabcfg.test.mjs`） |
| `kline:watch:lt`<br>`kline:watch:lt:intel` | `watch:lt`<br>`watch:lt:intel` | `watch.html:1408, 1412, 2134`<br>`index.html:5206, 5210` | 獨立版／舊版分頁記憶 | **只讀後備（IA 模式）／照常讀寫（獨立版）**：更新 `index.html:5218` `resolveLegacyPref`，使舊 `watch:lt` 為 `rank`/`tw`/`us`/`after` 時改對應 `market/rank`（不再指回已移出的 `watch/rank`） |
| `kline:tab`<br>`kline:schoolTab` | `tab`<br>`schoolTab` | `index.html:5186, 5194, 5203, 5228` | 舊版外層分頁記憶 | **只讀後備，絕不寫入／刪除** |
| `kline:watch:rank` | `watch:rank` | `watch.html:1422, 2445, 5475, 7068` | `"gain" \| "loss" \| "volume" \| "value" \| "foreign" \| "trust"` | **不變**：合併原 `tw`（台股熱門）進 `rankType === "value"` 後，既有排序偏好完全相容 |
| `kline:watch:us`<br>`kline:watch:usHot` | `watch:us`<br>`watch:usHot` | `watch.html:1422, 1432, 2444, 5470, 5499` | `"active" \| "gain" \| "loss"` | **不變** |
| `kline:nav:v1:afRank` | `nav:v1:afRank` | `after.js:38, 173`<br>`watch.html:5757` | `"menu"` 或 `"r:<id>"` | **只讀後備**：盤後 6 籌碼榜進 `market/flow/afchips` 後，改用新鍵 `kline:nav:v2:flowAfChip`（值域 `"chips" \| "inst" \| "hold" \| "vs" \| "ty" \| "mg"`，預設 `"chips"`）；首次讀取若 `nav:v1:afRank` 為此 6 榜之一可作為預設，不修改舊鍵 |
| `kline:watch:af` | `watch:af` | `after.js:41, 173`<br>`tpex.js:46`、`tools.js:299` | 獨立版盤後選單狀態 | **獨立版維持原樣讀寫**；IA 模式只讀不寫 |
| `kline:nav:v1:afFrM`<br>`kline:watch:affrm` | `nav:v1:afFrM`<br>`watch:affrm` | `after.js:148, 165` | `"上市" \| "上櫃"` | **不變** |
| `kline:nav:v1:mktTw`<br>`kline:watch:mkReg` | `nav:v1:mktTw`<br>`watch:mkReg` | `watch.html:1432, 2136, 5498, 7029`<br>`after.js:169` | `nav:v1:mktTw` 原 `"tw" \| "lst" \| "otc"`；`watch:mkReg` 原 `"tw" \| "lst" \| "otc" \| "off" \| "us" \| "gl" \| "macro" \| "news" \| "poly"` | **僅 `nav:v1:mktTw` 擴充、`watch:mkReg` 值域不變（P2-2）**：主站 IA-B 的 `nav:v1:mktTw` 新增允許 `"esb"`（相容舊值 `"tw"/"lst"/"otc"`）；獨立版／PWA 的 `watch:mkReg`（`watch.html:1432`）**嚴格維持原允許值域、不新增 `"esb"`**，避免獨立版寫入 `"esb"` 而進入無渲染路徑的異常狀態（獨立版興櫃維持 `mkReg="otc"`＋`OTC("otc").view="esb"`） |
| `kline:nav:v1:mktGl` | `nav:v1:mktGl` | `watch.html:2136, 5498, 7034` | `"us" \| "gl" \| "macro" \| "news" \| "poly"` | **不變** |
| `kline:nav:v1:mkx:otc`<br>`kline:nav:v1:mkx:lst`<br>`kline:watch:otc`<br>`kline:watch:lst` | `nav:v1:mkx:otc/lst`<br>`watch:otc/lst` | `tpex.js:24-29` | `{ view, rng, tr, esb }` | **自動降級相容**：既有用戶若在 `nav:v1:mkx:otc` 存有 `view: "esb"`，當 `otcViews` 在 IA 模式移除 `"esb"` 後，`tpex.js:26` 現有檢核 `!otcViews(MKX[k]).some(...)` 會自動退回 `"ix"`，不報錯且不破壞獨立版 `watch:otc` |
| `kline:nav:v1:flowv`<br>`kline:watch:mfv` | `nav:v1:flowv`<br>`watch:mfv` | `watch.html:1436, 4289, 7016`<br>`after.js:171-172`、`tpex.js:42-43` | IA 原 `"bubble" \| "rank" \| "inst" \| "chips"` | **擴充值域**：IA 模式 `nav:v1:flowv` 新增允許 `"afchips"`（PR③a 若新增期權卡子頁再評估是否加值或納於 `chips` 內）；`watch:mfv` 維持獨立版值域不變 |
| `kline:nav:v1:flowInst`<br>`kline:nav:v1:flowChips` | `nav:v1:flowInst`<br>`nav:v1:flowChips` | `watch.html:1436, 4265-4266, 7016-7017` | `inst`: `sum/inst/margin/fr`<br>`chips`: `overview/broker/block` | **不變**（PR③a 若於 `chips` 新增 `"deriv"` 子分頁，同樣採向後相容擴充） |
| `kline:nav:v1:offMode`<br>`kline:nav:v1:off`<br>`kline:watch:off` | `nav:v1:offMode`<br>`nav:v1:off`<br>`watch:off` | `watch.html:1432, 5497, 7047`<br>`official.js:11, 16`、`oapi.js:456` | `offMode`: `"ann" \| "oapi"`<br>`off`: `{ view, scope, esb, mg }` | **不變**；`esb` 子狀態欄位（`O.esb`：漲幅／跌幅／成交量等）在 `market/tw/esb` 繼續沿用 `offFlowPanel("esb")` 讀寫 |
| `kline:nav:v1:scrG`<br>`kline:watch:scrg` | `nav:v1:scrG`<br>`watch:scrg` | `watch.html:1430, 3170, 5476, 7100` | `SCR_GROUPS` 的 key | **擴充值域**：新增允許 `"mf"`；舊值全數有效 |
| `kline:watch:scm` | `watch:scm` | `watch.html:1427, 3174` | `"rule" \| "factor"` | **只讀後備（IA 模式）／獨立版照舊**：IA 模式將多因子升至 `scrG === "mf"` 後，若使用者沒有 `nav:v1:scrG` 但 `watch:scm === "factor"` 且開啟 `score`，可於記憶體導向 `mf` 呈現，絕不刪除或覆寫 `watch:scm` |
| `kline:nav:v1:earn`<br>`kline:watch:er`<br>`kline:watch:erx` | `nav:v1:earn`<br>`watch:er`<br>`watch:erx` | `earn.js:35-36`、`earnx.js:225` | `{ reg, view, usv, rk, mk, min, big, ind }` | **擴充值域**：`nav:v1:earn.view` 新增允許 `"mcap"`、`"afrev"`、`"div"`；舊值全數相容；若未來退版或進獨立版未支援值須安全退回 `"sum"` |
| `kline:nav:v1:monPane`<br>`kline:nav:v1:watchTool` | `nav:v1:monPane`<br>`nav:v1:watchTool` | `watch.html:1875, 7061, 7086`<br>`tools.js:304, 471-472` | `monPane`: `"mon" \| "alert"`<br>`watchTool`: `"multi" \| "notes" \| "sync"` | **不變** |
| `kline:nav:v1:assetOvw`<br>`kline:nav:v1:assetRisk`<br>`kline:nav:v1:assetDiv`<br>`kline:nav:v1:assetJournal`<br>`kline:watch:hv` | `nav:v1:asset*`<br>`watch:hv` | `watch.html:2463-2469, 7139-7156` | 資產四區子頁記憶與獨立版庫存分頁 | **不變**；`watch:hv` 依既定規則在 IA 模式只讀不寫 |

### 4.3 表 B：全站其他既有資料鍵彙整（PR① 零修改／零清除清單）

經全量掃描 `learner/*.html` 與 `learner/*.js` 確認，以下所有領域資料鍵於 PR① 完全不更動；PR②／PR③ 僅依 §7 規定之授權範圍操作對應目標鍵：

| 領域 | 實際 `localStorage` 鍵名（註記直讀或 `store` 前綴） | 備註 |
|---|---|---|
| **自選與報價設定** | `kline:watch:groups`, `kline:watch:list`, `kline:watch:gi`, `kline:watch:names`, `kline:watch:sort`, `kline:watch:last`, `kline:watch:recent`, `kline:watch:onbOff`, `kline:watch:mine` | PR② `G3`「加自選」透過既有 `addTo()` + `saveGroups()` 讀寫 `groups/gi/names` |
| **真實庫存與交易帳本** | `kline:pf:v1`, `kline:pf:recon:v1`, `kline:pf:thesis:v1`, `kline:pf:targets:v1` (`RB_KEY`), `kline:pf:margin:v1` (`MG_KEY`), `kline:watch:hold`, `kline:watch:hfee`, `kline:watch:hdiv`, `kline:watch:hdisc`, `kline:watch:hm`, `kline:watch:hrtol` | **鐵律**：`G3`「模擬單」絕不可寫入 `pf:v1`/`pf:recon:v1`/`watch:hold`；「寫論點」僅經 `KLThesis.validateStore` 寫入 `kline:pf:thesis:v1` |
| **監控、提醒、筆記、多圖與模擬單** | `kline:watch:alerts`, `kline:watch:irules`, `kline:watch:irlog`, `kline:watch:evalert`, `kline:watch:evseen`, `kline:watch:multi`, `kline:watch:notes`, `kline:watch:paper`, `kline:watch:journal`, `kline:watch:jrules`, `kline:mon:<date>` (`monKey`) | PR② `G3` 直接操作 `watch:multi`、`watch:alerts`、`watch:paper`（均走既有合法 API） |
| **K 線、技術指標與策略回測** | `kline:watch:k`, `kline:watch:dtab`, `kline:watch:dsub`, `kline:watch:dwide`, `kline:watch:tsd`, `kline:watch:cdp`, `kline:watch:ftab`, `kline:watch:bigk`, `kline:watch:futts2`, `kline:watch:strat`, `kline:watch:stratp`, `kline:watch:stratcfg`, `kline:watch:btopt`, `kline:watch:cmp`, `kline:watch:cov`, `kline:watch:rok`, `kline:watch:goK`, `kline:watch:stcap`, `kline:watch:strisk`, `kline:watch:brr`, `kline:ixlv:v1:on`, `kline:chartH/Log/SubFit/SubH/SubSig/Kt/Mk/SigKinds/SigStrong/SigStrongK`, `kline:indcfg`, `kline:ind:*` | PR③b `G2` 不修改上述鍵，另立新版本鍵 `kline:kchart:v1:events` |
| **市場、資金、選股、財報、供應鏈、申報、節目細項** | `kline:watch:mkM/secM/mkHot/worldR/calK/irtK/irtL/fold:*`, `kline:watch:mfviz/mfviz2/mfflow/mfbw/bop/bopv`, `kline:watch:etf/etfper/etfannmk/etfs/etfann`, `kline:watch:scan/mfu/mfw/cb/cbs/pref/sigid/sign`, `kline:watch:erevt`, `kline:watch:inds/indfav/rel/fheat`, `kline:watch:cview/cbtH/f13v/insv/insW/twoGrp/twoW/twov/twoAmt/tdccV/tdccP/cxRng/cxTdW/follow/folSeen/cw`, `kline:watch:oa`, `kline:watch:today`, `kline:pod:prefs/sums/hide/follows/feed:*` | 維持原樣 |
| **存股試算與學堂進度** | `stock-lev-sim-v2`（直讀）, `kline:savx`（直讀）, `kline:divcalc`（直讀）, `kline:savopen`（直讀）, `kline:done/doneIds/lessonId/lessonSrc/lessonCode/ctOpen/labStrat/labSeed/btCap/btLot/btBuy/btSell/btRep/lxSet/best/chStat/chWrong/chalSrc/quizBest/quizStat/wrongQ/drMode/drSrc/drawHist/daily/dailyStreak/kPer/kMin/intraOpen/livePaused/proWait` | 維持原樣 |
| **外觀、同步與暫存** | `kline:theme`, `kline:font`, `kline:big`, `kline:style`, `kline:heroHide`, `kline:heroOpen`, `kline-sync`（直讀，無 `kline:` 前綴）, `kline:mcai:v2`（直讀）, `kline:watch:stocks2`, `kline:watch:yld`, `kline:watch:errs`, `kline:watch:gxopen` | 維持原樣 |

### 4.4 表 C：IA-B 2.0 各階段新增鍵命名規範（獨立前綴＋版本號）

| 階段 | 實際 `localStorage` 鍵名 | `store` 邏輯鍵 | 格式與預設值 | 說明 |
|---|---|---|---|---|
| **PR①** | `kline:nav:v2:mktRank` | `nav:v2:mktRank` | `"rank" \| "us"`，預設 `"rank"` | 取代 `nav:v1:watchRank` 記憶「市場 › 市場排行」子頁，保留 `v1` 鍵只讀後備 |
| **PR①** | `kline:nav:v2:flowAfChip` | `nav:v2:flowAfChip` | `"chips" \| "inst" \| "hold" \| "vs" \| "ty" \| "mg"`，預設 `"chips"` | 記憶「市場 › 資金籌碼 › 盤後籌碼榜」所選榜單，保留 `nav:v1:afRank` 只讀後備 |
| **PR③b** | `kline:kchart:v1:events` | `kchart:v1:events` | `{ div: boolean, conf: boolean, rev: boolean }`，預設 `{ div: true, conf: true, rev: false }` | K 線事件標記開關記憶；不影響現有 `chartMk`（型態標記） |
| **PR③c** | `kline:watch:v1:cols` | `watch:v1:cols` | `"quote" \| "val" \| "chips" \| "rev"`，預設 `"quote"` | 自選清單 4 組欄位視圖記憶；不影響 `watch:sort` |

---

## 5. 四種開啟情境導覽規格與返回行為

KLineLab 同一套 `learner/watch.html` 同時承載 4 種執行環境，任何 IA 改動必須全部覆蓋並驗證：

| 情境 | URL 與旗標狀態 | 外層導覽與子分頁 | `tabcfg` 與 `rankHub` 行為 | 返回行為與歷史堆疊 |
|---|---|---|---|---|
| **① 主站內嵌** | `index.html#<route>` 載入 `watch.html?embed=1&ia=b&mode=<zone>&seq=<N>`<br>(`EMBED=true, IA_B=true, MODE=<zone>`) | `#lTabs` 隱藏；外層 `.tabs`（5 區）＋ `#zoneNav`（L2）＋ `#pinBar` 控制；內層 `postIaAt()` 送 `watch-ia-at` 同步高亮與 hash | 遵循 IA-B 2.0 全部新規：<br>• `market/rank` 的 `rankHub` 只顯示「台股排行／美股熱門」<br>• `market/tw` 含平級「興櫃」<br>• `market/flow` 含「盤後籌碼榜」<br>• `research/earnings` 含 3 檔盤後基本面榜<br>• `research/screen` 多因子平級於 L4<br>• `research/congress` 標示「機構與大戶申報」 | 1. **區內操作**（清單 → 個股抽屜、子頁切換）：由 `watch.html` `navPush()`／`#backBtn` 處理。<br>2. **跨區跳轉與「‹ 回原頁」（P2-1）**：iframe 無法直接呼叫外層 `markReturn()`，一律透過 `post({ type: "watch-go", route, ret: true, stock? })` 通知外層；外層 `index.html:5589-5592` 收到 `ret: true` 後先呼叫 `markReturn({ force: true, ...(stock ? { stock } : {}) })`（**必帶 `force: true` 以穿越 `index.html:5439` 對 `CUR_ZONE === "watch"` 之保護條件**），再執行 `goTab(route)`，頂部即顯示 **`‹ 回<來源>`**（`#navBackFab`），一鍵返回原區／原子頁（含個股上下文）。<br>3. **返回狀態生命週期與過期行為**：`NAV_RET` 為外層記憶體狀態——點回原區子頁、手動切換外層分頁／釘選、或**重新整理（F5）**後自然清空失效，不殘留錯誤返回鈕；F5 後留在目標標準 hash 頁正常顯示。<br>4. **跨區舊路由轉址**：由外層 `resolveRoute()` 解析並採 `replaceState`（若由 iframe 內部觸發則送 `post({ type: "watch-go", route, replace: true })` 由外層完成切區），絕不在原區渲染他區子頁，亦避免瀏覽器上一頁陷入重導迴圈。 |
| **② 直接開啟 `watch.html`** | 直接開啟 `/learner/watch.html`（無 `embed=1&ia=b`）<br>(`EMBED=false, IA_B=false, MODE=null`) | `#lTabs` 顯示全部 14 顆分頁按鈕＋搜尋鈕＋`⚙ 自訂` | 1. 維持全部 14 個 `data-l` ID 不變，完整相容 `watch:tabcfg`。<br>2. `rankHub` 維持 4 鈕（台股排行／台股熱門／美股熱門／盤後資料），獨立版 `after.js` 仍可存取全部 `AF_MENU`。<br>3. 若直接開啟帶 IA hash（如 `watch.html#market/rank`、`watch.html#market/tw/esb`、`watch.html#research/screen/mf`），`isRouteHash()` + `applyIaRoute()` 正確落地至獨立版有效視圖（其中 `#market/tw/esb` 落地於 `W.mkReg = "otc"`＋`OTC("otc").view = "esb"`，**絕不將 `"esb"` 寫入 `watch:mkReg`**）。 | 頂部 `.w-top` 顯示內層 `#navBack`（`‹ 返回`，`watch.html:5767-5772`），由 `navSnap()`／`navApply()`／`popstate` 還原 `lt`、個股、子分頁與捲動位置。`navSnap()` 須補記 `mkReg`（維持原值域）、`otc.view`（含 `esb`）、`scrG`（含 `mf`）與 `afView`（獨立版盤後視圖），確保返回不跑回預設分頁。 |
| **③ 已安裝獨立看盤 PWA** | 依 `learner/watch.webmanifest`：`start_url: "./watch.html"`、`scope: "./"`、`display: "standalone"`<br>(`EMBED=false, IA_B=false, MODE=null`) | 與情境 ② 相同，**完全沒有 `index.html` 的外層頂部列與 `#settingsDialog`** | 1. 100% 依賴 `#lTabs`、`watch:tabcfg`、`watch:lt` 與 `watch:af`。<br>2. **針對後續 `E3` 的強制前置條件**：若未來 `E3` 將主站「備份同步／推播」從 `watch/tools/sync` 收進 `index.html` 設定對話框，獨立版／PWA 必須同步提供專屬設定／同步入口（或於獨立版保留 `tools/sync`），絕不可讓 PWA 使用者失去備份與同步功能。 | 獨立視窗無瀏覽器工具列，高度仰賴頂部 `#navBack` 與個股 `#backBtn`／`#dJump`。所有新視圖（`market/tw/esb`、`research/screen/mf` 等）都必須正常寫入 `navPush()` 並顯示 `#navBack`。 |
| **④ 舊書籤、外部深連結、釘選、重整（F5）與上一頁** | 任一舊 URL（`index.html#watch/rank`、`index.html#market/tw/otc/esb` 等）或已存釘選 `nav:v1:pins` | 初次載入經 `index.html` `resolveRoute()` 解析，傳給 iframe `#<watchRoute>`，並由 `watch.html` `applyRoute()`／`applyIaRoute()` 落地 | 見 §6 完整轉接表；**嚴禁**將有效舊連結一律打回首頁 `market/today` | 1. 重整（F5）：網址已是正規化新 hash，重載後留在同一頁與同一子視圖。<br>2. 上一頁（Back）：因為舊 hash 落地時採 `replaceState` 更新 URL，按一次上一頁即可正常回到外部來源或前一頁，不會被彈回重導頁。<br>3. 釘選（`#pinBar`）：點擊既有舊釘選可正確到達新頁，且對應按鈕顯示 `aria-current="page"`。 |

---

## 6. 舊路由、Hash、書籤與釘選完整轉接表

### 6.1 路由轉接總表（PR① 必須全數覆蓋）

| 舊 Hash／書籤／釘選 | 目標標準路由（新 Hash） | 畫面狀態初始化規則 | URL 與歷史行為 |
|---|---|---|---|
| `#watch/rank` | `#market/rank` | `zone="market", sub="rank"`, `W.lt="rank"`（或依 `nav:v2:mktRank` / `nav:v1:watchRank` 落地至 `rank` 或 `us`） | `replaceState` 正規化為 `#market/rank` |
| `#watch/rank/rank` | `#market/rank` | `W.lt="rank"`，保留既有 `W.rankType`（`watch:rank`） | `replaceState` → `#market/rank` |
| `#watch/rank/tw` | `#market/rank/value` | `W.lt="rank"`, `W.rankType="value"`（原台股熱門即成交值排序，不覆寫 `watch:rank` 或僅於本次套用） | `replaceState` → `#market/rank/value` |
| `#watch/rank/us` | `#market/rank/us` | `W.lt="us"`，保留既有 `W.usType`（`watch:us`） | `replaceState` → `#market/rank/us` |
| `#watch/rank/gain`、`/loss`、`/volume`、`/value`、`/foreign`、`/trust` | `#market/rank/<type>` | `W.lt="rank"`, `W.rankType=<type>`, 寫入 `watch:rank` 並觸發 `loadHot("rank")` | `replaceState` → `#market/rank/<type>` |
| `#watch/rank/after` | `#market/flow/afchips` | IA 模式一律不渲染舊 `after` 頁：導向「市場 › 資金籌碼 › 盤後籌碼榜」（預設 `chips`）；若 `nav:v1:afRank` 原存 `r:mcap`/`r:rev`/`r:div`，外層 `resolveRoute` 直接解析至 `research/earnings/{mcap,afrev,div}`（若由 iframe 內部觸發則送 `post({ type: "watch-go", route: "research/earnings/...", replace: true })` 由外層切區） | `replaceState` → 對應新址 |
| `#watch/rank/after/r:mcap`（或 `/mcap`） | `#research/earnings/mcap` | 外層 `resolveRoute` 直接切至 `zone="research", sub="earnings"`；若於 iframe 非研究區觸發則送 `post({ type: "watch-go", route: "research/earnings/mcap", replace: true })`，切入研究區後設 `E.reg="tw", E.view="mcap"` 並呼叫 `loadAfter()`（絕不在市場區渲染或跨區回報 `iaState`） | `replaceState` → `#research/earnings/mcap` |
| `#watch/rank/after/r:rev`（或 `/rev`） | `#research/earnings/afrev` | 同上，由外層切入研究區並設 `E.reg="tw", E.view="afrev"`、呼叫 `loadAfter()` | `replaceState` → `#research/earnings/afrev` |
| `#watch/rank/after/r:div`（或 `/div`） | `#research/earnings/div` | 同上，由外層切入研究區並設 `E.reg="tw", E.view="div"`、呼叫 `loadAfter()` | `replaceState` → `#research/earnings/div` |
| `#watch/rank/after/r:chips`、`/r:inst`、`/r:hold`、`/r:vs`、`/r:ty`、`/r:mg` | `#market/flow/afchips/<id>` | `zone="market", sub="flow"`, `W.mf.view="afchips"`, `W.mf.afChip=<id>`, 呼叫 `loadAfter()` | `replaceState` → `#market/flow/afchips/<id>` |
| `#watch/rank/after/sum`、`/inst`、`/margin`、`/fr` | `#market/flow/inst/<sub>` | 同既有 `market/flow/inst/*`（`!IA_B` 獨立版直接設定 `W.afView = <sub>` 並開 `after`） | `replaceState` → `#market/flow/inst/<sub>` |
| `#watch/rank/after/chipx` | `#market/flow/chips` | 同既有 `market/flow/chips`（`!IA_B` 獨立版設定 `W.afView = "chipx"` 並開 `after`） | `replaceState` → `#market/flow/chips` |
| `#market/tw/otc/esb` | `#market/tw/esb` | `IA_B`：`zone="market", sub="tw"`, `W.mkReg="esb"`（寫入 `nav:v1:mktTw="esb"`），載入 `mkx` 顯示興櫃行情＋EPS；`!IA_B` 獨立版：維持 `W.mkReg="otc"` 且 `OTC("otc").view="esb"`，**絕不將 `"esb"` 寫入 `watch:mkReg`** | `replaceState` → `#market/tw/esb` |
| `#market/official/esb` | `#market/tw/esb` | 同上（更新既有 `index.html:5238` 與 `watch.html:7040` 之轉址目標） | `replaceState` → `#market/tw/esb` |
| `#market/tw/lst/chip` | `#market/flow/inst` | 沿用既有 B-26 轉址（`index.html:5244`、`watch.html:7021`） | 維持不變 |
| `#market/official/margin`、`/broker`、`/block`、`/dca` | `#market/flow/inst/margin`、`#market/flow/chips/broker`、`#market/flow/chips/block`、`#asset/savings/dca` | 沿用既有 B-26／B-27 轉址（`index.html:5239-5242`） | 維持不變 |
| `#research/screen/score`（且 `watch:scm === "factor"` 無顯式指定） | 若顯式進 `#research/screen/score` → 停在綜合評分；若從舊預設進入且未設 `nav:v1:scrG` 且 `watch:scm === "factor"` → 導向 `#research/screen/mf` | 顯式點「綜合評分」一律看規則評分；不因舊 `watch:scm` 擋住看綜合評分 | 無迴圈 |
| `#research/congress` 及全部子路由（`/us`, `/tw`, `/13f`, `/insider`, `/backtest`, `/tdcc`, `/cons`, `/fol`） | 路由路徑完全不變（僅顯示名稱改為「機構與大戶申報」） | 原有路由 100% 有效 | 不變 |
| 既有單層相容別名（`#intel`, `#daily`, `#today`, `#monitor`, `#radar/*`, `#earnings/*`, `#supply/*`, `#congress/*`, `#podcast/*`, `#savings/*`, `#practice/*`, `#watch/tools/alert\|paper\|journal\|oapi`） | 維持既有 `resolveRoute`（`index.html:5264-5274`）與 `applyIaRoute`（`watch.html:7081-7083`）行為 | 全部持續有效不中斷 | 維持不變 |

> **獨立版 `watch.html`（`IA_B === false`）路由落地護欄**：獨立版資金分頁僅支援 `bubble`/`rank`/`sector`（`watch.html:3984`），且完整保留 `W.lt === "after"` 與 `otc` 內 `esb` 分頁；同時 `watch:mkReg` 允許值域不含 `"esb"`。因此當 `!IA_B` 收到 `#watch/rank/after*`、`#market/flow/afchips/<id>` 時，應設定對應 `W.afView` 並呼叫 `goLt("after")`（絕不進 `money` 被強制退回 `bubble`）；收到 `#market/tw/esb` 或 `#market/tw/otc/esb` 時，一律落地於 `W.mkReg = "otc"`＋`OTC("otc").view = "esb"`，**嚴禁將 `"esb"` 寫入 `kline:watch:mkReg`**。

### 6.2 跨頁互動按鈕與搜尋索引同步更新清單

- `watch.html:5474` `data-mk="goRank"` 與 `L5475` `data-mk="goRankT"`（大盤概況點「上漲家數／下跌家數」）：呼叫 `setLt("rank")`，經新 `iaState()` 自動同步外層切到 `market/rank`（不再跨區跳去 `watch/rank`！體驗更順暢）。
- `watch.html:5470` `data-hotgo="us"`（美股大盤點熱門股看全部）：切 `W.lt="us"`，同步對映至 `market/rank/us`（留在市場區）。
- `watch.html:2392` `market/rank` 的連結按鈕 `data-goflow="inst"` 仍直通 `market/flow/inst`。
- `official.js:61` `data-iago="market/tw/otc/esb"` → 更新為 `data-iago="market/tw/esb"`。
- `index.html:5496-5507` `pinRoute()`／`pinLabel()`：正規化比對時以 `resolveRoute(x.r)` 後的 `${r.zone}/${r.sub}` 判斷，確保舊釘選 `{ r: "watch/rank", t: "看盤 › 熱門排行" }` 點擊後正常亮起 `aria-current="page"`，不重複釘選同一頁。

---

## 7. PR②（`G3` 統一動作列）與 PR③a–c（`G4`/`G2`/`G1`）互動與資料規格

### 7.1 PR②：`G3` 統一動作列（研究 → 監控 → 交易閉環）

#### (1) 元件設計與 5 項標準動作

建立共用輔助函式 `stockActionBarHtml(code, opts)` 與委派事件處理 `handleStockAction(act, code, el)`，提供一致的 5 個行動：

| 動作鍵 `data-sact` | 顯示標籤（圖示） | 目標資料鍵／入口 | 預期互動與回饋 | 邊界與防呆規則 |
|---|---|---|---|---|
| `watch` | `☆ 加自選` / `★ 已自選` | `kline:watch:groups` / `gi` / `names`（經既有 `addTo()`／`unwatch()` + `saveGroups()`） | 一鍵切換自選狀態，同步更新畫面上所有同代號 `☆/★` 按鈕與 toast 回饋 | 拒絕指數（`T00`/`O00`/`TXF`）或非法代號；台股／美股自動歸入對應群組（沿用既有 `addTo`） |
| `multi` | `多圖` | `kline:watch:multi`（`tools.js:164, 498`，上限 4 檔）→ `#watch/tools/multi` | 若未在清單且未滿 4 檔：加入並提示「已加入多股同看（N/4）」，附「立即開啟 ›」；若已在清單直接開啟多股同看（主站 IA 跨區透過 `post({ type: "watch-go", route: "watch/tools/multi", ret: true })`，外層呼叫 `markReturn({ force: true })` 再 `goTab`） | **已滿 4 檔防呆**：彈出確認（`openSheet` 選擇要取代哪一檔或取消），**不靜默覆寫**既有第 4 檔 |
| `alert` | `提醒` | `kline:watch:alerts`（到價提醒）或 `#watch/monitor/alert`（`kline:watch:irules` 指標規則） | 若位於個股頁標頭：直接展開既有 `#alertBox`；若位於清單／研究頁：以輕量彈層（`openSheet`）快速設漲跌價位存入 `W.alerts`，並提供「進階指標提醒 ›」連結預填代號開 `watch/monitor/alert`（主站 IA 跨區同樣送 `watch-go` 帶 `ret: true`） | 價格輸入檢核 `> 0` 且有限數字；觸發通知仍遵守既有 10 秒輪詢與 iOS PWA 提示 |
| `thesis` | `寫論點` | `kline:pf:thesis:v1`（`pf-thesis.js:10-13` `KLThesis.validateStore`）→ `#asset/journal/thesis/<CODE>` | 主站 IA 模式：送出 `post({ type: "watch-go", route: "asset/journal/thesis/" + encodeURIComponent(code), ret: true, stock })`，由外層先 `markReturn({ force: true, stock })` 再 `goTab`；獨立版直接 `applyIaRoute("asset", "journal", ["thesis", code])` 並走內層 `navPush()`／`#navBack`。抵達後自動預選／開啟該代號論點表單 | **保護既有論點**：若該代號已有論點，僅展開檢視／編輯現有內容，**絕不覆寫或清空**；按外層頂部 `‹ 回<來源>`（或獨立版 `#navBack`）可回到原選股／排行／個股位 |
| `paper` | `模擬單` | `kline:watch:paper`（`tools.js:68-94` `PA()`／`paperOrder()`）→ `#asset/journal/paper/<CODE>` | 主站 IA 模式：送出 `post({ type: "watch-go", route: "asset/journal/paper/" + encodeURIComponent(code), ret: true, stock })`，由外層先 `markReturn({ force: true, stock })` 再 `goTab`；獨立版走 `applyIaRoute`＋`navPush()`。抵達後自動預填該代號與最新報價（若有）於模擬下單表單 | **雙重安全紅線**：<br>1. **嚴格禁止**觸碰 `kline:pf:v1`、`kline:pf:recon:v1`、`kline:watch:hold`。<br>2. 頁面持續保留 `#467`「**練習（不計入真實庫存）**」標示，下單須使用者明確送出，不自動成交。 |

#### (2) 4 大落點與 390px／1280px 響應式規則

| 落點位置 | 現行互動 | PR② 增強方式 | 390px 手機版版面約束 |
|---|---|---|---|
| **選股結果列**（`research/screen`：`scrRow`、綜合評分、`combo`、`custom`、`mf`、`rs`） | 點列直接開個股，無快速動作 | 每列右側放 `☆`（1-tap 加自選）＋ `⋯` 動作選單（開啟多圖／提醒／寫論點／模擬單）；1280px 寬螢幕列表可展開精簡圖示鈕 | 每列高維持單指觸控 ≥ 44px；`⋯` 觸發底部 `openSheet`，不水平溢出、不擠壓股名與漲跌幅 |
| **市場排行列**（`market/rank`：`rank`、`us` 及 `market/flow/afchips` 6 榜、`research/earnings` 3 榜） | `rowHtml` 有 `☆`，`after.js` 表格無動作 | `rowHtml` 與盤後排行表補上 `☆` 與 `⋯` 動作觸發（不攔截整列點開個股事件，`stopPropagation`） | 盤後表格 sticky 欄寬不受影響，無水平位移跳動 |
| **機構與大戶申報**（`research/congress`：`rkList` 股票列與個股全貌頁 `tw-ctl`） | `rkList` 已有 `wStar`，個股頁有「在看盤開啟」「問 AI 整理」 | `rkList` 保留 `wStar` 並補 `⋯`；個股全貌頁 `tw-ctl` 加入 `stockActionBarHtml(code)` | 與既有 `.tw-ctl` flex wrap 對齊 |
| **個股面板標頭 `#detail .d-act`**（`watch.html:1225-1231`） | 已有 `☆ 加入自選`、`記一筆交易`、`提醒`、`↻ 更新`、`AI 診斷` | 新增 `多圖`、`寫論點`、`模擬單`（390px 下收進「`更多 ⋯`」彈層或第二列可折行按鈕，保持首屏高度穩定不壓縮分時／K 線區） | 首屏 `.d-act` 高度增加 ≤ 1 列（或收進 `⋯` 零增高），禁止按鈕重疊或文字截斷 |

### 7.2 PR③a–c（獨立小 PR 規格摘要）

#### PR③a：`G4` 期權籌碼卡
- **目標**：解決期貨淨未平倉（`watch.html:4919-4931`、`after.js:62`）與選擇權 Put/Call 比＋台指選最大痛點（`tools.js:1095-1133`）分散在 `market/tw` 與 `market/flow` 兩處的問題。
- **落點**：於 `market/flow/chips` 內新增獨立卡片／子分頁 `期權籌碼`（路由 `#market/flow/chips/deriv`），上半顯示三大法人＋散戶（小台反推）期貨淨未平倉表，下半顯示 Put/Call 比與台指選各履約價未平倉分佈＋最大痛點；於 `market/tw` 原期貨淨未平倉區塊下方加註「看完整期權未平倉與最大痛點 ›（前往 市場 › 資金籌碼）」連結（不刪除大盤摘要，避免既有依賴大盤看期貨的使用者落空）。
- **缺值與過期規則**：沿用 `#409` 與 `#372` 規則——期貨資料暫缺時顯示原因（`futuresError`）不補假數字；選擇權資料日超過 4 天時顯示 `.txo-stale` 警告。

#### PR③b：`G2` K 線事件標記
- **目標**：於日 K 線圖（`core.js` `Chart` 與 `watch.html` 個股技術頁）疊加 3 類台股關鍵事件標記：
  1. **除權息日**（來源：既有 `stockx.js:315-322` / `/api/yield` 已載入之除權息資料，標示 `息`／`權` 與金額）
  2. **法說會日**（來源：既有 `W.cal.conf` / `/api/calendar`，標示 `說`）
  3. **月營收公布日**（來源：既有 `stockinfo` 月營收記錄對應次月 10 日或實際申報日，標示 `營`）
- **互動與儲存**：圖表工具列提供「事件標記」切換鈕與 3 項勾選，偏好存入獨立版本鍵 `kline:kchart:v1:events`（見 §4.4）；週／月 K 或分時 K 自動隱藏日 K 事件標記避免擁擠；資料尚未載入或個股無事件時靜默略過，不顯示錯誤或假事件。

#### PR③c：`G1` 自選欄位視圖
- **目標**：在 `watch/list` 提供 4 組欄位視圖切換（單行分段控制，預設維持現行行為）：
  1. **行情**（預設 `quote`）：維持現行價、漲跌幅、日內區間條、量與殖利率。
  2. **估值**（`val`）：收盤價、殖利率、本益比（PE）、股價淨值比（PB）。
  3. **籌碼**（`chips`）：收盤價、外資買賣超、投信買賣超、自營商買賣超（張）。
     - *實作調整（#474，使用者 2026-12-09 確認）*：目前沒有可一次取得自選清單全部個股融資增減的批次資料（盤後 `r:mg` 只收融資餘額 ≥ 1000 張的排行），依上方「不逐檔請求」紅線改以三大法人第三欄「自營商」替代；融資增減改列後續 Issue #481（需新增全市場個股融資資料產物）。
  4. **營收**（`rev`）：收盤價、最新月營收、月增率（MoM）、年增率（YoY）。
- **效能與資料紅線**：
  - **嚴禁**切換視圖時對自選清單每檔個股發起 N 次額外 API 請求（避免觸發限流與延遲）。
  - 僅使用已批次載入／快取之資料源（`W.af` `after.json`、`/api/oapi?earn=1`、`W.yld`）；某檔無該欄位資料時（如美股、ETF 或盤後檔未收錄）一律誠實顯示 `—`，並於下方附資料時間註記。
  - 偏好存入獨立版本鍵 `kline:watch:v1:cols`（見 §4.4）。

---

## 8. 測試矩陣、現有測試影響清單與 390px／1280px 驗收清單

### 8.1 既有用例受 PR① 影響盤點（經 `rg` 實際檢索 `tests/`）

PR① 變更路由與顯示標籤後，以下既有測試檔案已確認引用 `watch/rank`、`熱門排行`、`大戶國會`、`market/tw/otc/esb`、`data-scm` 或 `AF_MENU` 等舊斷言，PR① 實作時須逐檔核對並更新為「新標準路徑＋舊路徑轉接」雙重驗證：

| 測試檔 | 影響項目（須核對更新） |
|---|---|
| `tests/e2e/ia-b-nav.test.mjs` | `#zoneNav` 各區標籤文字（`market` 新增 `市場排行`、`watch` 移除 `熱門排行`、`research` 改 `機構與大戶申報`）、`#watch/rank` 轉接至 `market/rank` |
| `tests/e2e/ia-b-watch.test.mjs` | `watch/rank` 相關測試移至 `ia-b-market.test.mjs` 或更新為轉址相容測試 |
| `tests/e2e/ia-b-market.test.mjs` | 新增 `market/rank`（含合併台股熱門）、`market/tw/esb`、`market/flow/afchips` 斷言 |
| `tests/e2e/ia-b-research.test.mjs` | `research/congress` 新標題、`research/screen/mf` 平級、`research/earnings/{mcap,afrev,div}` |
| `tests/e2e/ia-b-batch2.test.mjs`、`batch3`、`batch4`、`batch5` | B-26／B-27 興櫃轉址（`market/official/esb` → `market/tw/esb`）、大戶國會文案、排行入口斷言 |
| `tests/e2e/ia-b-qa.test.mjs` | 全站五區巡檢陣列與導覽列文字核對 |
| `tests/e2e/nav.test.mjs`、`tests/e2e/ux.test.mjs`、`tests/e2e/live.test.mjs` | 路由跳轉、返回行為與熱榜頁切換檢查 |
| `tests/e2e/congx.test.mjs`、`tests/e2e/cxhist.test.mjs`、`tests/e2e/mine.test.mjs`、`tests/e2e/brand.test.mjs` | 若比對「大戶國會」或「大戶與國會情報」標題字樣須同步核對 |
| `tests/e2e/tabcfg.test.mjs` | 確認獨立版 `watch.html` `#lTabs` 仍保留 `data-l="rank"` 與 `data-l="cong"` 且排序／隱藏記憶正常 |
| `tests/err-text.test.mjs` | 檢查錯誤訊息或靜態文字斷言是否含舊入口名稱 |

### 8.2 逐階段測試執行矩陣

> 依 `AGENTS.md`：改動共用檔（`learner/watch.html`、`learner/ledger-ui.js`、`learner/core.js`、`learner/tools.js`、`learner/sw.js`、`learner/core.css`）時，本機除了直接相關測試外，**必須加跑** `tests/e2e/pf-mobile.test.mjs` 與 `tests/e2e/pf-tablet-kbd.test.mjs`。合併門檻為同一 PR 最新 `head_sha` 的 CI `test` 全數通過。

| 階段 | 本機必跑測試 | 新增 E2E／單元測試案例重點 | CI 驗證要求 |
|---|---|---|---|
| **P0（本 PR）** | 檢查 `git diff` 與文件完整性（無程式異動） | 無（純文件 PR） | 依 `AGENTS.md`：純 `docs/**` 修改須以 `workflow_dispatch` 對 PR 分支手動觸發 `ci.yml`，並確認執行紀錄 `head_sha === PR head.sha` 且 `conclusion === success` |
| **PR①** | `node --test --test-concurrency=1` 跑上述受影響 16+ 支測試＋`tests/e2e/earn.test.mjs`、`tests/e2e/tpex.test.mjs`、`tests/e2e/official.test.mjs`、`tests/e2e/pf-mobile.test.mjs`、`tests/e2e/pf-tablet-kbd.test.mjs`；另跑 `node tests/unit.test.mjs` | 1. 全部舊 hash 轉接測試（`#watch/rank`、`#watch/rank/tw`、`#watch/rank/after/r:mcap\|r:chips`、`#market/tw/otc/esb`、`#market/official/esb`）與上一頁無迴圈。<br>2. 預置舊 `localStorage`（`nav:v1:subs.watch="rank"`、`nav:v1:pins` 含舊路徑、`nav:v1:wlt:watch="after"`、`nav:v1:wlt:market="after"`、`watch:tabcfg`、`watch:scm="factor"`）驗證零覆寫、零報錯、安全降級且 IA 模式永不呈現已移除的 `after` 分頁。<br>3. 獨立開 `watch.html` 驗證 14 顆 `#lTabs` 與 `AF_MENU` 完整保留；**獨立版收到 `#market/tw/esb`／`#market/tw/otc/esb` 時正確落地於 `otc`＋`esb`，且 `localStorage["kline:watch:mkReg"] !== "esb"`（P2-2）**。<br>4. 確認 `rank(value)` 與原 `tw` 合併後仍可加自選、不重複出現按鈕，且由「市場排行（成交值）」切至「研究 › 選股」時 `/api/hot?market=tw&type=value` 共用快取不重複抓取（P3-1）。<br>5. **跨區往返流程測試（P2-1）**：自看盤區（例：空自選清單點「市場排行」）經 `watch-go (ret: true)` 跳轉至目標區 → 驗證 `#navBackFab` 出現並點擊精準回到原區／原子頁；另測抵達目標頁後**重新整理（F5）**與**手動切換外層分頁**時返回狀態自然清除、不殘留失效返回鈕。 | 同一 `head_sha` CI `test` 綠燈（完整 `node tests/run.mjs` 含 console error = 0） |
| **PR②** | `ia-b-research.test.mjs`、`ia-b-market.test.mjs`、`ia-b-watch.test.mjs`、`ia-b-paper-practice.test.mjs`、`pf-thesis.test.mjs`、`tools.test.mjs`、`pf-mobile.test.mjs`、`pf-tablet-kbd.test.mjs` | 新增 `tests/e2e/ia-b2-actions.test.mjs`：<br>1. 選股／排行／申報／個股標頭 5 動作完整走一遍。<br>2. 多圖滿 4 檔彈出取代確認，不靜默覆寫。<br>3. 既有論點預填時不清空原內容；跨區寫論點／模擬單（涵蓋看盤／市場／研究三種來源）均經 `watch-go (ret: true)` 觸發外層 `markReturn({ force: true })`，按 `#navBackFab` 精準返回來源區／子頁（含原個股），且於目標頁 F5 重整後返回狀態清除無異常。<br>4. 模擬單送單後確認 `kline:pf:v1` 與 `kline:pf:recon:v1` 完全未寫入，且保留練習標示。 | 同上 |
| **PR③a** | `txo.test.mjs`、`fut-oi-na.test.mjs`、`ia-b-market.test.mjs`、`pf-mobile.test.mjs`、`pf-tablet-kbd.test.mjs` | 驗證 `market/flow/chips/deriv` 同時顯示期貨 OI＋Put/Call＋最大痛點；測缺資料與 `>4 天` 過期警示 | 同上 |
| **PR③b** | `chart.test.mjs`、`kfull.test.mjs`、`tests/unit.test.mjs`、`pf-mobile.test.mjs`、`pf-tablet-kbd.test.mjs` | 驗證 `kline:kchart:v1:events` 切換與持久化、事件標記於無資料／週 K 時安全隱藏、零 console error | 同上 |
| **PR③c** | `watch-init.test.mjs`、`ia-b-watch.test.mjs`、`pf-mobile.test.mjs`、`pf-tablet-kbd.test.mjs` | 驗證 4 組欄位視圖切換、`kline:watch:v1:cols` 記憶、攔截網路請求斷言切換視圖不會觸發逐檔 API 呼叫、缺值顯示 `—` | 同上 |

### 8.3 390px 手機／1280px 桌面實機資料視覺驗收清單（供 Claude Code 於 PR①／PR② 執行）

> 依 `AGENTS.md`：Antigravity 擔任 PR①／PR② 實作者時，390px／1280px 預覽環境真實資料驗收由 **Claude Code** 執行，截圖留證並於 PR 留言以 `驗證（Claude Code）：` 開頭。

| 驗收面向 | 390px 手機（寬度 390×844）核對重點 | 1280px 桌面（寬度 1280×800）核對重點 |
|---|---|---|
| **頂部與 L2 導覽列** | 市場區 6 顆 L2 橫滑流暢、左右淡出提示正確、無雙行斷裂或與頂部列重疊；「大戶申報」短名不擠壓研究區 L2 | 5 區 L1 與各區 L2 全數單行展開，無多餘空白或截斷；既有釘選列 `#pinBar` 不錯位 |
| **市場 › 市場排行** | `台股排行 / 美股熱門`＋6 排序切換無橫向溢出；每列價／漲跌幅／`☆` 對齊清楚，觸控區 ≥ 44px | 清單＋右側個股面板雙欄正常，點列即開個股且 `☆` 不誤觸換股 |
| **市場 › 台股大盤 › 興櫃** | `大盤總覽 / 上市 / 櫃買 / 興櫃` 4 鈕單行清楚；興櫃行情與 EPS 表格橫滑順暢、無文字疊字 | 寬版表格完整展開，與上市／櫃買視覺一致 |
| **市場 › 資金籌碼 › 盤後籌碼榜** | 5 組資金籌碼分頁＋6 榜晶片列橫滑順暢；表格首兩欄 sticky 正常、數字右對齊 | 寬版表格欄位不擠壓，切換各榜與子 tab 無跳動 |
| **研究 › 選股（多因子升層）** | `評分強弱` 下 `綜合評分 / 多因子 / 相對強弱` 僅 1 層子列（無 L5 雙層疊加），多因子權重滑桿單指可操作 | 卡片與權重結果表對齊，無多餘留白 |
| **研究 › 財報（3 檔基本面榜）** | `業績排行` 下可點進市值排行／營收總表／股利估值榜，表格與篩選列不重疊 | 寬版表格與點列開個股抽屜正常 |
| **研究 › 機構與大戶申報** | 主標題與副標清楚，分組晶片列橫滑不裁切 | 全寬呈現，無舊字樣殘留（`大戶國會` 僅留於搜尋別名） |
| **獨立版 `watch.html`／PWA** | 直接開 `watch.html`（非嵌入）：14 顆 `#lTabs`、`⚙ 自訂`、`#navBack`、盤後選單全數正常無破版 | 頂部 `#ltabsTop` 全寬固定列、個股抽屜與盤後選單皆正常 |
| **PR② `G3` 動作列** | 清單 `⋯` 觸發底部選單、個股 `.d-act` 不壓縮首屏圖表；跳轉寫論點／模擬單後頂部 `‹ 回原頁` 清楚且不遮擋標題 | 動作按鈕間距一致，模擬單明顯標示「練習（不計入真實庫存）」 |

---

## 9. 審核與後續授權關卡

本文件為 `#471` Phase 0 唯一交付物，審查結論與授權狀態嚴格分離（見 §1.1 (B)），流轉順序如下：

1. **獨立審查**：由 Claude Code、ChatGPT（及視需要 Codex）獨立審查本規格；AI 審查通過與否僅代表技術品質結論，**不構成合併或實作授權**。
2. **修訂與複審**：所有 P0／P1／P2（及已採納之 P3）意見集中於本 PR 修訂、推送新 head SHA、驗證同 SHA CI 通過後，回覆「處置（Gemini Antigravity）：」請審查者依新 SHA 複審。
3. **使用者明示授權**：本規格 PR 須待**使用者本人明確授權**才可合併（不適用低風險自動合併）；合併後須待**使用者本人另行明確授權**才啟動 **PR①（入口歸位）** 程式實作（實作前依規先開大檔鎖定 draft PR）。
