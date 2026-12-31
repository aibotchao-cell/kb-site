#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""收盤價 cron：抓 0050 / 0056 最近兩個交易日收盤價 → docs/prices.json → commit+push

- TWSE 為主（已實測可通），失敗才退 Yahoo Chart API
- 資料沒變（假日／資料還沒更新）→ 完全靜默、不 commit
- 失敗 → 非零結束（讓 cron 發錯誤通知）
用法: python prices_cron.py [--dry-run]
"""
import json
import os
import re
import subprocess
import sys
import urllib.request
import datetime

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(BASE, "docs")
PRICES = os.path.join(DOCS, "prices.json")
TICKERS = ["0050", "0056"]
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}


def get(url, timeout=30):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout).read().decode("utf-8", "replace")


def twse(stock, yyyymm):
    """回傳 [(date, close), ...] 由舊到新"""
    url = ("https://www.twse.com.tw/exchangeReport/STOCK_DAY?response=json"
           f"&date={yyyymm}01&stockNo={stock}")
    d = json.loads(get(url))
    out = []
    for row in d.get("data") or []:
        roc, close = row[0], row[6]
        if close in ("--", "", None):
            continue
        y, m, dd = roc.split("/")
        date = "%04d-%02d-%02d" % (int(y) + 1911, int(m), int(dd))
        out.append((date, float(close.replace(",", ""))))
    return out


def yahoo(stock):
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{stock}.TW"
           "?range=1mo&interval=1d")
    d = json.loads(get(url))
    r = d["chart"]["result"][0]
    ts, cl = r["timestamp"], r["indicators"]["quote"][0]["close"]
    out = []
    for t, c in zip(ts, cl):
        if c is None:
            continue
        out.append((datetime.datetime.utcfromtimestamp(t).strftime("%Y-%m-%d"), round(float(c), 2)))
    return out


def push(msg):
    tok = open(os.path.expanduser("~/.github_token"), encoding="utf-8").read().strip()
    auth = "https://github.com/aibotchao-cell/kb-site.git"
    subprocess.run(["git", "pull", "--rebase", "--no-edit", "origin", "main"], cwd=BASE, capture_output=True)
    subprocess.run(["git", "add", "docs/prices.json"], cwd=BASE, check=True)
    subprocess.run(["git", "-c", "user.name=AiBot Chao", "-c", "user.email=aibot.chao@gmail.com",
                    "commit", "-m", msg], cwd=BASE, check=False, capture_output=True)
    r = subprocess.run(["git", "-c", "http.extraheader=Authorization: Basic " +
                        __import__("base64").b64encode(("x-access-token:" + tok).encode()).decode(),
                        "push", auth.replace("https://", "https://"), "HEAD:main"],
                       cwd=BASE, capture_output=True, text=True)
    return r.returncode == 0, (r.stdout or "") + (r.stderr or "")


def main():
    dry = "--dry-run" in sys.argv
    now = datetime.datetime.now()
    new = {}
    problems = []
    for t in TICKERS:
        rows = []
        for delta in (0, 1):  # 這個月抓不到就退上個月
            m = now.replace(day=1) - datetime.timedelta(days=delta * 28)
            try:
                rows = twse(t, m.strftime("%Y%m"))
                if len(rows) >= 2:
                    break
            except Exception as e:
                problems.append(f"{t} TWSE 失敗: {e}")
        if len(rows) < 2:
            try:
                rows = yahoo(t)
                problems.append(f"{t} 改用 Yahoo")
            except Exception as e:
                problems.append(f"{t} Yahoo 也失敗: {e}")
        if len(rows) < 2:
            print("❌ 抓不到收盤價：" + "；".join(problems))
            sys.exit(1)
        rows.sort()
        new[t] = {"close": rows[-1][1], "date": rows[-1][0],
                  "prev_close": rows[-2][1], "prev_date": rows[-2][0]}
    new["updated"] = new["0050"]["date"]

    old = {}
    if os.path.exists(PRICES):
        try:
            old = json.load(open(PRICES, encoding="utf-8"))
        except Exception:
            old = {}
    unchanged = all(old.get(t, {}).get("date") == new[t]["date"] and
                    old.get(t, {}).get("close") == new[t]["close"] for t in TICKERS)
    if unchanged:
        return  # 靜默：假日或資料還沒更新
    if dry:
        print("DRY", json.dumps(new, ensure_ascii=False))
        return
    old_txt = open(PRICES, encoding="utf-8").read() if os.path.exists(PRICES) else ""
    new_txt = json.dumps(new, ensure_ascii=False, indent=2)
    open(PRICES, "w", encoding="utf-8").write(new_txt)
    ok, log = push(f"kbank: prices {new['updated']} 0050={new['0050']['close']} 0056={new['0056']['close']}")
    if not ok:
        open(PRICES, "w", encoding="utf-8").write(old_txt)  # 回滾檔案
        print("❌ prices push 失敗：" + log[-300:])
        sys.exit(1)
    print(f"📈 收盤價更新 {new['updated']}：0050 {new['0050']['close']} / 0056 {new['0056']['close']}（已推上網站）")
    if problems:
        print("   ⚠️ " + "；".join(problems))


if __name__ == "__main__":
    main()
