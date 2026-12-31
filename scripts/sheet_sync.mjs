// sheet_sync.mjs — 把網站資料鏡射到 Google Sheet（唯讀鏡子，網站是正本）
// 用法:
//   node scripts/sheet_sync.mjs --create   # 第一次：建立「小孩存錢帳戶」試算表（印出 sheetId）
//   node scripts/sheet_sync.mjs            # 每天 23:00：全量覆寫四個分頁
//   node scripts/sheet_sync.mjs --dry-run  # 只印出要寫的東西
//
// 憑證：bot Google 帳號 aibot.chao@gmail.com 的 OAuth token（與其他 profile 共用的那一顆）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulate, round2 } from '../docs/assets/engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/config.json'), 'utf8'));
const TOKEN_FILE = process.env.KB_GOOGLE_TOKEN ||
  path.join(os.homedir(), 'Documents/Hermes_agent/hermes/profiles/albert/google_token.json');
const RAW = `https://raw.githubusercontent.com/${cfg.repo}/${cfg.branch}/docs`;
const TABS = ['總覽', '存款', '利息', '投資買賣', '配息'];   // 每日快照（clear + 覆寫）
const LEDGER = '異動紀錄';                                  // 只增不改的帳本（append-only）
const DRY = process.argv.includes('--dry-run');

