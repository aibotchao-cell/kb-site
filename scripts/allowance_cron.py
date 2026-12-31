#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""零用金 cron（每天 07:10）：照 docs/allowance.json 的規則自動發放

規則欄位：
  {"id":"r1","kid":"ha","amount":100,"rate":0.05,
   "cycle":"monthly"|"yearly","day":5,"month":3,
   "start":"2027-01-01","end":null,"note":"零用金","active":true}

- monthly：每月 day 日（若該月沒有那天 → 用當月最後一天，例如 31 號 → 2/28）
- yearly ：每年 month 月 day 日
- 事件 id = `alw-<ruleId>-<YYYY-MM-DD>` → 天然去重，重複跑不會重複發
- 漏跑會補發（所有已到期但還沒入帳的期數都會補上）
- 有發放才輸出；沒事完全靜默；失敗非零結束

用法: python allowance_cron.py [--dry-run]
"""
import datetime
import json
import os
import subprocess
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(BASE, "docs")
CFG = json.load(open(os.path.join(DOCS, "config.json"), encoding="utf-8"))
ALLOW = os.path.join(DOCS, "allowance.json")


def last_day(y, m):
    nxt = datetime.date(y + (m == 12), 1 if m == 12 else m + 1, 1)
    return (nxt - datetime.timedelta(days=1)).day


def due_dates(rule, today):
    """回傳 [date, ...]：從 start 到 min(today, end) 之間所有已到期的發放日"""
    start = datetime.date.fromisoformat(rule["start"])
    end = datetime.date.fromisoformat(rule["end"]) if rule.get("end") else today
    stop = min(today, end)
    out = []
    if start > stop:
        return out
    day = int(rule.get("day") or 1)
    if rule.get("cycle") == "yearly":
        month = int(rule.get("month") or 1)
        for y in range(start.year, stop.year + 1):
            d = datetime.date(y, month, min(day, last_day(y, month)))
            if start <= d <= stop:
                out.append(d)
    else:  # monthly
        y, m = start.year, start.month
        while (y, m) <= (stop.year, stop.month):
            d = datetime.date(y, m, min(day, last_day(y, m)))
            if start <= d <= stop:
                out.append(d)
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def git(*args, auth=False):
    tok = open(os.path.expanduser("~/.github_token"), encoding="utf-8").read().strip()
    import base64
    header = "Basic " + base64.b64encode(("x-access-token:" + tok).encode()).decode()
    cmd = ["git", "-c", "http.extraheader=Authorization: " + header] + list(args) if auth else ["git"] + list(args)
    return subprocess.run(cmd, cwd=BASE, capture_output=True, text=True)


def main():
    dry = "--dry-run" in sys.argv
    # 2027-01-01 修正：一定要先 pull，否則本機的 allowance.json / events.json 可能是舊的，
    # 家長剛在手機設定的規則會讀不到（原本只在 push 前 pull，太晚）
    if not dry:
        git("pull", "--rebase", "--no-edit", "origin", "main", auth=True)
    if not os.path.exists(ALLOW):
        return  # 沒有設定檔 → 靜默
    rules = json.load(open(ALLOW, encoding="utf-8")).get("rules", [])
    today = datetime.date.today()
    notes, total = [], 0

    for kid in CFG["names"]:
        p = os.path.join(DOCS, "data", kid, CFG["links"][kid], "events.json")
        if not os.path.exists(p):
            continue
        payload = json.load(open(p, encoding="utf-8"))
        events = payload["events"]
        have = {e.get("id") for e in events}
        added = []
        for r in rules:
            if r.get("kid") != kid or not r.get("active", True):
                continue
            for d in due_dates(r, today):
                eid = "alw-%s-%s" % (r["id"], d.isoformat())
                if eid in have:
                    continue
                added.append({
                    "id": eid, "type": "deposit", "date": d.isoformat(),
                    "amount": float(r["amount"]),
                    "rate": float(r.get("rate", CFG.get("rate", 0.05))),
                    "term_years": None,
                    "note": r.get("note") or "零用金",
                })
        if not added:
            continue
        total += len(added)
        line = "%s：%s" % (CFG["names"][kid], "、".join("%s +%g" % (a["date"], a["amount"]) for a in added))
        notes.append(line)
        if dry:
            continue
        payload["events"] = events + added
        payload["updated"] = datetime.datetime.now().isoformat()
        open(p, "w", encoding="utf-8").write(json.dumps(payload, ensure_ascii=False, indent=2))

    if not notes:
        return  # 靜默
    if dry:
        print("[DRY] " + " / ".join(notes))
        return

    git("pull", "--rebase", "--no-edit", "origin", "main", auth=True)
    git("add", "-A")
    git("commit", "-m", "kbank: 零用金自動發放 %d 筆" % total)
    r = git("push", "origin", "HEAD:main", auth=True)
    if r.returncode != 0:
        print("❌ 零用金寫入後 push 失敗：" + (r.stdout or r.stderr)[-300:])
        sys.exit(1)
    print("💰 **零用金自動發放**\n" + "\n".join("- " + n for n in notes))


if __name__ == "__main__":
    main()
