#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""配息 cron（每月 1 號）：抓 0050 / 0056 的配息 → 依除息日當時持股寫入 dividend 事件 → commit

規則：
- 資料來源 Yahoo Finance chart events=div（已實測：0056 一年 4 次、0050 一年 2 次）
- 只有「除息日 ≤ 今天、該標的持股 > 0、且這筆還沒入帳」才寫
- 金額 = round(每單位 × 除息日持股) 到整數元；持股 0 → 只記錄不寫（靜默）
- 有寫入 → 輸出摘要；沒配息 → 完全靜默；抓取失敗 → 非零結束（cron 會通知）
- 帳上以「除息日」為入帳日（實際發放日通常晚一個月，家族內部帳簡化，已在 README 註明）

用法: python dividend_cron.py [--dry-run]
"""
import datetime
import json
import os
import subprocess
import sys
import urllib.request

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(BASE, "docs")
CFG = json.load(open(os.path.join(DOCS, "config.json"), encoding="utf-8"))
UA = {"User-Agent": "Mozilla/5.0"}
TICKERS = CFG["tickers"]


def get(url, timeout=30):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout).read().decode("utf-8", "replace")


def dividends(ticker):
    """回傳 [(除息日 'YYYY-MM-DD', 每單位金額), ...]"""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}.TW?range=2y&interval=1d&events=div"
    d = json.loads(get(url))
    ev = (d["chart"]["result"][0].get("events") or {}).get("dividends") or {}
    out = []
    for k, v in ev.items():
        dt = datetime.datetime.utcfromtimestamp(int(k)).strftime("%Y-%m-%d")
        out.append((dt, round(float(v["amount"]), 4)))
    return sorted(out)


def held_on(events, ticker, date):
    """除息日當天持股（買進/賣出都算）"""
    sh = 0.0
    for e in events:
        if e.get("ticker") != ticker or e.get("date", "") > date:
            continue
        if e["type"] == "buy":
            sh += float(e["shares"])
        elif e["type"] == "sell":
            sh -= float(e["shares"])
    return round(sh, 4)


def git(*args, capture=True):
    return subprocess.run(["git"] + list(args), cwd=BASE, capture_output=capture, text=True)


def pull():
    """先同步遠端，否則本機 events.json 可能是舊的（家長手機剛寫過）→ 持股算錯"""
    tok = open(os.path.expanduser("~/.github_token"), encoding="utf-8").read().strip()
    import base64
    auth = "Basic " + base64.b64encode(("x-access-token:" + tok).encode()).decode()
    subprocess.run(["git", "-c", "http.extraheader=Authorization: " + auth,
                    "pull", "--rebase", "--no-edit", "origin", "main"],
                   cwd=BASE, capture_output=True, text=True)


def push(msg):
    tok = open(os.path.expanduser("~/.github_token"), encoding="utf-8").read().strip()
    import base64
    auth = "Basic " + base64.b64encode(("x-access-token:" + tok).encode()).decode()
    git("pull", "--rebase", "--no-edit", "origin", "main")   # 家長可能剛從手機寫過，先同步
    git("add", "-A")
    git("-c", "user.name=AiBot Chao", "-c", "user.email=aibot.chao@gmail.com", "commit", "-m", msg, capture=False)
    r = subprocess.run(["git", "-c", f"http.extraheader=Authorization: {auth}",
                        "push", "origin", "HEAD:main"], cwd=BASE, capture_output=True, text=True)
    return r.returncode == 0, (r.stdout or "") + (r.stderr or "")


def main():
    dry = "--dry-run" in sys.argv
    today = datetime.date.today().isoformat()
    if not dry:
        pull()
    try:
        divs = {t: dividends(t) for t in TICKERS}
    except Exception as e:
        print(f"❌ 抓配息失敗：{e}")
        sys.exit(1)

    notes, written = [], 0
    for kid, name in CFG["names"].items():
        p = os.path.join(DOCS, "data", kid, CFG["links"][kid], "events.json")
        payload = json.load(open(p, encoding="utf-8"))
        events = payload["events"]
        have = {(e.get("ticker"), e.get("date")) for e in events if e.get("type") == "dividend"}
        added = []
        for t, rows in divs.items():
            for date, per_unit in rows:
                if date > today or (t, date) in have:
                    continue
                sh = held_on(events, t, date)
                if sh <= 0:
                    continue
                amt = int(round(per_unit * sh))
                if amt <= 0:
                    continue
                added.append({
                    "id": f"div-{t}-{date}", "type": "dividend", "date": date, "ticker": t,
                    "per_unit": per_unit, "shares_at_ex": sh, "amount": amt,
                    "note": f"{t} 配息 {per_unit}/股 × {sh} 股（除息日入帳）",
                })
        if not added:
            continue
        if dry:
            notes.append(f"[DRY] {name}: " + "; ".join(f"{a['date']} {a['ticker']} +{a['amount']}" for a in added))
            continue
        payload["events"] = events + added
        payload["updated"] = datetime.datetime.now().isoformat()
        open(p, "w", encoding="utf-8").write(json.dumps(payload, ensure_ascii=False, indent=2))
        notes.append(f"{name}: " + "; ".join(f"{a['date']} {a['ticker']} 配息 +{a['amount']} 元（{a['shares_at_ex']} 股）" for a in added))
        written += len(added)

    if not notes:
        return  # 靜默：沒有新配息
    if dry:
        print("\n".join(notes))
        return
    ok, log = push(f"kbank: 配息入帳 {written} 筆")
    if not ok:
        print("❌ 配息寫入後 push 失敗：" + log[-300:])
        sys.exit(1)
    print("💰 **配息自動入帳**\n" + "\n".join("- " + n for n in notes))


if __name__ == "__main__":
    main()
