# KLineLab 設計規範（方案 A1：全無框）

> 這份文件是改介面樣式時的唯一依據（由 `AGENTS.md` 開工流程第 6 點索引）。
> 對應程式：`learner/core.css`（底層 token）、`learner/minimal.css`（7 套風格覆蓋）、各頁 `<style>`。
> 護欄：`tests/design-system.test.mjs`（靜態）、`tests/e2e/a1-borderless-guard.test.mjs`、`tests/e2e/borderless.test.mjs`、`tests/e2e/backup.test.mjs`。
> 施作分三批：第一批（本文件、token、主站 `index.html`、`core.css`／`minimal.css`、備援站標籤）；第二批改看盤頁 `watch.html` 與模組 JS（反轉 PR #534 的 L3 膠囊、L3／L4 拆分、解除 `data-ia="b"` 守衛）；第三批是底部浮動提示條堆疊槽（`core.js`）。本文件寫的是「全站目標」，第二、三批未落地前，看盤頁仍可能看到舊的膠囊樣式。

## 1. 原則

- **全站零四邊框、零 999px 膠囊**：區塊、卡片、按鈕、標籤、提示條都不畫四邊實線框；圓角只用 4px（按鈕、標籤）與 6px（提示條、收合條）。
- 層級靠 **字級／字重梯度＋選中指示的形狀＋留白與分隔線濃淡** 區分，不靠框或膠囊。
- 紅綠只表示漲跌（`--up`／`--down`）；系統狀態（警告、錯誤、成功、資訊）用語意色 token，不可借用漲跌色（例如過期標籤不可用 `--down` 綠色）。
- 例外白名單：390px 的 `#chatFab`／`#toTop` 圓形 FAB（`50%`）、≤ 12px 的狀態圓點、頭像與圓環圖、浮動面板（`.sheet`、`.scalepop`、對話框）與輸入框底線、表格格線、圖表。

## 2. 元件層級

| 層級 | 元件（例） | 形狀 | 文字 | 選中態 |
|---|---|---|---|---|
| L1 主導覽 | `index.html` 五區 `.tabs` | 無框、透明底 | 390：11px＋22px 圖示；1280：14px；選中 600 `--ink`、未選 400 `--muted` | **只有一條 2px 線**（`::after`）：390 在頂緣、1280 在底緣；不得再疊 `box-shadow` 第二條線 |
| L2 二級導覽 | `#zoneNav`、`#schoolNav`、`#lTabs` | 無框；容器底邊 1px `--line` | 14px | 全寬 2px 底線（`::after`） |
| L3 頁內視圖切換 | `.mkreg .mkseg`、`.mc-tab`、`#hvSeg`、`.scrseg`、`#dTabs`、`#practiceNav` | 無框、透明底；容器底邊淡分隔線（緊接在 L2 下方時省略，避免疊線） | 13px（**暫定**） | 短置中 1.5px 底線（約 20px 寬） |
| L4 次級篩選 | `#holdSeg`、`#wcolSeg`、`#sxNav`、`.afchips`、`#rankSeg` | 4px 小方角、無框 | 12px（**暫定**） | **不畫底線**；4px 微淡底 `--tier4-active-bg`＋左側 `--tier4-indicator` 小豎條或點（方案 21-B） |
| 一般按鈕／捷徑 | `.btn`、`#pinBar`、`.gs-dlg-pill`、`.td-jump`、`.ptchip`、`#navBackFab` | `--radius-btn`（4px）、無框、淡底 `--surface-2` | 12.5–14px、500（主 CTA 600） | hover 換 `--surface-3`；`:focus-visible` 一律 2px 外框 |
| 唯讀狀態標籤 | `.mkt-tag`、`.pa-badge`、`.mon-v`、`.td-tmr-w span`、`.pbadge` | `--radius-badge`（4px）、無框 | 11–12px、500–600 | 不可點：`cursor: default`、**不帶箭頭** |
| 頁內警語 | `.dh-stale`、`.hdq`、`.lgrecon-*`、`.offabn` | `--radius-banner`（6px）、**只留左側 3px 語意色條**＋淡底 | 12.5–13.5px | 錯誤用 `--danger`（`.lgrecon-halted` 可用 4px） |
| 收合條 | `#heroBar`（`.hero-bar`）、`.onb-bar`、`#todayCard` 摘要 | `--radius-banner`（6px）、無框淡底 | 13px | 高度 32–36px |
| 特例：備援站 | `#klBackup`（`learner/backup.js`） | 固定色（不吃頁面變數，因為 `savings.html` 不載入 `core.css`）；收合標籤無框、左 3px `#b45309` 色條、4px 圓角；手機外觀 32px 高，用透明 `::before` 上下各延伸 6px 把熱區做到 44px | `#1f1a0a` on `#fde68a`（13.5:1） | 展開箭頭 `▾` 用 CSS `::after`，按鈕文字維持「備援站」（`tests/backup.test.mjs` 精確比對）；`aria-expanded="false"` |

