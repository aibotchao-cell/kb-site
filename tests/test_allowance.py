#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""零用金 cron 的邏輯測試（不寫真檔）
用法: python tests/test_allowance.py
"""
import datetime
import importlib.util
import json
import os
import shutil
import sys
import tempfile

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS  " if cond else "FAIL  ") + name + (("  << " + str(detail)) if (detail and not cond) else ""))
    return bool(cond)


spec = importlib.util.spec_from_file_location("alw", os.path.join(BASE, "scripts", "allowance_cron.py"))
alw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(alw)

D = datetime.date

# ---------- 週期計算 ----------
r = {"id": "m1", "kid": "ha", "amount": 100, "cycle": "monthly", "day": 5, "start": "2026-01-01"}
got = alw.due_dates(r, D(2026, 4, 5))
check("每月 5 號：1~4 月共 4 期", got == [D(2026, 1, 5), D(2026, 2, 5), D(2026, 3, 5), D(2026, 4, 5)], got)
check("每月 5 號：4/4 只有 3 期（當期還沒到）", len(alw.due_dates(r, D(2026, 4, 4))) == 3)

r31 = {"id": "m2", "kid": "ha", "amount": 100, "cycle": "monthly", "day": 31, "start": "2026-01-01"}
got = alw.due_dates(r31, D(2026, 3, 31))
check("每月 31 號：2 月自動用 2/28、4 月用 4/30",
      got == [D(2026, 1, 31), D(2026, 2, 28), D(2026, 3, 31)], got)

ry = {"id": "y1", "kid": "ha", "amount": 1000, "cycle": "yearly", "month": 9, "day": 1, "start": "2024-05-01"}
check("每年 9/1：從 2024 起算到 2026 共 3 期",
      alw.due_dates(ry, D(2026, 12, 31)) == [D(2024, 9, 1), D(2025, 9, 1), D(2026, 9, 1)])
check("每年 9/1：start 之後才發（2024-10 起算 → 只有 2 期）",
      len(alw.due_dates(dict(ry, start="2024-10-01"), D(2026, 12, 31))) == 2)

rend = dict(r, end="2026-03-31")
check("有結束日：只發到 3 月", alw.due_dates(rend, D(2026, 12, 31))[-1] == D(2026, 3, 5))
check("start 在未來 → 不發", alw.due_dates(dict(r, start="2027-01-01"), D(2026, 12, 31)) == [])

# ---------- 寫入 + 去重（用 temp 複本） ----------
tmp = tempfile.mkdtemp(prefix="kb_alw_")
docs = os.path.join(tmp, "docs")
shutil.copytree(os.path.join(BASE, "docs"), docs)
cfg = json.load(open(os.path.join(docs, "config.json"), encoding="utf-8"))
alw.DOCS = docs
alw.CFG = cfg
alw.ALLOW = os.path.join(docs, "allowance.json")
pushed = []
alw.git = lambda *a, **k: (pushed.append(a), type("R", (), {"returncode": 0, "stdout": "", "stderr": ""}))[1]
_pull_ok = []


def _git_recording(*a, **k):
    _pull_ok.append(a)
    pushed.append(a)
    return type("R", (), {"returncode": 0, "stdout": "", "stderr": ""})()
alw.git = _git_recording

ha = os.path.join(docs, "data", "ha", cfg["links"]["ha"], "events.json")
tu = os.path.join(docs, "data", "tu", cfg["links"]["tu"], "events.json")
# 固定 fixture：不要讓線上真實資料（家長真的存過錢、cron 真的發過零用金）影響斷言
json.dump({"kid": "ha", "version": 1, "updated": "", "events": [
    {"id": "fx-ha-1", "type": "deposit", "date": "2026-01-02", "amount": 1000, "rate": 0.05, "term_years": None},
]}, open(ha, "w", encoding="utf-8"), ensure_ascii=False)
json.dump({"kid": "tu", "version": 1, "updated": "", "events": [
    {"id": "fx-tu-1", "type": "deposit", "date": "2026-01-02", "amount": 500, "rate": 0.05, "term_years": None},
]}, open(tu, "w", encoding="utf-8"), ensure_ascii=False)
before = len(json.load(open(ha, encoding="utf-8"))["events"])
have_before = {e["id"] for e in json.load(open(ha, encoding="utf-8"))["events"]}
json.dump({"rules": [
    {"id": "m1", "kid": "ha", "amount": 100, "cycle": "monthly", "day": 5,
     "start": "2026-11-01", "note": "零用金", "active": True},
    {"id": "off", "kid": "ha", "amount": 999, "cycle": "monthly", "day": 1,
     "start": "2026-11-01", "active": False},
    {"id": "tu1", "kid": "tu", "amount": 50, "cycle": "monthly", "day": 10,
     "start": "2026-12-01", "active": True},
]}, open(alw.ALLOW, "w", encoding="utf-8"), ensure_ascii=False)

alw.main()
ev = json.load(open(ha, encoding="utf-8"))["events"]
added = [e for e in ev if e["id"] not in have_before]
check("零用金：已到期期數都補上（11/5、12/5）", [e["date"] for e in added] == ["2026-11-05", "2026-12-05"], added)
check("零用金：停用的規則不發", not any("alw-off" in e["id"] for e in ev))
check("零用金：金額與利率正確", added[0]["amount"] == 100 and added[0]["rate"] == 0.05, added[0])
pushes = lambda: len([x for x in pushed if x and x[0] == "push"])
check("零用金：有寫入就 push 一次", pushes() == 1, pushes())
check("零用金：跑之前會先 pull（否則讀不到家長剛設的規則）",
      any(c and c[0] == "pull" for c in _pull_ok), _pull_ok[:3])
check("零用金：pull 在最前面（比任何 push 都早）",
      _pull_ok and _pull_ok[0][0] == "pull", _pull_ok[:3])

n1 = len([e for e in ev if e["type"] == "deposit"])
alw.main()
ev2 = json.load(open(ha, encoding="utf-8"))["events"]
check("零用金：重複跑不會重複發",
      len([e for e in ev2 if e["type"] == "deposit"]) == n1 and pushes() == 1)

tu = os.path.join(docs, "data", "tu", cfg["links"]["tu"], "events.json")
evt = json.load(open(tu, encoding="utf-8"))["events"]
check("零用金：另一個小孩也照自己的規則發（12/10）",
      any(e["date"] == "2026-12-10" and e["amount"] == 50 for e in evt), evt[-3:])

# 停用後不再新增
json.dump({"rules": [
    {"id": "m1", "kid": "ha", "amount": 100, "cycle": "monthly", "day": 5,
     "start": "2026-11-01", "active": False},
]}, open(alw.ALLOW, "w", encoding="utf-8"), ensure_ascii=False)
alw.main()
check("零用金：把規則停用後就不再發", pushes() == 1, pushes())

shutil.rmtree(tmp, ignore_errors=True)
ok = sum(1 for _, c, _ in results if c)
print(f"\n===== {ok}/{len(results)} PASS =====")
for n, c, d in results:
    if not c:
        print("FAILED:", n, d)
sys.exit(0 if ok == len(results) else 1)
