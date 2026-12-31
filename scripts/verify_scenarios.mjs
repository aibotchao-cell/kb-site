// verify_scenarios.mjs — 「不同時間點存入／取出」的驗算報告
// 用法: node scripts/verify_scenarios.mjs [--write]
// 產出 VERIFICATION.md（可貼給人看），同時印在 stdout
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulate, ntd, payoff } from '../docs/assets/engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const P = { '0050': { close: 90.9, date: '2026-12-31', prev_close: 91.5, prev_date: '2026-12-30' },
            '0056': { close: 45.46, date: '2026-12-31', prev_close: 45.76, prev_date: '2026-12-30' } };
const lines = [];
const p = (s = '') => lines.push(s);

function table(head, rows) {
  p('| ' + head.join(' | ') + ' |');
  p('|' + head.map(() => '---').join('|') + '|');
  for (const r of rows) p('| ' + r.join(' | ') + ' |');
  p();
}

p('# 驗算報告（自動產生）');
p('');
p(`產生時間：${new Date().toISOString().slice(0, 19).replace('T', ' ')}　｜　引擎：\`docs/assets/engine.js\`（網站與 cron 共用同一支）`);
p('');

/* ---------- 1. 利率公式：截圖四筆 ---------- */
p('## 1. 利率公式對得上歷史 4 筆（給付無條件進位）');
p('');
const gold = [[2100, 1, 2205], [200, 3, 232], [100, 3, 116], [300, 3, 348]];
table(['本金', '年數', '帳上複利後', '四捨五入', '無條件進位', '截圖金額', '結果'],
  gold.map(([pr, y, want]) => {
    const r = payoff(pr, y);
    return [pr, y, r.balance.toFixed(4), Math.round(r.balance), r.payout, want, r.payout === want ? '✅' : '❌'];
  }));

/* ---------- 2. 單筆 1000 元在不同時間點的餘額 ---------- */
const evA = [{ id: 'd1', type: 'deposit', date: '2026-03-15', amount: 1000 }];
p('## 2. 1000 元（5%）在不同時間點看餘額');
p('');
p('存入日 2026-03-15，每年 3/15 結息。**不滿一年不給息**。');
p('');
const datesA = ['2026-09-15', '2027-03-14', '2027-03-15', '2028-03-14', '2028-03-15', '2029-03-15', '2031-03-15'];
table(['查詢日', '經過時間', '現金', '累積利息', '說明'],
  datesA.map((d) => {
    const r = simulate(evA, { asOf: d, prices: P });
    const days = Math.round((new Date(d) - new Date('2026-03-15')) / 86400000);
    return [d, `${days} 天（約 ${(days / 30.44).toFixed(1)} 個月）`, ntd(r.cash, 2),
      (r.cash - 1000).toFixed(2), r.cash === 1000 ? '未滿一年 → 不給息' : '已結息（滾入本金）'];
  }));

/* ---------- 3. 期中提領在不同時間點 ---------- */
p('## 3. 期中提領：什麼時候領、領多少，差在哪');
p('');
p('原始：2026-03-15 存入 1000 元（5%）。四種情況都提 500 元，只是時間不同。');
p('');
const casesB = [
  ['2026-09-15', '未滿一年就領'],
  ['2027-03-14', '差一天滿一年'],
  ['2027-03-15', '滿一年當天'],
  ['2028-03-15', '滿兩年'],
];
table(['提領日', '情境', '提領前累積', '可提', '提後餘額', '下次結息', '說明'], casesB.map(([d, note]) => {
  const ev = [{ id: 'd1', type: 'deposit', date: '2026-03-15', amount: 1000 },
              { id: 'w1', type: 'withdraw', date: d, amount: 500 }];
  const before = simulate([ev[0]], { asOf: d, prices: P });
  const r = simulate(ev, { asOf: d, prices: P });
  const nextD = simulate(ev, { asOf: d, prices: P }).nextSettlement;
  return [d, note, ntd(before.cash, 2), '500', ntd(r.cash, 2), nextD ? nextD.date : '—',
    before.cash === 1000 ? '零碎期不給息' : '已先結息再扣本金'];
}));