- **L3 13px 與 L4 12px 只差 1px，屬暫定值**：等第二批 390 截圖出來，由 Owner 決定是否拉開字級、顏色或間距（待辦 #3）。
- **可點 vs 唯讀**（待辦 #6）：可點的捷徑在文字後加方向箭頭（`›` 換頁、`↓` 跳到本頁區塊、`▾` 展開、`‹` 返回）；唯讀標籤不加箭頭、游標不變手指。箭頭用 `::after { content: " ›" / ""; }`，斜線後的空字串讓螢幕閱讀器不唸箭頭。名稱本身已含「›」的（例如釘選列「市場 › 排行」）不再疊箭頭，改由列首圖示（★）表示可點。

## 3. 判斷規則（待辦 #33）

- **分頁（tab／L2）用來換「區域」**：切過去是另一組功能或資料（市場 → 研究）。
- **分段控制（L3／L4）用來在同一區域裡「選選項」**：只換檢視方式或篩選條件；**一排 2–5 項**。超過 5 項要拆組（例如「對象 × 買賣」兩排）、改下拉選單，或加「▾ 全部」收納，不可單排無限橫滑。
- **導覽不超過兩層**：L1＋L2 之後，頁內最多再一排 L3；需要第三排篩選時，改放標題列右側、下拉選單或頁內區段，不再疊第三條底線。
- 一個畫面最多出現兩排底線（L2 全寬、L3 短置中）；L4 一律無底線。

## 4. Token

底層預設在 `learner/core.css` 的 `:root`（深色在兩個深色區塊覆寫）；各風格差異在 `learner/minimal.css`。新元件只能用 token，不寫死色碼或圓角。

### 4.1 圓角

| token | 值 | 用途 |
|---|---|---|
| `--radius-btn` | 4px | 按鈕、捷徑、篩選鈕 |
| `--radius-badge` | 4px | 唯讀狀態標籤 |
| `--radius-banner` | 6px | 頁內提示條、收合條 |

> 注意：舊的 `--radius-sm` 已被 `minimal.css` 各風格當成按鈕圓角（3–12px，例如簡約 10px、清爽藍白 12px），**不可**拿來當 4px 用；要 4px 請用 `--radius-btn`／`--radius-badge`。

### 4.2 語意色（系統狀態）

| token | 淺色預設 | 深色預設 | 用途 |
|---|---|---|---|
| `--warn`（既有）／`--warn-ink`／`--warn-soft` | `var(--s1)`／`#8a5300`／琥珀 12% | `var(--s1)`／`#fbbf24`／琥珀 15% | 延遲、過期、待確認、部分缺漏 |
| `--danger`／`--danger-ink`／`--danger-soft` | `#b91c1c`／`#991b1b`／紅 10% | `#f87171`／`#fca5a5`／紅 15% | 錯誤、失敗、停止 |
| `--ok`／`--ok-ink`／`--ok-soft` | `#15803d`／`#166534`／綠 10% | `#4ade80`／`#86efac`／綠 14% | 成功、已同步 |
| `--info`／`--info-ink`／`--info-soft` | `#1d4ed8`／`#1e40af`／藍 10% | `#60a5fa`／`#93c5fd`／藍 14% | 說明、提示 |

- `-ink` 是放在 `-soft` 淡底（或頁面底色）上的文字色；色條、圖示用不帶 `-ink` 的那一個。
- 風格覆寫（`minimal.css`）：簡約淺灰底 `--warn-ink: #7c4a00`（同時是所有淺色風格的底）、宋體紙本淺色 `#784600`、黑板（深淺都是深綠底）全部改亮字：`--warn-ink: #f3d46a`、`--danger-ink: #fca5a5`、`--ok-ink: #b7e8c4`、`--info-ink: #bcd8f7`。

### 4.3 L4 選中（待辦 #21，方案 21-B）

| token | 值 |
|---|---|
| `--tier4-active-bg` | 淺色 `color-mix(in srgb, var(--ink) 10%, transparent)`；深色 13%；黑板 `rgba(243, 212, 106, .16)` |
| `--tier4-indicator` | `var(--ink)` |

淡底本身對背景只有約 1.2–1.5:1，**不足 WCAG 1.4.11 的 3:1，不可單獨當選中指示**；一定要加左側 `--tier4-indicator` 小豎條（例如 `box-shadow: inset 2.5px 0 0 var(--tier4-indicator)`）或 4px 圓點。`#pinBar` 的目前頁已照這個做法。

