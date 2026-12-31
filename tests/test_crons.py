#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""cron 腳本的單元測試
- 配息：除息日持股 × 每單位、持股 0 不寫、重複執行不重複入帳
- 收盤價：TWSE 解析、「資料沒變 → 靜默」
用法: python tests/test_crons.py
"""
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS  " if cond else "FAIL  ") + name + (("  << " + str(detail)) if (detail and not cond) else ""))
    return bool(cond)


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


# ---------------- 配息（不動真檔，用 temp 複本） ----------------
tmp = tempfile.mkdtemp(prefix="kb_cron_")
docs = os.path.join(tmp, "docs")
shutil.copytree(os.path.join(BASE, "docs"), docs)
cfg = json.load(open(os.path.join(docs, "config.json"), encoding="utf-8"))

ha_dir = os.path.join(docs, "data", "ha", cfg["links"]["ha"])
tu_dir = os.path.join(docs, "data", "tu", cfg["links"]["tu"])
json.dump({"kid": "ha", "version": 1, "updated": "", "events": [
    {"id": "t1", "type": "deposit", "date": "2026-01-02", "amount": 1000, "rate": 0.05, "term_years": None},
    {"id": "t2", "type": "buy", "date": "2026-01-05", "ticker": "0056", "amount": 900,
     "price_used": 45.0, "price_date": "2026-01-02", "shares": 20},
    {"id": "t3", "type": "sell", "date": "2026-06-01", "ticker": "0056", "shares": 5,
     "price_used": 45.0, "price_date": "2026-05-29", "amount": 225},
]}, open(os.path.join(ha_dir, "events.json"), "w", encoding="utf-8"), ensure_ascii=False)
json.dump({"kid": "tu", "version": 1, "updated": "", "events": [
    {"id": "t9", "type": "deposit", "date": "2026-01-02", "amount": 500, "rate": 0.05, "term_years": None},
]}, open(os.path.join(tu_dir, "events.json"), "w", encoding="utf-8"), ensure_ascii=False)

dc = load(os.path.join(BASE, "scripts", "dividend_cron.py"), "dc")
dc.DOCS = docs
dc.CFG = cfg
pushed = []
dc.push = lambda msg: (pushed.append(msg), (True, ""))[1]
dc.pull = lambda: None   # 測試不要真的動 git

check("配息：抓得到 0056 的配息紀錄", len(dc.dividends("0056")) >= 2, len(dc.dividends("0056")))
check("持股計算：除息日 2026-10-22 應為 15 股",
      dc.held_on(json.load(open(os.path.join(ha_dir, "events.json"), encoding="utf-8"))["events"], "0056", "2026-10-22") == 15)

os.chdir(tmp)
dc.main()
ev_ha = json.load(open(os.path.join(ha_dir, "events.json"), encoding="utf-8"))["events"]
divs = [e for e in ev_ha if e["type"] == "dividend"]
check("配息：有持股 → 寫入 dividend 事件", len(divs) > 0, divs)
d1022 = [e for e in divs if e["date"] == "2026-10-22"]
check("配息：2026-10-22 每股 1.72 × 15 股 = 26 元",
      bool(d1022) and d1022[0]["amount"] == 26 and d1022[0]["shares_at_ex"] == 15, d1022)
check("配息：只寫 0056（沒買 0050 就不該有 0050 的配息）",
      all(e["ticker"] == "0056" for e in divs))
ev_tu = json.load(open(os.path.join(tu_dir, "events.json"), encoding="utf-8"))["events"]
check("配息：沒有持股的小孩一筆都不寫", not [e for e in ev_tu if e["type"] == "dividend"])
check("配息：有寫入才 push 一次", len(pushed) == 1, pushed)

n_before = len(divs)
dc.main()
ev_ha2 = json.load(open(os.path.join(ha_dir, "events.json"), encoding="utf-8"))["events"]
check("配息：重複執行不會重複入帳",
      len([e for e in ev_ha2 if e["type"] == "dividend"]) == n_before, len(ev_ha2))
check("配息：第二次沒有新東西 → 不再 push", len(pushed) == 1, pushed)

# ---------------- 收盤價 ----------------
pc = load(os.path.join(BASE, "scripts", "prices_cron.py"), "pc")
rows = pc.twse("0050", "202612")
check("收盤價：TWSE 解析出本月交易日", len(rows) >= 15, len(rows))
check("收盤價：最後一筆收盤價合理（50~200）", 50 < rows[-1][1] < 200, rows[-1])
out = subprocess.run([sys.executable, os.path.join(BASE, "scripts", "prices_cron.py"), "--dry-run"],
                     capture_output=True, text=True, encoding="utf-8", cwd=BASE)
check("收盤價：--dry-run 資料未變 → 靜默且 exit 0",
      out.returncode == 0 and ("DRY" in out.stdout or out.stdout.strip() == ""),
      out.stdout[:120] + out.stderr[:120])
check("收盤價：dry-run 後 prices.json 沒被改動",
      json.load(open(os.path.join(BASE, "docs", "prices.json"), encoding="utf-8"))["0050"]["date"] == "2026-12-31")

shutil.rmtree(tmp, ignore_errors=True)
ok = sum(1 for _, c, _ in results if c)
print(f"\n===== {ok}/{len(results)} PASS =====")
for n, c, d in results:
    if not c:
        print("FAILED:", n, d)
sys.exit(0 if ok == len(results) else 1)
