# 小孩存錢帳戶（Kids Bank）

給 品衡（哈哈）與 品安（兔兔）的網銀式存錢簿。純靜態網站，資料存在 GitHub repo，家長用手機就能記帳。

- 網站：<https://aibotchao-cell.github.io/kb-site/>（根目錄是 404，入口只有三條專屬連結）
- 三條連結（家長頁最下方可複製）：`docs/config.json` → `links`
- Google Sheet 鏡子：「小孩存錢帳戶」（bot 帳號 aibot.chao@gmail.com 私有）

## 規則（2026-12-31 由 Albert 定案）

| 項目 | 規則 |
|---|---|
| 年利率 | 5%（`docs/config.json` 的 `rate`，可改） |
| 結息 | **滿整年才結、一年一次**；不滿一年不給 |
| 複利 | 每年利息滾入本金 |
| 給付 | 期滿／結清時**無條件進位**到整數（截圖 348 證明：347.29 → 348） |
| 到期 | 自動續存，本金連息續滾 |
| 期中提領 | 只給已完成整年的利息，FIFO 從最舊存款扣 |
| 投資 | 只有 0050 / 0056，零股 4 位；成交價＝**下單當日收盤價（13:30 收盤後 cron 13:40 更新；尚未更新時自動退回前一個交易日）**；不可透支 |
| 配息 | 每月 1 號自動查、按除息日持股入帳（帳上以除息日為入帳日，實際發放日晚一個月） |
| 權限 | 小孩連結只看自己；家長頁要 6 位 PIN（**家長頁最下方可自己改**，改完立刻生效） |
| 配色 | 淺色系，與「哈哈/吐吐 足球特輯」同一套語彙（#fff / #111 / #767676 / #f1f1f1 / #e9e9e9） |
| Sheet | 網站是正本；每天 23:00 同步。**五個快照分頁**（總覽／存款／利息／投資買賣／配息）會被覆寫，**`異動紀錄` 分頁只增不減**（append-only 帳本，網站上的資料被刪也留著）。家長頁可一鍵開啟 |
| 零用金 | 家長頁設定「每月 X 號／每年 M 月 D 日、金額、開始日」→ cron 每天 07:10 自動存入，漏跑會補發，重複跑不會重複發 |
| 修改紀錄 | 每次異動都是一個 git commit（`https://github.com/aibotchao-cell/kb-site/commits/main`），家長頁有直連 |

## 檔案結構

```
docs/                      # 推上 GitHub Pages 的內容（Pages 來源：main /docs）
  assets/engine.js         # ★ 唯一計算引擎（網站與 cron 共用）
  assets/kbank.css
  assets/ha.webp、tu.webp  # 小孩頁右上角大頭貼（換圖只要覆蓋同名檔）
  config.json              # 利率、標的、PIN hash、三條連結、sheet_id
  prices.json              # 收盤價（cron 更新）
  data/<kid>/<亂碼>/       # 每個小孩的 index.html + events.json（亂碼＝專屬連結）
  data/parent/<亂碼>/      # 家長頁
scripts/
  build_pages.mjs          # 產生三個頁面
  gen_seed.mjs             # 產生種子資料（截圖反推的 5 筆）
  verify_scenarios.mjs     # 多時點存提驗算 → VERIFICATION.md
  prices_cron.py           # 收盤價 cron
  dividend_cron.py         # 配息 cron
  sheet_sync.mjs           # Google Sheet 鏡射
  run_sheet_sync.sh        # Sheet 鏡射的 bash 包裝（成功靜默）
  new_link.py              # 重發專屬連結
  test_engine.mjs          # 單元測試
tests/
  e2e.py                   # 端對端（三角色 + 寫入流程，GitHub API 用 mock）
  test_crons.py            # cron 邏輯測試
```

## 日常操作

