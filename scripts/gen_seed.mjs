// gen_seed.mjs — 產生種子資料（截圖反推的 5 筆存入）
// 用法: node scripts/gen_seed.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulate } from '../docs/assets/engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SITE = path.join(ROOT, 'docs');
const cfgPath = path.join(SITE, 'config.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

// 截圖反推（都是一筆存入；舊 3 筆標「投資」一律當存款，因為金額是用 5% 算的）
const SEEDS = {
  ha: [
    { id: 'ha-d1', type: 'deposit', date: '2023-10-09', amount: 200, rate: 0.05, term_years: 3, note: '舊紀錄（原標「投資」，實為 5% 存款）' },
    { id: 'ha-d2', type: 'deposit', date: '2023-10-14', amount: 100, rate: 0.05, term_years: 3, note: '舊紀錄（原標「投資」，實為 5% 存款）' },
    { id: 'ha-d3', type: 'deposit', date: '2023-10-26', amount: 300, rate: 0.05, term_years: 3, note: '舊紀錄（原標「投資」，實為 5% 存款）' },
  ],
  tu: [
    { id: 'tu-d1', type: 'deposit', date: '2025-04-18', amount: 2100, rate: 0.05, term_years: 1, note: '舊紀錄' },
    { id: 'tu-d2', type: 'deposit', date: '2023-10-14', amount: 100, rate: 0.05, term_years: 3, note: '舊紀錄（原標「投資」，實為 5% 存款）' },
  ],
};

const prices = JSON.parse(fs.readFileSync(path.join(SITE, 'prices.json'), 'utf8'));
const asOf = process.argv[2] || new Date().toISOString().slice(0, 10);

let ok = true;
for (const [kid, events] of Object.entries(SEEDS)) {
  const dir = path.join(SITE, 'data', kid, cfg.links[kid]);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'events.json');
  if (fs.existsSync(file) && !process.argv.includes('--force')) {
    console.log(`SKIP ${kid} (已存在 ${file})`);
    continue;
  }
  const payload = {
    kid,
    version: 1,
    seed_source: 'Albert 手機提醒事項截圖 2026-12-31（紅字日期＝給錢日）',
    updated: new Date().toISOString(),
    events,
  };
  fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
  const r = simulate(events, { asOf, prices });
  console.log(`${kid}: 寫入 ${events.length} 筆，asOf=${asOf} → 現金 ${r.cash}、本金 ${r.principal}、下次結息 ${r.nextSettlement?.date} +${r.nextSettlement?.amount}`);
  console.log(`   利息紀錄: ${r.interestLog.map((i) => `${i.date}+${i.amount}`).join(' ')}`);
  if (r.warnings.length) { ok = false; console.log('   ⚠️', r.warnings.join(' | ')); }
}
if (!ok) process.exit(1);
