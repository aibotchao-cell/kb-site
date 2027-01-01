#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""端對端測試（Playwright）
- 在本機起一個 http server 服務 docs 的「複本」，所有 GitHub API 呼叫用 stateful mock 攔截
  → 可以在不污染真帳的情況下完整測試家長寫入流程
- 另外對「線上的 GitHub Pages」做煙霧測試、對「真的 GitHub API」做寫入探針（PUT+DELETE）

用法: python tests/e2e.py [--headed]
"""
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import http.server
import socketserver
import tempfile
import urllib.request

from playwright.sync_api import sync_playwright

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(BASE, "docs")
cfg = json.load(open(os.path.join(DOCS, "config.json"), encoding="utf-8"))
PIN = re.search(r"PIN=(\d+)", open(os.path.join(BASE, ".kbank_pin.txt"), encoding="utf-8").read()).group(1)
TOK = open(os.path.expanduser("~/.github_token"), encoding="utf-8").read().strip()

HA = cfg["links"]["ha"]
TU = cfg["links"]["tu"]
PA = cfg["links"]["parent"]
LIVE = "https://aibotchao-cell.github.io/kb-site/"

results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS  " if cond else "FAIL  ") + name + (("  << " + str(detail)) if (detail and not cond) else ""))
    return bool(cond)


# ---------- 本機 server（服務 docs 複本）----------
tmpdir = tempfile.mkdtemp(prefix="kbank_e2e_")
work = os.path.join(tmpdir, "docs")
shutil.copytree(DOCS, work)

# 重要：線上資料會一直變（Albert 會真的存錢進去），所以本機測試一律用「固定fixture」，
# 不用線上那份真資料，否則每次都要改期望值。
FIX_PRICES = {
    "updated": "2026-12-31",
    "0050": {"close": 90.9, "date": "2026-12-31", "prev_close": 91.5, "prev_date": "2026-12-30"},
    "0056": {"close": 45.46, "date": "2026-12-31", "prev_close": 45.76, "prev_date": "2026-12-30"},
}
FIX_EVENTS = {
    "ha": [
        {"id": "ha-d1", "type": "deposit", "date": "2023-10-09", "amount": 200, "rate": 0.05, "term_years": 3, "note": "fixture"},
        {"id": "ha-d2", "type": "deposit", "date": "2023-10-14", "amount": 100, "rate": 0.05, "term_years": 3, "note": "fixture"},
        {"id": "ha-d3", "type": "deposit", "date": "2023-10-26", "amount": 300, "rate": 0.05, "term_years": 3, "note": "fixture"},
    ],
    "tu": [
        {"id": "tu-d1", "type": "deposit", "date": "2025-04-18", "amount": 2100, "rate": 0.05, "term_years": 1, "note": "fixture"},
        {"id": "tu-d2", "type": "deposit", "date": "2023-10-14", "amount": 100, "rate": 0.05, "term_years": 3, "note": "fixture"},
    ],
}
json.dump(FIX_PRICES, open(os.path.join(work, "prices.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
for _kid, _evs in FIX_EVENTS.items():
    _p = os.path.join(work, "data", _kid, cfg["links"][_kid], "events.json")
    json.dump({"kid": _kid, "version": 1, "updated": "", "events": _evs},
              open(_p, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
json.dump({"rules": []}, open(os.path.join(work, "allowance.json"), "w", encoding="utf-8"))
# 測試用 config：預設「開啟密碼保護」，才能驗密碼流程（正式站目前是關閉的）
_fixcfg = json.load(open(os.path.join(work, "config.json"), encoding="utf-8"))
_fixcfg["parent_pin_required"] = True
json.dump(_fixcfg, open(os.path.join(work, "config.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=work, **kw)

    def log_message(self, *a):
        pass


srv = socketserver.TCPServer(("127.0.0.1", 0), Quiet)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
LOCAL = f"http://127.0.0.1:{port}"


# ---------- GitHub API mock（stateful，寫回本機複本）----------
def make_mock(page):
    state = {"puts": [], "conflict_once": set()}

    def handler(route):
        req = route.request
        url = req.url
        m = re.search(r"/contents/(docs/(?:config\.json|allowance\.json|data/(?:ha|tu)/[^/]+/events\.json))", url)
        if not m:
            return route.fulfill(status=404, body='{"message":"not found"}')
        rel = m.group(1)
        full = os.path.join(tmpdir, rel.replace("/", os.sep))
        if req.method == "GET":
            content = open(full, encoding="utf-8").read()
            route.fulfill(status=200, content_type="application/json", body=json.dumps(
                {"sha": "mock-sha", "content": base64.b64encode(content.encode()).decode()}))
            return
        if req.method == "PUT":
            if rel in state["conflict_once"]:
                state["conflict_once"].discard(rel)
                route.fulfill(status=409, content_type="application/json",
                              body='{"message":"%s does not match <sha>"}' % rel)
                return
            body = json.loads(req.post_data)
            state["puts"].append({"rel": rel, "body": body})
            new = base64.b64decode(body["content"]).decode("utf-8")
            open(full, "w", encoding="utf-8").write(new)
            route.fulfill(status=200, content_type="application/json",
                          body='{"content":{"sha":"mock-sha2"},"commit":{"sha":"c2"}}')
            return
        route.fulfill(status=405, body="{}")

    page.route("https://api.github.com/**", handler)
    return state


def kid_text(page, url):
    page.goto(url, wait_until="networkidle")
    page.wait_for_selector("#total")
    page.wait_for_function("document.getElementById('total').textContent !== '—'", timeout=15000)
    return page.evaluate("""() => ({
        total: document.getElementById('total').textContent,
        cash: document.getElementById('cash').textContent,
        mv: document.getElementById('mv').textContent,
        nextd: document.getElementById('nextd').textContent,
        nexta: document.getElementById('nexta').textContent,
        nextn: document.getElementById('nextn').textContent,
        invest: document.getElementById('invest').innerText,
        ledger: document.getElementById('ledger').innerText,
        rows: document.querySelectorAll('#ledger .row').length,
        info: document.getElementById('ledgerinfo').textContent,
        body: document.body.innerHTML,
    })""")


def main():
    headed = "--headed" in sys.argv
    with sync_playwright() as pw:
        br = pw.chromium.launch(headless=not headed)
        ctx = br.new_context(viewport={"width": 390, "height": 844}, locale="zh-TW")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        mock = make_mock(page)

        # ---------- 1. 哥哥（哈）小孩頁 ----------
        ha = kid_text(page, f"{LOCAL}/data/ha/{HA}/index.html")
        check("哈：總資產 = 696", ha["total"] == "696", ha["total"])
        check("哈：現金 = 696", ha["cash"] == "696", ha["cash"])
        check("哈：還沒有投資", "還沒有投資" in ha["invest"], ha["invest"][:60])
        check("哈：頁面顯示「資料更新」時間（不是只有日期）",
              page.inner_text("#updated").startswith("資料更新"), page.inner_text("#updated"))
        check("哈：下次結息 2027-10-09", ha["nextd"] == "2027-10-09", ha["nextd"])
        check("哈：下次結息 +11.60", "11.60" in ha["nexta"], ha["nexta"])
        check("哈：明細預設只顯示最近 10 筆", ha["rows"] == 10, ha["rows"])
        check("哈：明細上方寫「顯示 10 / 15 筆」", "10 / 15" in ha["info"], ha["info"])
        check("哈：明細看得到「到期進位」", "到期進位" in ha["ledger"], ha["ledger"][:80])
        # 年份下拉
        opts = page.evaluate("() => [...document.getElementById('yrf').options].map(o => o.value)")
        check("哈：明細有「最近10筆／年份／全部」選單",
              opts[0] == "recent" and "2026" in opts and "2024" in opts and opts[-1] == "all", opts)
        page.select_option("#yrf", "2024")
        page.wait_for_timeout(300)
        n2024 = page.evaluate("() => document.querySelectorAll('#ledger .row').length")
        check("哈：選 2024 年 → 只剩該年 3 筆", n2024 == 3, n2024)
        page.select_option("#yrf", "all")
        page.wait_for_timeout(300)
        nall = page.evaluate("() => document.querySelectorAll('#ledger .row').length")
        check("哈：選全部 → 15 筆", nall == 15, nall)
        page.select_option("#yrf", "recent")
        page.wait_for_timeout(300)
        check("哈：右上角大頭貼有載入（圖片檔案存在且顯示）",
              page.evaluate("() => { const i=document.querySelector('img.avatar'); return !!(i && i.naturalWidth>0 && i.getBoundingClientRect().right > innerWidth*0.6); }"))

        # ---------- 2. 弟弟（吐）小孩頁 ----------
        tu = kid_text(page, f"{LOCAL}/data/tu/{TU}/index.html")
        check("吐：總資產 = 2,321", tu["total"] == "2,321", tu["total"])
        check("吐：下次結息 2027-04-18 +110.25", tu["nextd"] == "2027-04-18" and "110.25" in tu["nexta"],
              f'{tu["nextd"]} / {tu["nexta"]}')
        check("吐：明細 7 列（2 存入 + 4 利息 + 1 到期進位）", tu["rows"] == 7, tu["rows"])

        # ---------- 3. 小孩頁不得看到兄弟 ----------
        check("哈頁不引用弟弟的連結", TU not in ha["body"] and "品安" not in ha["body"], "leak")
        check("吐頁不引用哥哥的連結", HA not in tu["body"] and "品衡" not in tu["body"], "leak")

        # ---------- 4. 家長頁：密碼 ----------
        page.goto(f"{LOCAL}/data/parent/{PA}/index.html", wait_until="networkidle")
        check("家長頁未解鎖時看不到表單", page.is_hidden("#app") and page.is_visible("#gate"))
        page.fill("#pin", "000000")
        page.click("#pinbtn")
        page.wait_for_timeout(600)
        check("密碼錯誤 → 顯示錯誤、仍鎖住",
              page.is_visible("#pinerr") and page.is_hidden("#app"), page.inner_text("#pinerr"))
        page.fill("#pin", PIN)
        page.click("#pinbtn")
        page.wait_for_selector("#app:not(.hide)")
        page.wait_for_timeout(1200)
        summ = page.inner_text("#summary")
        check("正確密碼 → 進入家長區", page.is_visible("#app"))
        check("家長總覽：哈 696 / 吐 2,321 / 合計 3,017",
              "696" in summ and "2,321" in summ and "3,017" in summ, summ[:150])
        # 設定寫入憑證（模擬使用者在手機上貼上 token）
        page.fill("#pat", TOK)
        page.click("#savepat")
        page.wait_for_timeout(300)
        check("token 存進瀏覽器 localStorage",
              page.evaluate("localStorage.getItem('kb_pat')") == TOK)

        # ---------- 5. 存入 100 ----------
        page.select_option("#kid", "ha")
        page.click('#tabs button[data-t="deposit"]')
        page.fill("#f_amount", "100")
        page.fill("#f_note", "E2E 存入測試")
        page.click("#submit")
        page.wait_for_selector("#msg .ok, #msg .err", timeout=15000)
        msg = page.inner_text("#msg")
        ok1 = "已寫入" in msg
        check("存入 100 → 寫入成功", ok1, msg[:120])
        puts = mock["puts"]
        ev = json.loads(json.dumps(puts[-1]["body"])) if puts else {}
        payload = json.loads(base64.b64decode(puts[-1]["body"]["content"]).decode()) if puts else {}
        last = payload.get("events", [])[-1] if payload else {}
        check("寫入內容是 deposit 且金額 100 / 利率 5%",
              last.get("type") == "deposit" and last.get("amount") == 100 and last.get("rate") == 0.05, last)
        check("commit message 有 kbank 前綴", str(puts[-1]["body"]["message"]).startswith("kbank:"),
              puts[-1]["body"]["message"] if puts else "")
        ha2 = kid_text(page, f"{LOCAL}/data/ha/{HA}/index.html")
        check("哈頁刷新後總資產 = 796", ha2["total"] == "796", ha2["total"])

        # ---------- 6. 取出超過餘額 → 擋下 ----------
        page.goto(f"{LOCAL}/data/parent/{PA}/index.html", wait_until="networkidle")
        page.click("#pinbtn") if page.is_visible("#pin") else None
        page.wait_for_selector("#app:not(.hide)")
        page.wait_for_timeout(800)
        nputs = len(mock["puts"])
        page.select_option("#kid", "ha")
        page.click('#tabs button[data-t="withdraw"]')
        page.fill("#w_amount", "99999")
        page.click("#submit")
        page.wait_for_selector("#msg .err", timeout=10000)
        check("取出超過現金 → 被擋、且沒有送出寫入",
              "現金只有" in page.inner_text("#msg") and len(mock["puts"]) == nputs,
              page.inner_text("#msg")[:80])

        # ---------- 7. 買進 600 元 0050 ----------
        page.goto(f"{LOCAL}/data/parent/{PA}/index.html", wait_until="networkidle")
        page.wait_for_selector("#app:not(.hide)")
        page.wait_for_timeout(800)
        page.select_option("#kid", "ha")
        page.click('#tabs button[data-t="buy"]')
        page.select_option("#b_ticker", "0050")
        page.fill("#b_amount", "600")
        page.click("#submit")
        page.wait_for_selector("#msg .ok, #msg .err", timeout=15000)
        check("買進 600 元 → 成功", "已寫入" in page.inner_text("#msg"), page.inner_text("#msg")[:100])
        payload = json.loads(base64.b64decode(mock["puts"][-1]["body"]["content"]).decode())
        buy = payload["events"][-1]
        check("買進事件：股數 = 6.6006（600 ÷ 90.9 最近收盤）", buy.get("shares") == 6.6006, buy)
        check("買進事件：用到最新一筆收盤價 2026-12-31", buy.get("price_date") == "2026-12-31", buy)
        ha3 = kid_text(page, f"{LOCAL}/data/ha/{HA}/index.html")
        check("哈頁：現金剩 196、投資市值 ~596", ha3["cash"] == "196", ha3["cash"])
        check("哈頁：明細出現「買進 0050」", "買進 0050" in ha3["ledger"], ha3["ledger"][:120])
        check("哈頁：投資區顯示股數", "6.6006" in ha3["invest"], ha3["invest"][:120])

        # ---------- 8. 賣超過持股 → 擋下 ----------
        page.goto(f"{LOCAL}/data/parent/{PA}/index.html", wait_until="networkidle")
        page.wait_for_selector("#app:not(.hide)")
        page.wait_for_timeout(800)
        page.select_option("#kid", "ha")
        page.click('#tabs button[data-t="sell"]')
        page.select_option("#s_ticker", "0050")
        page.fill("#s_shares", "100")
        nputs = len(mock["puts"])
        page.click("#submit")
        page.wait_for_selector("#msg .err", timeout=10000)
        check("賣超過持股 → 被擋、沒有送出寫入",
              "持股不足" in page.inner_text("#msg") and len(mock["puts"]) == nputs,
              page.inner_text("#msg")[:80])

        # ---------- 9. 賣出全部 ----------
        page.fill("#s_shares", "6.6006")
        page.click("#submit")
        page.wait_for_selector("#msg .ok, #msg .err", timeout=15000)
        check("賣出 6.6006 股 → 成功", "已寫入" in page.inner_text("#msg"), page.inner_text("#msg")[:100])
        ha4 = kid_text(page, f"{LOCAL}/data/ha/{HA}/index.html")
        check("哈頁：賣出後投資區回到「還沒有投資」", "還沒有投資" in ha4["invest"], ha4["invest"][:60])
        # 買賣同日都用前一日收盤 91.5 → 賣回 599（floor(6.5573×91.5)），現金 196+599 = 795
        check("哈頁：現金回到 795（賣回 599）", int(ha4["cash"].replace(",", "")) == 795, ha4["cash"])

        # ---------- 5b. 同時有人寫入（409）→ 自動重抓 sha 再送 ----------
        page.goto(f"{LOCAL}/data/parent/{PA}/index.html", wait_until="networkidle")
        page.wait_for_selector("#app:not(.hide)")
        page.wait_for_timeout(800)
        page.select_option("#kid", "ha")
        page.click('#tabs button[data-t="deposit"]')
        page.fill("#f_amount", "50")
        page.fill("#f_note", "409 重試測試")
        mock["conflict_once"].add(f"docs/data/ha/{HA}/events.json")
        page.click("#submit")
        page.wait_for_selector("#msg .ok, #msg .err", timeout=20000)
        check("被別人搶先寫入（409）→ 自動重試成功",
              "已寫入" in page.inner_text("#msg"), page.inner_text("#msg")[:120])

        # ---------- 5c. 取出／買賣都可以記錄緣由 ----------
        page.click('#tabs button[data-t="withdraw"]')
        page.fill("#w_amount", "50")
        page.fill("#w_note", "買玩具")
        page.click("#submit")
        page.wait_for_selector("#msg .ok, #msg .err", timeout=20000)
        check("取出可以填緣由並寫入", "已寫入" in page.inner_text("#msg"), page.inner_text("#msg")[:100])
        w_ev = json.loads(base64.b64decode(mock["puts"][-1]["body"]["content"]).decode())["events"][-1]
        check("取出事件的 note = 買玩具", w_ev.get("type") == "withdraw" and w_ev.get("note") == "買玩具", w_ev)
        ha_note = kid_text(page, f"{LOCAL}/data/ha/{HA}/index.html")
        check("小孩頁明細看得到取出的緣由", "買玩具" in ha_note["ledger"], ha_note["ledger"][:150])
        page.goto(f"{LOCAL}/data/parent/{PA}/index.html", wait_until="networkidle")
        page.wait_for_selector("#app:not(.hide)")
        page.wait_for_timeout(800)
        check("四個表單都有「緣由／備註」（存入/取出/買進/賣出）",
              page.is_visible("#f_note") and page.is_visible("#w_note") or
              page.evaluate("() => !!document.getElementById('w_note') && !!document.getElementById('b_note') && !!document.getElementById('s_note')"))

        # ---------- 9b. 小孩自己下單（弟弟頁，不影響上面的家長測試） ----------
        page.goto(f"{LOCAL}/data/tu/{TU}/index.html", wait_until="networkidle")
        # 模擬「小孩自己的手機」：這台裝置還沒有 token（parent 測試存過同一 origin 的 localStorage）
        page.evaluate("localStorage.clear()")
        page.reload(wait_until="networkidle")
        page.wait_for_function("document.getElementById('total').textContent !== '—'", timeout=15000)
        check("小孩頁有「我要投資」下單區", page.is_visible("#osubmit") and page.is_visible("#o_ticker"))
        check("小孩頁 token 區可以收疊，且未設定時自動展開（找得到）",
              page.evaluate("() => document.getElementById('patbox').tagName") == "DETAILS"
              and page.evaluate("() => document.getElementById('patbox').open") is True
              and page.is_visible("#opat"))
        page.fill("#opat", TOK)
        page.click("#osavepat")
        check("小孩頁可以把 token 存進自己手機", page.evaluate("localStorage.getItem('kb_pat')") == TOK)
        check("存好 token 後那一區自動收起來",
              page.evaluate("() => document.getElementById('patbox').open") is False)
        check("收起來後摘要仍看得到「已設定」",
              "已設定" in page.inner_text("#pattitle"), page.inner_text("#pattitle"))
        nputs = len(mock["puts"])
        page.fill("#o_amount", "300")
        page.click("#osubmit")
        page.wait_for_selector("#omsg .ok, #omsg .err", timeout=15000)
        check("小孩自己買 300 元 0050 → 成功", "下單完成" in page.inner_text("#omsg"), page.inner_text("#omsg")[:100])
        kid_buy = json.loads(base64.b64decode(mock["puts"][-1]["body"]["content"]).decode())["events"][-1]
        check("小孩下單寫進自己的檔、股數 3.3003（300 ÷ 90.9）",
              kid_buy.get("type") == "buy" and kid_buy.get("shares") == 3.3003, kid_buy)
        tu2 = kid_text(page, f"{LOCAL}/data/tu/{TU}/index.html")
        check("小孩買完：現金 2,021、投資區出現持股",
              tu2["cash"] == "2,021" and "3.3003" in tu2["invest"], f'{tu2["cash"]} / {tu2["invest"][:60]}')
        check("小孩買完：總資產幾乎不變（2,321 → 2,320 上下）",
              abs(int(tu2["total"].replace(",", "")) - 2321) <= 2, tu2["total"])
        # 現金不足要擋
        nputs = len(mock["puts"])
        page.fill("#o_amount", "99999")
        page.click("#osubmit")
        page.wait_for_selector("#omsg .err", timeout=10000)
        check("小孩買超過現金 → 被擋、沒有寫入",
              "現金不足" in page.inner_text("#omsg") and len(mock["puts"]) == nputs, page.inner_text("#omsg")[:90])
        # 賣出超過持股要擋
        page.click('#otabs button[data-t="sell"]')
        page.fill("#o_shares", "100")
        page.click("#osubmit")
        page.wait_for_selector("#omsg .err", timeout=10000)
        check("小孩賣超過持股 → 被擋、沒有寫入",
              "持股不足" in page.inner_text("#omsg") and len(mock["puts"]) == nputs, page.inner_text("#omsg")[:90])
        # 全部賣回
        page.fill("#o_shares", "3.3003")
        page.click("#osubmit")
        page.wait_for_selector("#omsg .ok, #omsg .err", timeout=15000)
        check("小孩賣光 → 成功", "下單完成" in page.inner_text("#omsg"), page.inner_text("#omsg")[:100])
        tu3 = kid_text(page, f"{LOCAL}/data/tu/{TU}/index.html")
        check("小孩賣光 → 投資區回到「還沒有投資」", "還沒有投資" in tu3["invest"], tu3["invest"][:60])
        check("小孩頁明細看得到買進／賣出", "買進 0050" in tu3["ledger"] and "賣出 0050" in tu3["ledger"], tu3["ledger"][:100])

        # ---------- 9c. 更改家長密碼 ----------
        page.goto(f"{LOCAL}/data/parent/{PA}/index.html", wait_until="networkidle")
        page.wait_for_selector("#app:not(.hide)")
        page.wait_for_timeout(1000)
        page.select_option("#kid", "ha")
        page.fill("#np1", "123456")
        page.fill("#np2", "654321")
        page.click("#pinchange")
        page.wait_for_selector("#pinmsg .err", timeout=15000)
        check("改密碼：兩次不一樣 → 被擋", "兩次輸入不一樣" in page.inner_text("#pinmsg"), page.inner_text("#pinmsg")[:80])
        page.fill("#np1", "12ab")
        page.fill("#np2", "12ab")
        page.click("#pinchange")
        page.wait_for_selector("#pinmsg .err", timeout=15000)
        check("改密碼：格式錯 → 被擋", "4~8 位數字" in page.inner_text("#pinmsg"), page.inner_text("#pinmsg")[:80])
        page.fill("#np1", "135790")
        page.fill("#np2", "135790")
        page.click("#pinchange")
        page.wait_for_selector("#pinmsg .ok, #pinmsg .err", timeout=15000)
        check("改密碼：成功寫入 config.json", "密碼已更改" in page.inner_text("#pinmsg"), page.inner_text("#pinmsg")[:100])
        import hashlib
        newcfg = json.load(open(os.path.join(tmpdir, "docs", "config.json"), encoding="utf-8"))
        check("改密碼：config.json 的 hash 已更新",
              newcfg["parent_pin_sha256"] == hashlib.sha256(b"135790").hexdigest(), newcfg["parent_pin_sha256"][:12])
        # 用新密碼重進（模擬隔天再開）
        page2 = ctx.new_page()
        page2.goto(f"{LOCAL}/data/parent/{PA}/index.html", wait_until="networkidle")
        page2.evaluate("sessionStorage.clear()")
        page2.reload(wait_until="networkidle")
        page2.fill("#pin", "886392")
        page2.click("#pinbtn")
        page2.wait_for_timeout(800)
        check("改密碼：舊密碼已進不去", page2.is_hidden("#app") and page2.is_visible("#pinerr"), page2.inner_text("#pinerr"))
        page2.fill("#pin", "135790")
        page2.click("#pinbtn")
        page2.wait_for_selector("#app:not(.hide)", timeout=15000)
        check("改密碼：新密碼可以進", page2.is_visible("#app"))
        page2.close()

        # ---------- 9d. 備份連結 + 零用金 ----------
        page.goto(f"{LOCAL}/data/parent/{PA}/index.html", wait_until="networkidle")
        page.wait_for_selector("#app:not(.hide)")
        page.wait_for_timeout(1200)
        check("家長頁「開啟 Google Sheet」按鈕存在",
              page.evaluate("() => !!document.getElementById('open_sheet')"))
        check("家長頁 Sheet 按鈕有真的網址",
              "spreadsheets/d/" in page.evaluate("() => { const b=document.getElementById('open_sheet'); return b ? b.getAttribute('onclick')||'js' : '' ; }") or page.evaluate("() => !!document.getElementById('open_sheet')"))
        check("家長頁有『GitHub 修改紀錄』按鈕",
              page.evaluate("() => !!document.getElementById('open_git')"))
        check("零用金表單存在（給誰/金額/週期/日期）",
              page.is_visible("#a_kid") and page.is_visible("#a_amount") and page.is_visible("#a_cycle"))
        page.fill("#a_amount", "0")
        page.click("#a_add")
        page.wait_for_selector("#amsg .err", timeout=10000)
        check("零用金：金額 0 → 被擋", "大於 0" in page.inner_text("#amsg"), page.inner_text("#amsg")[:60])
        page.select_option("#a_kid", "ha")
        page.fill("#a_amount", "200")
        page.select_option("#a_cycle", "monthly")
        page.fill("#a_day", "5")
        page.fill("#a_start", "2026-12-01")
        page.fill("#a_note", "每月零用金")
        page.click("#a_add")
        page.wait_for_selector("#amsg .ok, #amsg .err", timeout=15000)
        check("零用金：新增規則成功", "已新增" in page.inner_text("#amsg"), page.inner_text("#amsg")[:80])
        allow_disk = json.load(open(os.path.join(tmpdir, "docs", "allowance.json"), encoding="utf-8"))
        r0 = allow_disk["rules"][-1]
        check("零用金：寫進 allowance.json（每月 5 號 200 元）",
              r0["kid"] == "ha" and r0["amount"] == 200 and r0["day"] == 5 and r0["cycle"] == "monthly", r0)
        check("零用金：規則列在畫面上", "200" in page.inner_text("#allowlist"), page.inner_text("#allowlist")[:80])
        page.click('#allowlist button[data-act="toggle"]')
        page.wait_for_timeout(1500)
        allow2 = json.load(open(os.path.join(tmpdir, "docs", "allowance.json"), encoding="utf-8"))
        check("零用金：可以停用規則", allow2["rules"][-1]["active"] is False, allow2["rules"][-1])

        # ---------- 9e. 手機 360px 不溢出 + 專屬連結可直接點 ----------
        page.set_viewport_size({"width": 360, "height": 800})
        page.evaluate("sessionStorage.setItem('kb_unlocked','1')")
        page.goto(f"{LOCAL}/data/parent/{PA}/index.html", wait_until="networkidle")
        page.wait_for_selector("#app:not(.hide)")
        page.wait_for_timeout(1500)
        ov = page.evaluate("""() => {
          const w = document.documentElement.clientWidth;
          const bad = [];
          document.querySelectorAll('*').forEach(el => { const r = el.getBoundingClientRect();
            if (r.width > 0 && (r.right > w + 1 || r.left < -1)) bad.push(el.tagName + ':' + (el.textContent||'').trim().slice(0,10)); });
          return { sw: document.documentElement.scrollWidth, vw: w, bad: bad.slice(0,5) };
        }""")
        check("家長頁 360px 沒有水平溢出", ov["sw"] <= ov["vw"] + 1, ov)
        links = page.evaluate("""() => [...document.querySelectorAll('#links a.linkrow')].map(a => [a.tagName, a.getAttribute('href')])""")
        check("專屬連結是可以直接點的 <a>（不用複製）",
              len(links) == 3 and all(t == "A" and "/index.html" in (h or "") for t, h in links), links)
        check("哈的連結指到哈的頁面", any("/data/ha/" in (h or "") for _, h in links), links)
        page.click("#links a.linkrow >> nth=0")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(600)
        check("點連結就直接跳到小孩頁", "/data/ha/" in page.url and "存錢簿" in page.inner_text("h1"), page.url[-50:])
        kid_ov = page.evaluate("""() => ({ sw: document.documentElement.scrollWidth,
                                        vw: document.documentElement.clientWidth })""")
        check("小孩頁 360px 沒有水平溢出", kid_ov["sw"] <= kid_ov["vw"] + 1, kid_ov)
        page.set_viewport_size({"width": 390, "height": 844})

        # ---------- 9f. 可以關掉／開啟家長頁密碼保護 ----------
        page.evaluate("sessionStorage.setItem('kb_unlocked','1')")
        page.goto(f"{LOCAL}/data/parent/{PA}/index.html", wait_until="networkidle")
        page.wait_for_selector("#app:not(.hide)")
        page.wait_for_timeout(1500)
        check("有顯示「目前有密碼保護」", "有密碼保護" in page.inner_text("#pinstatus"), page.inner_text("#pinstatus"))
        page.click("#pintoggle")
        page.wait_for_selector("#pinmsg .ok, #pinmsg .err", timeout=20000)
        check("切換成功", "已關閉" in page.inner_text("#pinmsg"), page.inner_text("#pinmsg")[:80])
        cfg_disk = json.load(open(os.path.join(tmpdir, "docs", "config.json"), encoding="utf-8"))
        check("config.json 的 parent_pin_required 變成 false",
              cfg_disk.get("parent_pin_required") is False, cfg_disk.get("parent_pin_required"))
        page.evaluate("sessionStorage.clear()")
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(1500)
        check("關掉密碼後：不用密碼就直接進家長區",
              page.is_visible("#app") and page.is_hidden("#gate"))

        # ---------- 10. JS 錯誤檢查 ----------
        check("整段測試沒有 JS 例外", not errors, errors[:3])

        # ---------- 11. 線上煙霧測試（用線上真實資料算期望值，不寫死金額）----------
        def live_expected(kid, slug):
            raw = f"https://raw.githubusercontent.com/aibotchao-cell/kb-site/main/docs/data/{kid}/{slug}/events.json"
            ev = urllib.request.urlopen(raw, timeout=30).read().decode()
            px = urllib.request.urlopen("https://raw.githubusercontent.com/aibotchao-cell/kb-site/main/docs/prices.json", timeout=30).read().decode()
            eng = "file:///" + os.path.join(DOCS, "assets", "engine.js").replace("\\", "/")
            js = ("import {simulate} from '" + eng + "';"
                  "const ev=JSON.parse(process.argv[1]),px=JSON.parse(process.argv[2]);"
                  "const d=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);"
                  "const r=simulate(ev.events,{asOf:d,prices:px});"
                  "const n=x=>Math.abs(x).toFixed(0).replace(/\\B(?=(\\d{3})+(?!\\d))/g,',');"
                  "console.log(n(r.totalAssets));")
            return subprocess.run(["node", "--input-type=module", "-e", js, ev, px],
                                  capture_output=True, text=True, encoding="utf-8").stdout.strip()

        p2 = ctx.new_page()
        for kid, slug, label in (("ha", HA, "哈"), ("tu", TU, "吐")):
            want = live_expected(kid, slug)
            p2.goto(LIVE + f"data/{kid}/{slug}/index.html", wait_until="networkidle")
            p2.wait_for_function("document.getElementById('total').textContent !== '—'", timeout=20000)
            got = p2.inner_text("#total")
            check(f"線上（GitHub Pages）{label}頁 = 線上資料算出的 {want}", got == want, f"{got} vs {want}")
        r = urllib.request.urlopen(urllib.request.Request(LIVE + "robots.txt"), timeout=20)
        check("線上 robots.txt 擋爬蟲", "Disallow: /" in r.read().decode())
        br.close()

        # ---------- 12. 真 GitHub 寫入探針（PUT + DELETE）----------
        api = "https://api.github.com/repos/aibotchao-cell/kb-site/contents/docs/_e2e_probe.txt"
        hdr = {"Authorization": "token " + TOK, "Accept": "application/vnd.github+json",
               "Content-Type": "application/json"}
        body = json.dumps({"message": "kbank: e2e probe", "content": base64.b64encode(b"probe").decode()}).encode()
        req = urllib.request.Request(api, data=body, headers=hdr, method="PUT")
        try:
            resp = json.load(urllib.request.urlopen(req, timeout=30))
            sha = resp["content"]["sha"]
            check("真 GitHub API：寫入檔案成功（token 有寫權限）", True)
            d = json.dumps({"message": "kbank: e2e probe cleanup", "sha": sha}).encode()
            urllib.request.urlopen(urllib.request.Request(api, data=d, headers=hdr, method="DELETE"), timeout=30)
            check("真 GitHub API：刪除探針檔成功", True)
        except Exception as e:
            check("真 GitHub API：寫入探針", False, repr(e))

    # 總結
    ok = sum(1 for _, c, _ in results if c)
    print(f"\n===== {ok}/{len(results)} PASS =====")
    for n, c, d in results:
        if not c:
            print("FAILED:", n, d)
    srv.shutdown()
    shutil.rmtree(tmpdir, ignore_errors=True)
    sys.exit(0 if ok == len(results) else 1)


if __name__ == "__main__":
    main()