```bash
# 測試
node --test scripts/test_engine.mjs                      # 23 個單元測試
python tests/test_allowance.py                           # 14 個零用金測試
python tests/test_crons.py                               # 13 個 cron 測試
<hermes venv python> tests/e2e.py                        # 64 個 E2E（三角色＋下單＋改密碼＋零用金）
node scripts/verify_scenarios.mjs                        # 產生 VERIFICATION.md

# 資料
node scripts/gen_seed.mjs [--force]     # 重新產生種子（已存在會跳過）
node scripts/build_pages.mjs            # 改完 config 後重建頁面
python scripts/new_link.py --show       # 印出目前三條連結
python scripts/new_link.py ha           # 重發哥哥的連結（舊連結失效）

# cron（手動跑）
python scripts/prices_cron.py [--dry-run]
python scripts/dividend_cron.py [--dry-run]
node scripts/sheet_sync.mjs [--dry-run]
bash scripts/run_sheet_sync.sh
```

⚠️ 本機 git 操作注意：家長從手機寫入時是直接 commit 到 GitHub，本機可能落後。
請用 `git pull --rebase`；**若 rebase 卡住，先 `git rebase --continue`，不要 `--abort`**（會把還沒 push 的 commit 連檔案一起丟掉）。

## 小孩自己下單

小孩頁面下方有「我要投資」區：選 0050/0056 → 填金額（或賣出股數）→ 送出。
- 成交價一律用「前一個交易日收盤價」；送出後立刻生效、不需要家長核可（2026-12-31 定案）
- **第一次用要貼一次 GitHub token**（存在小孩自己手機的瀏覽器，不進 repo）
- 不可透支、不可賣超過持股；下單紀錄直接寫進自己的 `events.json`，看得到自己買了什麼

## 家長怎麼記一筆

1. 開家長連結 → 輸入 6 位 PIN
2. 第一次要貼一次 GitHub token（只存在手機瀏覽器 localStorage，不進 repo、不上傳）
3. 選小孩 → 選「存入／取出／買進／賣出」→ 填日期金額 → 送出
4. 小孩頁刷新即看到（前端即時計算，不需要等 cron）

## 資料格式（事件流）

`events.json` 只存「發生過的事」，利息與市值都是算出來的（`engine.js` 是唯一來源）：

```jsonc
{"kid":"ha","version":1,"events":[
  {"id":"...","type":"deposit","date":"2023-10-09","amount":200,"rate":0.05,"term_years":3,"note":""},
  {"id":"...","type":"withdraw","date":"2027-01-05","amount":100},
  {"id":"...","type":"buy","date":"2027-01-06","ticker":"0050","amount":1000,"price_used":90.9,"price_date":"2027-01-05","shares":11.0011},
  {"id":"...","type":"sell","date":"2027-02-01","ticker":"0050","shares":5,"price_used":92.1,"price_date":"2027-01-30","amount":461},
  {"id":"...","type":"dividend","date":"2026-10-22","ticker":"0056","per_unit":1.72,"shares_at_ex":10,"amount":17},
  {"id":"...","type":"adjust","date":"...","amount":-5,"note":"修正"}
]}
```

## cron（ITBot / it profile）

| 名稱 | 時間 | 腳本 |
|---|---|---|
| kbank-收盤價 | 週一~五 13:40 與 14:40 各一次 | `kbank_prices.py` → `prices_cron.py` |
| kbank-配息入帳 | 每月 1 號 08:00 | `kbank_dividend.py` → `dividend_cron.py` |
| kbank-零用金 | 每天 07:10 | `kbank_allowance.py` → `allowance_cron.py` |
| kbank-Sheet鏡射 | 每天 23:00 | `kbank_sheet_sync.py` → `run_sheet_sync.sh` |

三個都「沒事就完全靜默」，只有出錯或真的有新資料才講話。

## 已知風險（Albert 已知情並同意）

1. repo 是 **public**，知道 repo 的人能看到金額與 git 歷史。緩解：亂碼路徑、`robots.txt`、`noindex`、repo 名不含關鍵字。
2. 6 位 PIN 只是畫面閘門；真正的寫入憑證是手機裡的 GitHub token。手機丟了 → GitHub 後台撤 token（30 秒）。
3. 前端計算可被使用者自己改（只騙得到自己，repo 才算數）。
4. 收盤價來源 TWSE 為主、Yahoo 備援；兩邊都掛就沿用舊價並顯示資料日期。
5. 配息來源 Yahoo，以除息日入帳（實際發放日約晚一個月）；若與投信公告不符，用 `adjust` 事件修正，不改歷史。
