// 單元測試：node --test scripts/test_engine.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  round2, ceilYuan, payoff, addYears, simulate, priceFor, validateBuy, validateSell, ntd,
} from '../docs/assets/engine.js';

const P = { '0050': { close: 90.9, date: '2026-12-31', prev_close: 89.5, prev_date: '2026-12-30' },
            '0056': { close: 45.46, date: '2026-12-31', prev_close: 45.0, prev_date: '2026-12-30' } };

/* ===== 1. 黃金測資：截圖四筆（這是整套系統的基準） ===== */
test('payoff 對得上截圖四筆（含 348 證明是無條件進位）', () => {
  assert.deepEqual([payoff(2100, 1), payoff(200, 3), payoff(100, 3), payoff(300, 3)].map((r) => r.payout),
    [2205, 232, 116, 348]);
});

test('300 元 3 年：帳上 347.29、給付 348、進位差 0.71', () => {
  const r = payoff(300, 3);
  assert.equal(r.balance, 347.29);
  assert.equal(r.payout, 348);
  assert.equal(r.roundup, 0.71);
});

test('round2 不會把 1.005 變 1.00', () => {
  assert.equal(round2(1.005), 1.01);
  assert.equal(round2(231.525), 231.53);
  assert.equal(ceilYuan(347.29), 348);
  assert.equal(ceilYuan(348.0), 348); // 不會變 349
});

/* ===== 2. 滿整年才給息 ===== */
test('364 天 → 0 利息（不滿一年不給）', () => {
  const ev = [{ id: 'd1', type: 'deposit', date: '2026-01-01', amount: 1000 }];
  assert.equal(simulate(ev, { asOf: '2026-12-31' }).cash, 1000);
});
test('365 天（滿 1 年）→ 50 利息', () => {
  const ev = [{ id: 'd1', type: 'deposit', date: '2026-01-01', amount: 1000 }];
  const r = simulate(ev, { asOf: '2027-01-01' });
  assert.equal(r.cash, 1050);
  assert.equal(r.interestLog.length, 1);
});
test('2/29 存入 → 週年日落在 2/28，不會爆掉', () => {
  assert.equal(addYears('2024-02-29', 1), '2025-02-28');
  assert.equal(addYears('2024-02-29', 4), '2028-02-29');
});

/* ===== 3. 不同時點的存提驗算（Albert 要求的「模擬不同時間」） ===== */
test('情境A：1000 元存 3 年，逐年利息 50/52.5/55.13，餘額 1157.63', () => {
  const ev = [{ id: 'd1', type: 'deposit', date: '2026-01-01', amount: 1000, term_years: 3 }];
  const at = (d) => simulate(ev, { asOf: d });
  assert.equal(at('2026-12-31').cash, 1000);      // 未滿一年
  assert.equal(at('2027-01-01').cash, 1050);      // 1 年
  assert.equal(at('2028-01-01').cash, 1102.5);    // 2 年
  assert.equal(at('2029-01-01').cash, 1158);      // 3 年期滿 → ceil(1157.63) = 1158
  const r = at('2029-01-01');
  assert.deepEqual(r.interestLog.map((i) => i.amount), [50, 52.5, 55.13]);
  assert.equal(r.deposits[0].rollovered, true);
  assert.equal(r.deposits[0].term, null); // 期滿後續存
});

test('情境B：期中提領（2.5 年時提 500）→ 只給 2 個整年利息，零碎期不給', () => {
  const ev = [
    { id: 'd1', type: 'deposit', date: '2026-01-01', amount: 1000 },
    { id: 'w1', type: 'withdraw', date: '2028-07-01', amount: 500 },
  ];
  const r = simulate(ev, { asOf: '2028-07-01' });
  // 1000 → 1050 → 1102.5，提 500 → 602.5
  assert.equal(r.cash, 602.5);
  // 再過半年（2029-01-01）才結息：602.5 × 5% = 30.13
  const r2 = simulate(ev, { asOf: '2029-01-01' });
  assert.equal(r2.cash, 632.63);
});

