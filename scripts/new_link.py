#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""重發某人的專屬連結（舊連結立刻失效）

用法:
  python scripts/new_link.py --show    # 只印出目前三條連結
  python scripts/new_link.py ha       # 重發哥哥（哈）的連結
  python scripts/new_link.py tu       # 重發弟弟（吐）的
  python scripts/new_link.py parent   # 重發家長頁（PIN 不變）

做的事：換掉 16 字元亂碼路徑 → 搬資料夾 → 重建頁面 → commit+push
"""
import base64
import json
import os
import random
import shutil
import subprocess
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(BASE, "docs")
CFG_PATH = os.path.join(DOCS, "config.json")
ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"
HOST = "https://aibotchao-cell.github.io/kb-site"


def seg():
    return "".join(random.choice(ALPHABET) for _ in range(16))


def cfg():
    return json.load(open(CFG_PATH, encoding="utf-8"))


def urls(c):
    out = {}
    for kid in c["names"]:
        out[c["names"][kid]] = f"{HOST}/data/{kid}/{c['links'][kid]}/index.html"
    out["家長"] = f"{HOST}/data/parent/{c['links']['parent']}/index.html"
    return out


def git(*args, auth=False):
    if auth:
        tok = open(os.path.expanduser("~/.github_token"), encoding="utf-8").read().strip()
        header = base64.b64encode(("x-access-token:" + tok).encode()).decode()
        cmd = ["git", "-c", "http.extraheader=Authorization: Basic " + header] + list(args)
    else:
        cmd = ["git"] + list(args)
    return subprocess.run(cmd, cwd=BASE, capture_output=True, text=True)


def main():
    if not sys.argv[1:]:
        print(__doc__)
        sys.exit(1)
    c = cfg()
    if sys.argv[1] == "--show":
        for k, v in urls(c).items():
            print(f"{k}: {v}")
        return
    who = sys.argv[1]
    if who not in list(c["names"]) + ["parent"]:
        print("只能是 " + " / ".join(list(c["names"]) + ["parent"]))
        sys.exit(1)

    old = c["links"][who]
    new = seg()
    old_dir = os.path.join(DOCS, "data", who, old)
    new_dir = os.path.join(DOCS, "data", who, new)
    if os.path.isdir(old_dir):
        shutil.move(old_dir, new_dir)
    c["links"][who] = new
    json.dump(c, open(CFG_PATH, "w", encoding="utf-8"), ensure_ascii=False, indent=2)

    r = subprocess.run(["node", os.path.join(BASE, "scripts", "build_pages.mjs")],
                       capture_output=True, text=True, encoding="utf-8", cwd=BASE)
    if r.returncode != 0:
        print("❌ 重建頁面失敗：" + (r.stdout or "") + (r.stderr or ""))
        sys.exit(1)

    git("add", "-A")
    git("commit", "-m", f"kbank: 重發 {who} 專屬連結")
    git("pull", "--rebase", "--no-edit", "origin", "main", auth=True)
    ps = git("push", "origin", "HEAD:main", auth=True)
    if ps.returncode != 0:
        print("❌ push 失敗：" + (ps.stdout or "") + (ps.stderr or ""))
        sys.exit(1)
    print(f"✅ {who} 的專屬連結已重發（舊連結約 1 分鐘後失效）")
    print(urls(cfg())[who if who != "parent" else "家長"])


if __name__ == "__main__":
    main()