/* ---------- 4. 多筆不同利率 / 到期續存 ---------- */
p('## 4. 多筆並存（不同利率、不同年期）');
p('');
const evC = [
  { id: 'a', type: 'deposit', date: '2024-01-10', amount: 500, rate: 0.05, term_years: 3 },
  { id: 'b', type: 'deposit', date: '2025-06-01', amount: 800, rate: 0.03 },
  { id: 'c', type: 'deposit', date: '2026-02-20', amount: 1200, rate: 0.05, term_years: 1 },
];
table(['查詢日', '現金合計', '本金合計', '下次結息', '下次 +金額', '備註'],
  ['2026-01-10', '2026-02-20', '2027-01-10', '2027-06-01', '2028-01-10'].map((d) => {
    const r = simulate(evC, { asOf: d, prices: P });
    return [d, ntd(r.cash, 2), ntd(r.principal, 2),
      r.nextSettlement ? r.nextSettlement.date : '—',
      r.nextSettlement ? '+' + ntd(r.nextSettlement.amount, 2) : '—',
      r.deposits.filter((x) => x.rollovered).length ? `${r.deposits.filter((x) => x.rollovered).length} 筆已到期續存` : ''];
  }));

/* ---------- 5. 投資：現金 → 股票 → 現金 ---------- */
p('## 5. 存款 ＋ 投資（0050）走一輪');
p('');
const evD = [
  { id: 'd1', type: 'deposit', date: '2026-01-05', amount: 5000 },
  { id: 'b1', type: 'buy', date: '2026-06-01', ticker: '0050', amount: 2000, price_used: 85.0, price_date: '2026-05-29', shares: 23.5294 },
  { id: 'b2', type: 'buy', date: '2026-09-01', ticker: '0050', amount: 1000, price_used: 88.0, price_date: '2026-08-31', shares: 11.3636 },
  { id: 's1', type: 'sell', date: '2026-11-02', ticker: '0050', shares: 10, price_used: 92.0, price_date: '2026-10-31', amount: 920 },
  { id: 'dv', type: 'dividend', date: '2026-07-21', ticker: '0050', per_unit: 0.6, shares_at_ex: 23.5294, amount: 14 },
];
table(['查詢日', '現金', '持股', '市值', '總資產', '已實現損益'],
  ['2026-06-01', '2026-07-21', '2026-09-01', '2026-11-02', '2027-01-05'].map((d) => {
    const r = simulate(evD, { asOf: d, prices: P });
    const h = r.invest[0];
    return [d, ntd(r.cash, 2), h ? h.shares : 0, ntd(r.marketValue, 2), ntd(r.totalAssets, 2), ntd(r.realized, 2)];
  }));

/* ---------- 6. 真實種子資料對帳 ---------- */
p('## 6. 真實種子資料（截圖反推）對帳');
p('');
const seeds = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/data/ha/' + JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/config.json'), 'utf8')).links.ha + '/events.json'), 'utf8'));
const seedsTu = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/data/tu/' + JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/config.json'), 'utf8')).links.tu + '/events.json'), 'utf8'));
const rha = simulate(seeds.events, { asOf: '2026-12-31', prices: P });
const rtu = simulate(seedsTu.events, { asOf: '2026-12-31', prices: P });
table(['小孩', '存入本金', '已結利息', '到期進位', '現金＝應給付', '手算'],
  [['哈', '600', '96', '0', ntd(rha.cash, 2), '232+116+348 = 696'],
   ['吐', '2200', '121', '0', ntd(rtu.cash, 2), '2205+116 = 2321']]);
p(`合計應付：**${ntd(rha.cash + rtu.cash, 2)} 元**（哈 ${ntd(rha.cash)} + 吐 ${ntd(rtu.cash)}）`);
p('');

const out = lines.join('\n');
fs.writeFileSync(path.join(ROOT, 'VERIFICATION.md'), out, 'utf8');
console.log(out);
