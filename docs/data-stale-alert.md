# 資料過期告警（data-stale-alert）

每支會寫 `learner/data/` 的 workflow 在 main 跑完後（成功、失敗都算），`data-stale-alert.yml` 會執行 `scripts/data-stale-alert.mjs`，讀**檔案裡寫的資料日期**，有異常就更新同一則 Issue（標籤 `data-stale`）。不看 git commit 時間，也不抓線上網站的資料檔。

## 判斷方式（時間都是台北）

| 種類 | 期限 |
|---|---|
| 收盤 | 交易日 D 的資料，下一個交易日 09:00 前要到；「＋N 交易日」是來源固定較慢，再多給 N 個交易日 |
| 收盤（用產生時間） | 檔案沒有資料日期、只有產生時間：13:30 以後產生的才算有當天資料，期限同上 |
| 每週 | 每週最後一個交易日的資料，下一個交易日 09:00 前要到 |
| N 天 | 日期 X 的資料用到 X＋N 天的 09:00（日曆天） |
| 月營收 | 次月 16 日 09:00（法定 10 日，另留假日順延的寬限） |
| 季報 | 法定期限 5/15、8/14、11/14、次年 3/31 之後 7 天的 09:00 |
| 13F | 季底後 50 天的 09:00（法定 45 天） |

交易日沿用既有程式：`api/_lib/calendar.js` 的證交所休市日表與 12/25 補假規則、`scripts/health-check.mjs` 的 `isTradeDay`。星期六日一律不是交易日，政府補班日也一樣。表沒有涵蓋需要的年份時會報「休市日表未涵蓋」；就算平日全都開盤也夠新的檔案不受影響，其他列為「無法判斷」。

缺檔、JSON 壞掉、日期欄位缺少或格式錯、日期在未來、沒有登記規則的新檔案，也都會列進 Issue。

## 每個檔案的規則

