# KLineLab（K線情報局）／TAIEX Monitor

台美股看盤、籌碼與資金研究、投資組合帳本績效、存股模擬與 K 線互動學堂。

本專案採用**原生 HTML／CSS／JavaScript（非 React、不需前端建置步驟）**，搭配 Vercel Serverless Functions 與 GitHub Actions 定期更新靜態資料。

- 正式站：`https://kline-school.vercel.app`（`/` 自動導向 `/learner/`）
- 完整功能說明與版本更新紀錄見 [`learner/README.md`](learner/README.md)

---

## 目錄結構

| 路徑 | 說明 |
|---|---|
| `learner/` | 前端頁面與模組：`index.html`（主站／K線學堂）、`watch.html`（看盤終端與情報局）、`savings.html`（存股與槓桿模擬器）、`pro.html`（公開測試版說明）、`core.js`／`core.css`／`minimal.css` 等共用模組。 |
| `learner/data/` | 由 GitHub Actions 排程自動產生的靜態 JSON 資料（如盤後行情、籌碼、ETF、總經、新聞等）；**不可手動修改**，請修改對應的 `scripts/*.mjs`。 |
| `api/` | Vercel API 入口：[`api/[route].js`](api/%5Broute%5D.js) 收斂 37 條路由並分派至 `api/_lib/*.js`（配合 Vercel Hobby 單次部署 12 個 Function 上限）。 |
| `scripts/` | 本地開發伺服器（`dev.mjs`）、排程資料抓取腳本、版本號同步（`bump-version.mjs`）、PR 檢查與線上唯讀健檢（`probe-live.mjs`、`health-check.mjs`）。 |
| `tests/` | 單元測試（`tests/*.test.mjs`，登記於 [`tests/run.mjs`](tests/run.mjs)）與 Playwright 瀏覽器 E2E 測試（`tests/e2e/*.test.mjs`，全部離線使用固定假資料／mock）。 |
| `docs/` | 設計規格、系統文件與歷史稽核報告（見下方「文件入口」）。 |
| `.github/` | CI 測試（`ci.yml`）、排程資料更新、`pr-guard`、`probe-live`、`codeql` 與 `dependabot.yml`。 |

---

## 本地開發與預覽

需要 **Node.js 22+**。

```bash
npm run dev
```

`scripts/dev.mjs` 會在本地啟動開發伺服器（預設 `http://localhost:3000`，可用 `PORT` 覆寫），`/api/*` 預設直接在本機執行 `api/[route].js`；設定 `API_HOST`（例如 `https://kline-school.vercel.app`）時才改為轉發到該網址：

- 主站／學堂：`http://localhost:3000/learner/`
- 看盤終端：`http://localhost:3000/learner/watch.html`
- 存股模擬：`http://localhost:3000/learner/savings.html`

---

## 測試

測試全程離線執行，使用固定假資料與 mock，不連外部交易所網站、不呼叫付費 AI API。

```bash
# 單元測試（不需瀏覽器）
node tests/run.mjs --unit

# 指定單元測試或單一 E2E 測試
node --test --test-concurrency=1 tests/unit.test.mjs tests/research.test.mjs

# 完整測試（單元測試 + 全部瀏覽器 E2E）
node tests/run.mjs
```

首次執行瀏覽器 E2E 測試需安裝 Playwright 與 Chromium（版本與 `.github/workflows/ci.yml` 固定一致）：

```bash
npm i --no-save playwright@1.56.1 && npx playwright install chromium
```

若 Playwright 安裝於其他路徑，可用 `PW=<安裝路徑> node tests/run.mjs` 指定。

---

## 部署與環境設定

- **部署平台**：Vercel（設定見 [`vercel.json`](vercel.json)，區域 `hnd1`，透過 `scripts/vercel-ignore.mjs` 略過純排程資料提交的重複建置）。
- **資料儲存**：使用者個人持股、交易帳本、自選股與介面設定存於瀏覽器 `localStorage`（前綴 `kline:`）；雲端同步、AI 限流與共用快取使用 Upstash Redis KV（不依賴 Supabase／SQL 資料庫）。
- **環境變數與密鑰**：所有 API 金鑰與推播密鑰僅存於 Vercel Environment Variables 或 GitHub Secrets，不進入程式碼或測試；詳見 [`docs/realtime-setup.md`](docs/realtime-setup.md)。

---

## 文件入口

- 協作規則與開發／測試／審查流程：[`AGENTS.md`](AGENTS.md)
- 合併流程、低風險例外與版本號規則：[`docs/merge.md`](docs/merge.md)
- 完整功能清單與版本更新紀錄：[`learner/README.md`](learner/README.md)
- 即時行情與第三方金鑰設定說明：[`docs/realtime-setup.md`](docs/realtime-setup.md)
- GitHub 分支保護／Ruleset 設定指南：[`docs/ruleset-setup.md`](docs/ruleset-setup.md)
- 正式站重新上線、停詢、用量記錄與資料還原手冊：[`docs/relaunch.md`](docs/relaunch.md)
- 全站五區入口與功能重構規格（IA-B 2.0）：[`docs/ia-b2-spec.md`](docs/ia-b2-spec.md)
- 投資組合帳本與績效規格：[`docs/portfolio/`](docs/portfolio/)
- AI 研究室資料契約與引擎規格：[`docs/ai-research/`](docs/ai-research/)
- 產業分類資料研究：[`docs/industry-taxonomy.md`](docs/industry-taxonomy.md)

---

## 資料免責說明

本專案所有行情、籌碼、財報、回測與模型指標皆以公開市場資料與客觀規則自動計算，僅供研究與學習參考，不構成任何投資建議或下單依據。
