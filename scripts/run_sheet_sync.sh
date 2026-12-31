#!/bin/bash
# Sheet 鏡射（每天 23:00）：node 執行，路徑寫死避免 cron PATH 問題
cd "C:/Users/YO/Documents/Hermes_agent/hermes/profiles/it/workspace/kids_bank" || exit 1
LOG=".sheet_sync.log"
OUT=$(node scripts/sheet_sync.mjs 2>&1)
RC=$?
echo "[$(date '+%Y-%m-%d %H:%M:%S')] rc=$RC $OUT" >> "$LOG"
tail -n 200 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
if [ $RC -ne 0 ]; then
  echo "❌ 小孩存錢帳戶 → Google Sheet 同步失敗："
  echo "$OUT" | tail -5
  exit $RC
fi
# 成功 → 完全靜默（no_agent 空輸出 = 不吵 Albert）；只有失敗才講話
exit 0