/* ---------- Google OAuth ---------- */
async function accessToken() {
  const d = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
  const body = new URLSearchParams({
    client_id: d.client_id, client_secret: d.client_secret,
    refresh_token: d.refresh_token, grant_type: 'refresh_token',
  });
  const r = await fetch(d.token_uri, { method: 'POST', body });
  if (!r.ok) throw new Error('Google refresh 失敗: ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return (await r.json()).access_token;
}

/* ---------- 資料 ---------- */
async function jget(url) {
  const r = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
}

async function collect() {
  const prices = await jget(`${RAW}/prices.json`);
  const asOf = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const out = { asOf, kids: [] };
  for (const [kid, name] of Object.entries(cfg.names)) {
    const ev = await jget(`${RAW}/data/${kid}/${cfg.links[kid]}/events.json`);
    const r = simulate(ev.events, { asOf, prices });
    out.kids.push({ kid, name, r, events: ev.events });
  }
  return out;
}

function ledgerRows({ kids }) {
  const rows = [];
  for (const { name, r } of kids) {
    for (const e of r.ledger) {
      rows.push([name, e.date, e.type, e.amount, e.label + (e.detail ? ' ' + e.detail : ''), e.id || '']);
    }
  }
  return rows;
}

function buildRows({ asOf, kids }) {
  const tabs = Object.fromEntries(TABS.map((t) => [t, []]));
  for (const { name, r } of kids) {
    tabs['總覽'].push([name, r.cash, r.marketValue, r.totalAssets,
      r.nextSettlement ? r.nextSettlement.date : '', r.nextSettlement ? r.nextSettlement.amount : '',
      r.nextSettlement ? r.nextSettlement.days : '', r.realized]);
    for (const d of r.deposits) {
      const interest = round2(d.balance - d.original);
      tabs['存款'].push([name, d.date, d.original, (d.rate * 100).toFixed(1) + '%', d.term ?? '續存',
        d.balance, interest, d.note || '']);
    }
    for (const i of r.interestLog) {
      tabs['利息'].push([name, i.date, i.amount, i.balance, i.dep]);
    }
    for (const e of r.ledger) {
      if (e.type === 'buy' || e.type === 'sell') {
        tabs['投資買賣'].push([name, e.date, e.type === 'buy' ? '買進' : '賣出', e.ticker,
          e.shares, e.price, e.priceDate || '', e.amount, e.realized ?? '']);
      }
      if (e.type === 'dividend') {
        tabs['配息'].push([name, e.date, e.ticker, '', '', e.amount]);
      }
    }
  }
  const head = {
    '總覽': ['小孩', '現金', '投資市值', '總資產', '下次結息日', '下次利息', '還有幾天', '已實現損益'],
    '存款': ['小孩', '存入日', '原始金額', '年利率', '年期', '目前本金', '累計利息', '備註'],
    '利息': ['小孩', '結息日', '利息金額', '結息後本金', '來源存款'],
    '投資買賣': ['小孩', '日期', '動作', '標的', '股數', '成交價', '成交價日期', '金額', '已實現損益'],
    '配息': ['小孩', '日期', '標的', '每單位', '持股', '金額'],
  };
  for (const t of TABS) tabs[t] = [head[t], ...tabs[t]];
  return tabs;
}

/* ---------- Sheets API ---------- */
async function sheets(at, method, url, body) {
  const r = await fetch(url, {
    method,
    headers: { Authorization: 'Bearer ' + at, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`${method} ${url.split('/').slice(-2).join('/')} → ${r.status} ${txt.slice(0, 300)}`);
  return txt ? JSON.parse(txt) : {};
}

async function createSheet(at) {
  const s = await sheets(at, 'POST', 'https://sheets.googleapis.com/v4/spreadsheets', {
    properties: { title: '小孩存錢帳戶', locale: 'zh_TW', timeZone: 'Asia/Taipei' },
    sheets: TABS.map((t) => ({ properties: { title: t } })),
  });
  console.log('SHEET_ID=' + s.spreadsheetId);
  console.log('URL=' + s.spreadsheetUrl);
  return s.spreadsheetId;
}

async function main() {
  const at = await accessToken();
  const localCfgPath = path.join(ROOT, 'docs/config.json');
  if (process.argv.includes('--create')) {
    const id = await createSheet(at);
    cfg.sheet_id = id;
    fs.writeFileSync(localCfgPath, JSON.stringify(cfg, null, 2), 'utf8');
    console.log('已寫入 docs/config.json（sheet_id）');
    return;
  }
  if (!cfg.sheet_id) throw new Error('還沒有 sheet_id，先跑 --create');
  const data = await collect();
  const tabs = buildRows(data);
  if (DRY) {
    console.log(JSON.stringify(tabs, null, 2));
    return;
  }
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${cfg.sheet_id}`;

  // ---- 快照分頁（可覆寫）----
  const ranges = TABS.map((t) => `'${t}'!A1:Z2000`);
  await sheets(at, 'POST', base + '/values:batchClear', { ranges });
  const res = await sheets(at, 'POST', base + '/values:batchUpdate', {
    valueInputOption: 'USER_ENTERED',
    data: TABS.map((t) => ({ range: `'${t}'!A1`, values: tabs[t] })),
  });
  const n = TABS.reduce((s, t) => s + tabs[t].length - 1, 0);

  // ---- 異動紀錄（append-only：只增不改，網站上的資料被刪也留著）----
  const meta = await sheets(at, 'GET', base + '?fields=sheets.properties.title');
  if (!meta.sheets.some((s) => s.properties.title === LEDGER)) {
    await sheets(at, 'POST', base + ':batchUpdate',
      { requests: [{ addSheet: { properties: { title: LEDGER } } }] });
    await sheets(at, 'POST', base + `/values/'${LEDGER}'!A1:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      { values: [['小孩', '日期', '類型', '金額', '說明', '事件ID']] });
  }
  const existing = await sheets(at, 'GET', base + `/values/'${LEDGER}'!A1:F100000`);
  const seen = new Set((existing.values || []).slice(1).map((r) => `${r[0]}|${r[5]}`));
  const fresh = ledgerRows(data).filter((r) => !seen.has(`${r[0]}|${r[5]}`));
  if (fresh.length) {
    await sheets(at, 'POST', base + `/values/'${LEDGER}'!A1:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      { values: fresh });
  }

  console.log(`📊 Sheet 已同步 ${n} 列快照（${TABS.join(' / ')}），${LEDGER} 新增 ${fresh.length} 列，資料日 ${data.asOf}`);
  if (res.totalUpdatedCells) console.log(`   ${res.totalUpdatedCells} 個儲存格`);
}

main().catch((e) => { console.error('❌ ' + e.message); process.exit(1); });