### 4.4 深色漲跌色（待辦 #17）

深色模式的 `--up`、`--up-pill`、`--down-pill`、`--s1` 已調到在 4 層底色（`--bg`、`--surface`、`--surface-2`、`--surface-3`）與白字 pill 上都 ≥ 4.5:1：`lab` `--up #f87171`；`minimal` `--up #f5857e`；`pro` pill `#c9342d`／`#0d8557`；`blue` `--up #ff8078`、`--down-pill #168058`、`--s1 #6ca3f7`；`paper`／`core` `--up #ff6b72`、`--down-pill #118256`；`chalk` pill `#b5453d`／`#2a7e4f`。

## 5. 對比門檻（WCAG 2.1 AA）

- 文字（含數字、標籤字）對其實際底色 **≥ 4.5:1**；半透明底要先疊到下面的底色再算。
- 選中指示器、焦點外框等非文字 UI **≥ 3:1**。
- 不可對 `--muted` 再疊 `opacity < 1`。**已知問題（待後續 PR）**：簡約（`minimal`）淺色的 `--muted: #7c7c7a` 本身就不到 4.5:1（對 `--bg` 3.50、`--surface-3` 3.63、`--surface-2` 2.90），影響 `.mon-v`、`.td-tmr-w span` 等全站 500 多處 `--muted` 文字；要調深 token 需整站截圖驗收，另開 PR 處理。
- 7 套風格（`lab`、`layout`、`minimal`、`pro`、`blue`、`paper`、`chalk`）× 深淺色共 14 組，由 `tests/e2e/a1-borderless-guard.test.mjs` 自動驗算；設 `A1_REPORT=1` 可印出完整對比表。

## 6. 觸控熱區

- 手機（`max-width: 600px` 或 `pointer: coarse`）可點元素高度 **≥ 44px**。
- 可橫滑的分頁／篩選列（`overflow-x: auto`）會把 `overflow-y` 也算成 `auto`，往外伸的 `::after` 負邊界會被裁掉；這類列一律用「透明上下邊框」撐高：`border-block: 6–8px solid transparent; background-clip: padding-box;`，視覺高度維持 28–32px、實際可點 44px。
- 不在捲動容器裡的獨立小鈕才用 `::after { inset: -8px … }` 外擴熱區。

## 7. 數字顯示（待辦 #22、#27）

- 全站 `body` 已設 `font-variant-numeric: tabular-nums`；**任何 `font:` 簡寫都會把它重置成 `normal`**。寫數字樣式時拆成 `font-size`／`font-weight`／`font-family`，或在同一條規則補 `font-variant-numeric: tabular-nums`（`tests/design-system.test.mjs` 檢查 `core.css`）。
- `lab` 的 `--font-lab-m`：`"JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, "Noto Sans TC", monospace`——等寬字在前，JetBrains Mono 載不到時先退系統等寬字，中文缺字再由 Noto Sans TC 補。

## 8. 橫滑表格提示（待辦 #29）

`core.css` 對 `.cotbl-wrap`、`.ctbl`、`.rptwrap`、`.mgscroll`、`.lghist`、`.hg-wrap`、`.tablewrap`、`.qx-tbl`、`.oatbl` 加純 CSS 左右陰影：還能往右滑時右緣有淡陰影，滑過後左緣出現，滑到底被遮罩蓋掉（`background-attachment: local, local, scroll, scroll`）。遮罩色是 `--kl-sc-cover`：頁面上是 `--bg`，浮動面板裡是 `--surface`；新表格放在其他底色上時，在容器設 `--kl-sc-cover`。只畫 `background-image`，不加實心底色。分頁列的左右淡出遮罩另由看盤頁 `HS_FADE_SEL` 處理（第二批）。

## 9. 提示條

- 頁內警語：`border: 0; border-inline-start: 3px solid var(--warn); background: var(--warn-soft); color: var(--warn-ink); border-radius: var(--radius-banner);`，錯誤換成 `--danger*`。
- 浮動提示（`#updBar`、`#netBar`、`#pollHoldBar`、`#toast`、`.sc-toast`）在第三批改成共用底部堆疊槽，用微陰影分層、不畫外框、跟著主題變色。

## 10. 改樣式前的檢查清單

1. 只用本文件的 token；不加 999px、不加四邊實線框。
2. 文字 ≥ 4.5:1、非文字 ≥ 3:1（14 組都要過）。
3. 手機可點 ≥ 44px，且相鄰列熱區不重疊。
4. 分段控制 2–5 項、導覽不超過兩層、一個畫面最多兩排底線。
5. 數字不用 `font:` 簡寫清掉 `tabular-nums`。
6. 依 `AGENTS.md`「測試與品質」跑相關測試與 390／1280 驗證。