| 檔案（learner/data/） | workflow | 檢查的日期（種類） | 依據 |
|---|---|---|---|
| `twse.json` | twse-daily | 指數（收盤）、類股（收盤）、量值（收盤）、月營收（月營收） | 每個交易日 17:35、21:55 更新；snap 是各來源最新一份清單，日期不一，不檢查 |
| `tpex.json` | tpex-daily | 指數（收盤）、量值（收盤）、權證（收盤）、黃金（收盤）、月營收（月營收） | 每個交易日 17:25、21:45 更新；snap 同上不檢查 |
| `market/after.json` | market-after | 排行（收盤）、法人資券歷史（收盤）、外資持股（收盤） | 每個交易日 17:40、21:30 更新 |
| `market/margin.json` | market-after | 融資增減（收盤）、上市（收盤）、上櫃（收盤） | 每個交易日 17:40、21:30 更新 |
| `market/breadth.json` | market-breadth | 漲跌家數（收盤） | 每個交易日 14:55、20:20 更新 |
| `market/hilo.json` | market-hilo | 收盤價（收盤） | 每個交易日 14:45、20:10 更新 |
| `chipx.json` | chipx | 借券當沖（收盤）、選擇權未平倉（收盤）、Put/Call 比（收盤＋2 交易日） | 每個交易日 19:50 更新；Put/Call 比的來源固定較慢，容許再晚 2 個交易日 |
| `fut1m/TXF/index.json` | fut-1m | 日盤（收盤）、夜盤（收盤＋1 交易日） | 日盤 14:05、夜盤隔天 05:20 存檔；只算存完整的盤，夜盤當天 05:00 才收，容許再晚 1 個交易日 |
| `pattern-today.json` | market-scan | 型態（收盤） | 每個交易日 16:10、21:40 更新 |
| `event-study.json` | market-scan | 事件回測（收盤） | 每個交易日 16:10、21:40 更新 |
| `theme-corr.json` | market-scan | 題材連動（收盤） | 每個交易日 16:10、21:40 更新 |
| `signal-study.json` | market-scan | 訊號回測（收盤） | 每個交易日 16:10、21:40 更新 |
| `tw-officials.json` | tw-officials | 持股收盤價（收盤） | 收盤價每個交易日 16:45 更新；廉政專刊出刊日不固定，不檢查 |
| `etf-yield.json` | etf-yield | 產生時間（收盤（用產生時間）） | 每個交易日 16:20 重算；檔案只有產生時間 |
| `insider.json` | insider | 產生時間（收盤（用產生時間））、最新申報日（收盤＋2 交易日） | 每個交易日 18:45 更新；申報日依公司申報，容許再晚 2 個交易日 |
| `earn-hist.json` | earn-hist | 產生時間（收盤（用產生時間））、月營收（月營收）、三率（季報） | 跟在 twse-daily、tpex-daily 之後重算；月營收、季報依法定公告期限 |
| `earn-pm.json` | earn-hist | 最新一季（季報） | 季報：法定公告期限後寬限 7 天 |
| `twse-rev.json` | twse-daily | 最新月份（月營收） | 月營收：次月 10 日前公告，寬限到 16 日 |
| `tpex-rev.json` | tpex-daily | 最新月份（月營收） | 月營收：次月 10 日前公告，寬限到 16 日 |
| `etf-hold/index.json` | etf-holdings | 產生時間（收盤（用產生時間）） | 每個交易日 19:20 更新 |
| `etf-hold/(?:00646\|00662\|00757\|00830\|009828\|00\d+B).json` | etf-holdings | 持股日期（收盤＋1 交易日） | 海外與債券 ETF：投信晚一個交易日公布 |
| `etf-hold/(?!(?:00646\|00662\|00757\|00830\|009828\|00\d+B).)00\w+.json` | etf-holdings | 持股日期（收盤） | 台股 ETF：每個交易日公布 |
| `etf-hold/(?:IWM\|XLK).json` | etf-holdings | 持股日期（10 天） | 美股 ETF（來源每日更新）：容許 10 天，含美股假日 |
| `etf-hold/(?!(?:IWM\|XLK).)[A-Z]+.json` | etf-holdings | 持股日期（75 天） | 美股 ETF（來源只給月底持股，Vanguard 約再晚一個月）：容許 75 天 |
| `tdcc/meta.json` | tdcc | 資料週（每週） | 集保每週公布週底資料，週六 10:20 更新 |
| `tdcc/rank.json` | tdcc | 資料週（每週） | 和 meta.json 同一次產生 |
| `etf-annual.json` | etf-annual | 產生時間（9 天） | 每週一重算；檔案只有產生時間，容許 9 天 |
| `tpex-ic.json` | tpex-ic | 產生時間（9 天） | 每週日更新；檔案只有產生時間，容許 9 天 |
| `congress.json` | congress | 產生時間（2 天） | 每天 07:37 更新；議員申報日不固定，用產生時間 |
| `f13.json` | sec13f | 產生時間（2 天）、最新一季（13F） | 每天 08:17 檢查；13F 季底後 45 天內申報，寬限 5 天 |
| `f13-hist.json` | sec13f | 最新一季（13F） | 13F 季底後 45 天內申報，寬限 5 天 |
| `macro.json` | macro | 產生時間（2 天）、DGS10（10 天）、VIXCLS（10 天） | 每 6 小時更新；另看兩個每日數列（FRED 晚 1～4 天，容許 10 天），月／季數列與已停更的數列不逐一檢查 |
| `macro-news.json` | macro-news | 產生時間（2 天）、最新一天（2 天） | 平日每小時、週末每 6 小時更新 |
| `industry-news.json` | industry-news | 更新日（2 天） | 每天 07:20 更新 |
| `podcast/index.json` | podcast-sync | 產生時間（2 天） | 每 3 小時更新；節目出刊日不固定，用產生時間 |
| `poly-history.json` | poly-history | 產生時間（2 天） | 每天 07:37 更新 |
| `poly-zh.json` | poly-translate | 產生時間（2 天） | 每天 07:23 更新 |
| `us-earn.json` | us-earn | 產生時間（2 天） | 每天 06:23、21:23 更新 |
| `us-earn-hist.json` | us-earn | 產生時間（2 天） | 每天 06:23、21:23 更新 |
| `etf-divmix.json` | etf-divmix | 更新日（14 天） | 有新的配息公告才寫檔（實際間隔 1～4 天），容許 14 天 |
| `confai.json` | confai-sync | 產生時間（45 天） | 有新的法說會簡報才寫檔，法說會有淡季，容許 45 天 |