test('情境C：提領 FIFO 從最舊的存款扣', () => {
  const ev = [
    { id: 'old', type: 'deposit', date: '2024-01-01', amount: 100 },
    { id: 'new', type: 'deposit', date: '2026-01-01', amount: 300 },
    { id: 'w', type: 'withdraw', date: '2027-06-01', amount: 150 },
  ];
  const r = simulate(ev, { asOf: '2027-06-01' });
  const old = r.deposits.find((d) => d.id === 'old');
  const nw = r.deposits.find((d) => d.id === 'new');
  assert.equal(old.balance, 0);       // old 100 存 3 次週年 → 115.76，全被扣掉
  assert.equal(nw.balance, 280.76);   // 剩下 34.24 從新的 315 扣
});
test('情境C2：FIFO 金額正確', () => {
  const ev = [
    { id: 'old', type: 'deposit', date: '2024-01-01', amount: 100 },
    { id: 'new', type: 'deposit', date: '2026-01-01', amount: 300 },
    { id: 'w', type: 'withdraw', date: '2027-06-01', amount: 150 },
  ];
  const r = simulate(ev, { asOf: '2027-06-01' });
  assert.equal(r.cash, 280.76);        // 115.76 + 315 - 150
  assert.equal(r.deposits.find((d) => d.id === 'new').balance, 280.76);
});

test('情境D：提領超過餘額 → 不負數、出警告', () => {
  const ev = [
    { id: 'd', type: 'deposit', date: '2026-01-01', amount: 100 },
    { id: 'w', type: 'withdraw', date: '2026-06-01', amount: 150 },
  ];
  const r = simulate(ev, { asOf: '2026-06-01' });
  assert.equal(r.cash, 0);
  assert.ok(r.warnings.some((w) => w.includes('超出')));
});

test('情境E：未來事件不計入（asOf 之前的才生效）', () => {
  const ev = [
    { id: 'd', type: 'deposit', date: '2026-01-01', amount: 1000 },
    { id: 'w', type: 'withdraw', date: '2027-01-01', amount: 500 },
  ];
  assert.equal(simulate(ev, { asOf: '2026-12-31' }).cash, 1000);
  assert.equal(simulate(ev, { asOf: '2027-01-01' }).cash, 550);
});

/* ===== 4. 投資 ===== */
test('買進：1000 元 @90.9 → 11.0011 股，現金扣 1000，總資產不變', () => {
  const ev = [
    { id: 'd', type: 'deposit', date: '2026-01-01', amount: 2000 },
    { id: 'b', type: 'buy', date: '2027-01-05', ticker: '0050', amount: 1000, price_used: 89.5, price_date: '2026-12-30', shares: 11.1731 },
  ];
  const r = simulate(ev, { asOf: '2027-01-05', prices: P });
  assert.equal(r.cash, 1100);          // 2000 滿一年 → 2100，買 1000 → 1100
  assert.equal(r.invest[0].shares, 11.1731);
  assert.equal(r.invest[0].cost, 1000);
  // 市值 = 11.1731 × 90.9 = 1015.63
  assert.equal(r.marketValue, 1015.63);
  assert.equal(r.totalAssets, 2115.63);
  assert.equal(r.invest[0].pnl, 15.63);
});

test('賣出：記已實現損益，持股歸零', () => {
  const ev = [
    { id: 'd', type: 'deposit', date: '2026-01-01', amount: 2000 },
    { id: 'b', type: 'buy', date: '2027-01-05', ticker: '0050', amount: 1000, price_used: 80, price_date: '2026-12-30', shares: 12.5 },
    { id: 's', type: 'sell', date: '2027-02-01', ticker: '0050', shares: 12.5, price_used: 90.9, price_date: '2027-01-30', amount: 1136 },
  ];
  const r = simulate(ev, { asOf: '2027-02-01', prices: P });
  assert.equal(r.cash, 2236);          // 2100 - 1000 + 1136
  assert.equal(r.invest.length, 0);    // 賣光後不再列出空殼持股
  assert.equal(r.realized, 136);
});

test('配息：per_unit × 除息時持股 → 現金', () => {
  const ev = [
    { id: 'd', type: 'deposit', date: '2026-01-01', amount: 1000 },
    { id: 'b', type: 'buy', date: '2026-01-05', ticker: '0056', amount: 900, price_used: 45, price_date: '2026-01-02', shares: 20 },
    { id: 'dv', type: 'dividend', date: '2026-10-22', ticker: '0056', per_unit: 1.72, shares_at_ex: 20, amount: 34 },
  ];
  const r = simulate(ev, { asOf: '2026-10-22', prices: P });
  assert.equal(r.cash, 100 + 34);
});