不檢查資料日期的檔案（仍檢查 JSON 是否完整；固定檔名的與索引列出的也檢查是否存在）：

| 檔案 | 理由 |
|---|---|
| `fut1m/TXF/\d{4}-\d{2}-\d{2}-(day\|night).json` | 單一盤的歷史檔，存完不再變；最新一盤由 fut1m/TXF/index.json 檢查 |
| `tdcc/\d{2}.json` | 和 tdcc/meta.json、rank.json 同一次產生，由那兩個檔代表；下市商品的最後日期本來就停住 |
| `tdcc/bf.json` | 補歷史的進度紀錄，只有手動補歷史時才變 |
| `congress-docs.json` | 已讀過的申報編號，沒有日期；和 congress.json 同一次產生 |
| `tw-officials-docs.json` | 已讀過的期別編號，沒有資料日期；和 tw-officials.json 同一次產生 |
| `f13-cusip.json` | CUSIP 對股票代號的對照表，沒有日期；和 f13.json 同一次產生 |
| `congress-arch/(index\|\d{4}).json` | 手動補的往年資料，補完就不再更新 |
| `insider-arch/(index\|\d{4}).json` | 手動補的往年資料，補完就不再更新 |
| `podcast/shows.json` | 人工維護的節目清單，不是排程產物 |
| `poll-policy.json` | 人工維護的輪詢設定，不是排程產物 |

規則以 `scripts/data-stale-alert.mjs` 的 `RULES`、`EXCLUDED` 為準。新增資料檔時要在那裡登記，新增寫資料的 workflow 時要加進 `data-stale-alert.yml` 的清單；測試會檢查這兩件事。

## Issue

- 用內文的固定標記找同一則，包含已關閉的；只認 `github-actions[bot]` 開的。已關閉而仍有異常時，重新開啟同一則。
- 內容沒變就不寫入。恢復後標題改成「資料過期告警（已恢復）」，不自動關閉。
- 只有 main 上由 `workflow_run` 觸發的執行能寫（`--write`），其他環境會直接失敗。本機預設只印結果：`node scripts/data-stale-alert.mjs`（會讀一次證交所休市日表，不呼叫 GitHub）。

## 已知盲點

- **所有上游 workflow 都沒有執行時，這個告警也不會執行**（例如 Actions 停擺、排程被停用）。它沒有自己的 cron。
- 期限過了之後，要等下一支資料 workflow 跑完才會檢查，不會剛好在 09:00 發出。
- 同一則 Issue 維持開啟時，GitHub 不會為「編輯內容」發通知；第一次開啟和重新開啟才會。處理完把 Issue 關閉，下次過期重新開啟時就會有通知。
- 颱風假這類臨時休市不在休市日表裡，隔天可能誤報，資料補上後會改成已恢復。
- 12 月初證交所已換成明年的表時，11 月的日子查不到，會短暫出現「休市日表未涵蓋」。
- `etf-divmix.json`、`confai.json` 有新內容才寫檔，分不出「沒有新公告」和「抓不到」，期限較寬。
- `twse.json`、`tpex.json` 的 `snap`，以及 `macro.json` 的月／季數列，不逐一檢查。