test('未來日期的存款不會先出現在餘額裡', () => {
  const ev = [
    { id: 'past', type: 'deposit', date: '2026-01-01', amount: 500 },
    { id: 'future', type: 'deposit', date: '2026-12-01', amount: 1200 },
  ];
  assert.equal(simulate(ev, { asOf: '2026-06-01' }).cash, 500);
  assert.equal(simulate(ev, { asOf: '2026-06-01' }).principal, 500);
  assert.equal(simulate(ev, { asOf: '2026-12-01' }).cash, 1700);
});
test('提領不能扣到「還沒存進來」的存款', () => {
  const ev = [
    { id: 'past', type: 'deposit', date: '2026-01-01', amount: 500 },
    { id: 'future', type: 'deposit', date: '2026-12-01', amount: 1200 },
    { id: 'w', type: 'withdraw', date: '2026-06-01', amount: 600 },
  ];
  const r = simulate(ev, { asOf: '2026-06-01' });
  assert.equal(r.cash, 0);                      // 只領得到 500
  assert.ok(r.warnings.some((x) => x.includes('超出')));
});

/* ===== 4b. 緣由／備註 ===== */
test('提出／買進／賣出的緣由都會出現在明細裡', () => {
  const ev = [
    { id: 'd', type: 'deposit', date: '2026-01-01', amount: 2000, note: '紅包' },
    { id: 'w', type: 'withdraw', date: '2026-02-01', amount: 300, note: '買玩具' },
    { id: 'b', type: 'buy', date: '2026-03-01', ticker: '0050', amount: 500, price_used: 90.9, price_date: '2026-02-26', shares: 5.5, note: '想存久一點' },
    { id: 's', type: 'sell', date: '2026-04-01', ticker: '0050', shares: 5.5, price_used: 91, price_date: '2026-03-31', amount: 500, note: '換現金' },
  ];
  const r = simulate(ev, { asOf: '2026-04-01', prices: P });
  const row = (id) => r.ledger.find((x) => x.id === id);
  assert.equal(row('d').detail, '紅包');
  assert.equal(row('w').detail, '買玩具');
  assert.match(row('b').detail, /5\.5 股 @ 90\.9 ・ 想存久一點/);
  assert.match(row('s').detail, /5\.5 股 @ 91 ・ 換現金/);
});
test('沒寫緣由時，買賣仍會顯示 股數 @ 價格', () => {
  const ev = [{ id: 'd', type: 'deposit', date: '2026-01-01', amount: 2000 },
              { id: 'b', type: 'buy', date: '2026-03-01', ticker: '0050', amount: 500, price_used: 90.9, price_date: '2026-02-26', shares: 5.5 }];
  const r = simulate(ev, { asOf: '2026-03-01', prices: P });
  assert.equal(r.ledger.find((x) => x.id === 'b').detail, '5.5 股 @ 90.9');
});

/* ===== 5. 下單驗算（不可透支） ===== */
test('現金 300 想買 1000 → 擋下並算出最多可買幾股', () => {
  const r = validateBuy({ amount: 1000, ticker: '0050', cash: 300, prices: P, dateStr: '2027-01-05' });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /現金不足.*3\.3003 股/);
});
test('成交價＝下單日「當天已收盤」就用當日，否則用最近一筆', () => {
  // 2026-12-31 已有收盤價（cron 13:40 已寫入）→ 用當日 90.9
  const p = priceFor('2026-12-31', P, '0050');
  assert.equal(p.date, '2026-12-31');
  assert.equal(p.close, 90.9);
  // 12-30 下單時 12-31 的價格還沒發生 → 只能用 12-30 的 89.5
  const q = priceFor('2026-12-30', P, '0050');
  assert.equal(q.date, '2026-12-30');
  assert.equal(q.close, 89.5);
  // 之後任何一天 → 取最新一筆 90.9
  assert.equal(priceFor('2027-01-05', P, '0050').close, 90.9);
});
test('0056 之外的標的 → 擋下', () => {
  const r = validateBuy({ amount: 100, ticker: '2330', cash: 5000, prices: P, dateStr: '2027-01-05', tickers: ['0050', '0056'] });
  assert.equal(r.ok, false);
});
test('賣超過持股 → 擋下', () => {
  const r = validateSell({ shares: 20, ticker: '0050', holdings: { '0050': { shares: 5 } }, prices: P, dateStr: '2027-01-05' });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /持股不足/);
});
test('買進金額換股數：300 元 @90.9 → 3.3003 股', () => {
  const r = validateBuy({ amount: 300, ticker: '0050', cash: 300, prices: P, dateStr: '2027-01-05' });
  assert.equal(r.ok, true);
  assert.equal(r.shares, 3.3003);
  assert.equal(r.priceDate, '2026-12-31');
});

/* ===== 6. 顯示 ===== */
test('ntd 千分位', () => {
  assert.equal(ntd(1234567, 0), '1,234,567');
  assert.equal(ntd(-500, 0), '-500');
  assert.equal(ntd(231.525, 2), '231.53');
});
