// engine.js — 小孩存錢帳戶「唯一計算引擎」
// 瀏覽器與 Node 共用，不含任何 DOM 依赖。
//
// 規則（依 Albert 2026-12-31 grill 定案）：
//   1. 年利率 5%（參數化，每筆存款可各自帶 rate）
//   2. 滿整年才結息、一年一次；不滿一年不給
//   3. 每年複利（利息滾入本金），每年結息 round2 到「分」
//   4. 到期（term_years 期滿）時一次性無條件進位到整數（截圖 348 證明是 ceil 不是四捨五入）
//   5. 期滿後續存（term 清空），之後每年照樣 round2 結息、不再進位
//   6. 利息只算現金；投資（0050/0056）不給利息，只算市值
//   7. 提領 FIFO 從最舊的存款扣，提領不動結息週年日，未滿一年的零碎期不給息

export const DEFAULT_RATE = 0.05;

/* ---------- 數值工具 ---------- */

// 四捨五入到小數 2 位（避開 1.005 → 1.00 的二進位誤差）
export function round2(x) {
  return Number(Math.round(Number(x + 'e2')) + 'e-2');
}

// 無條件進位到整數元（減 1e-9 避免 348.0000001 → 349）
export function ceilYuan(x) {
  return Math.ceil(round2(x) - 1e-9);
}

// 'YYYY-MM-DD' → Date(UTC)
export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function fmtDate(dt) {
  return dt.toISOString().slice(0, 10);
}

// 加 n 年（2/29 → 2/28）
export function addYears(dateStr, n) {
  const d = parseDate(dateStr);
  const y = d.getUTCFullYear() + n;
  const m = d.getUTCMonth();
  const day = Math.min(d.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate());
  return fmtDate(new Date(Date.UTC(y, m, day)));
}

export function daysBetween(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / 86400000);
}

// 純函式：principal 放 years 年、年利率 rate，到期給付多少（整數）
export function payoff(principal, years, rate = DEFAULT_RATE) {
  let bal = principal;
  for (let i = 0; i < years; i++) bal = round2(bal * (1 + rate));
  return { balance: bal, payout: ceilYuan(bal), roundup: round2(ceilYuan(bal) - bal) };
}

/* ---------- 事件 → 帳戶狀態 ---------- */

const CREDIT_TYPES = new Set(['deposit']);
const FLOW = {
  withdraw: (e) => -Math.abs(e.amount),
  buy: (e) => -Math.abs(e.amount),
  sell: (e) => Math.abs(e.amount),
  dividend: (e) => Math.abs(e.amount),
  adjust: (e) => Number(e.amount), // 可正可負
};

/**
 * 模擬到 asOf（'YYYY-MM-DD'）。
 * @param {Array} events  事件流
 * @param {Object} opt {asOf, prices}
 */
export function simulate(events, opt = {}) {
  const asOf = opt.asOf || fmtDate(new Date());
  const prices = opt.prices || {};
  const warnings = [];

  // 1. 建立存款物件
  const deposits = [];
  for (const e of events) {
    if (e.type !== 'deposit') continue;
    deposits.push({
      id: e.id,
      date: e.date,
      amount: Number(e.amount),
      rate: e.rate == null ? DEFAULT_RATE : Number(e.rate),
      term: e.term_years == null ? null : Number(e.term_years),
      note: e.note || '',
      balance: Number(e.amount),
      anniversaries: 0,
      termDone: false,
      closed: false,
    });
  }

  // 2. 時間軸：所有存款的週年日 + 所有現金流事件
  const timeline = [];
  for (const d of deposits) {
    let k = 0;
    for (;;) {
      k += 1;
      const when = addYears(d.date, k);
      if (when > asOf) break;
      timeline.push({ when, kind: 'anniversary', dep: d, k });
      if (k > 200) break; // 保險
    }
  }
  for (const e of events) {
    if (e.type === 'deposit' || e.type === 'interest' || e.type === 'roundup') continue;
    if (!FLOW[e.type]) {
      warnings.push(`未知事件類型 ${e.type} (${e.id})，已略過`);
      continue;
    }
    if (e.date > asOf) continue; // 未來的排程不計入
    timeline.push({ when: e.date, kind: 'flow', ev: e });
  }
  // 同一日的順序：先結息(anniversary)再現金流（避免同天提領吃掉剛到的利息）
  timeline.sort((a, b) => (a.when < b.when ? -1 : a.when > b.when ? 1 : (a.kind === 'anniversary' ? -1 : 1)));

  // 3. 走時間軸
  const ledger = [];
  const holdings = {}; // ticker → {shares, cost}
  let realized = 0;
  const interestLog = [];

  const cashRows = [];
  for (const d of deposits) {
    if (d.date > asOf) continue; // 未來日期的存款不要先算進來
    cashRows.push({ date: d.date, type: 'deposit', id: d.id, amount: d.amount, label: '存入', detail: d.note || '' });
  }

  for (const node of timeline) {
    if (node.kind === 'anniversary') {
      const d = node.dep;
      if (d.balance <= 0) continue;
      const interest = round2(d.balance * d.rate);
      if (interest === 0) continue;
      d.balance = round2(d.balance + interest);
      d.anniversaries += 1;
      interestLog.push({ date: node.when, dep: d.id, amount: interest, balance: d.balance });
      cashRows.push({
        date: node.when, type: 'interest', id: `i-${d.id}-${node.k}`,
        amount: interest, label: '利息', detail: `第 ${node.k} 年 ${(d.rate * 100).toFixed(1)}%`,
      });
      // 期滿 → 無條件進位
      if (d.term && !d.termDone && node.k >= d.term) {
        const up = round2(ceilYuan(d.balance) - d.balance);
        if (up > 0) {
          d.balance = ceilYuan(d.balance);
          cashRows.push({
            date: node.when, type: 'roundup', id: `r-${d.id}`,
            amount: up, label: '到期進位', detail: '到期給付無條件進位到整數',
          });
        }
        d.termDone = true;
        d.term = null; // 之後續存，不再進位
        d.rolled = true;
      }
    } else {
      const e = node.ev;
      let signed = FLOW[e.type](e);
      if (e.type === 'withdraw') {
        let need = Math.abs(Number(e.amount));
        const want = need;
        const open = deposits.filter((x) => !x.closed && x.balance > 0 && x.date <= e.date).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
        let taken = 0;
        for (const d of open) {
          if (need <= 0) break;
          const take = Math.min(d.balance, need);
          d.balance = round2(d.balance - take);
          need = round2(need - take);
          taken = round2(taken + take);
          if (d.balance === 0) d.closed = true;
        }
        signed = -taken; // 只記真的領得到的錢，避免現金變負數
        if (need > 0) warnings.push(`提領 ${e.id} 超出本金餘額 ${round2(want - taken)} 元（已擋下）`);
      }
      if (e.type === 'buy') {
        const t = e.ticker;
        holdings[t] = holdings[t] || { shares: 0, cost: 0 };
        holdings[t].shares = Number((holdings[t].shares + Number(e.shares)).toFixed(4));
        holdings[t].cost = round2(holdings[t].cost + Number(e.amount));
      }
      if (e.type === 'sell') {
        const t = e.ticker;
        holdings[t] = holdings[t] || { shares: 0, cost: 0 };
        const sold = Number(e.shares);
        const avg = holdings[t].shares > 0 ? holdings[t].cost / holdings[t].shares : 0;
        const costOut = round2(avg * sold);
        holdings[t].shares = Number((holdings[t].shares - sold).toFixed(4));
        holdings[t].cost = round2(Math.max(0, holdings[t].cost - costOut));
        const gain = round2(Number(e.amount) - costOut);
        realized = round2(realized + gain);
        e._realized = gain;
      }
      // 2027-01-01：明細要同時看得到「幾股 @ 多少」與「家長寫的緣由」
      const flowDetail = (e.type === 'buy' || e.type === 'sell') ? `${e.shares} 股 @ ${e.price_used}` : '';
      cashRows.push({
        date: e.date, type: e.type, id: e.id, amount: signed,
        label: { withdraw: '提出', buy: `買進 ${e.ticker || ''}`, sell: `賣出 ${e.ticker || ''}`, dividend: `配息 ${e.ticker || ''}`, adjust: '調整' }[e.type],
        detail: [flowDetail, e.note].filter(Boolean).join(' ・ '),
        ticker: e.ticker, shares: e.shares, price: e.price_used,
        priceDate: e.price_date, realized: e._realized,
      });
    }
  }

  // 4. 彙總
  cashRows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const cash = round2(cashRows.reduce((s, r) => s + r.amount, 0));

  // 5. 投資市值
  const invest = [];
  let marketValue = 0;
  for (const [t, h] of Object.entries(holdings)) {
    if (h.shares <= 0.00001) continue; // 賣光就不列（避免「0 股」空殼）
    const p = prices[t] || {};
    const px = Number(p.close || 0);
    const mv = round2(h.shares * px);
    marketValue = round2(marketValue + mv);
    if (p.close == null) warnings.push(`${t} 沒有股價資料，市值以 0 計`);
    invest.push({
      ticker: t,
      shares: h.shares,
      cost: h.cost,
      price: px,
      priceDate: p.date || '',
      marketValue: mv,
      pnl: round2(mv - h.cost),
      pnlPct: h.cost > 0 ? round2(((mv - h.cost) / h.cost) * 100) : 0,
      weight: 0,
    });
  }
  for (const i of invest) i.weight = marketValue > 0 ? round2((i.marketValue / marketValue) * 100) : 0;

  // 6. 下次結息（最近的一個週年日）
  let next = null;
  for (const d of deposits) {
    if (d.balance <= 0) continue;
    const k = d.anniversaries + 1;
    const when = addYears(d.date, k);
    const amt = round2(d.balance * d.rate);
    if (!next || when < next.date) next = { date: when, amount: amt, deposit: d.id, days: daysBetween(asOf, when) };
  }

  // 7. 應計（未滿一年不給，僅供顯示「錢在長」）
  const accrued = round2(
    deposits.reduce((s, d) => {
      if (d.balance <= 0) return s;
      const last = addYears(d.date, d.anniversaries);
      const frac = Math.min(1, Math.max(0, daysBetween(last, asOf) / 365));
      return s + d.balance * d.rate * frac;
    }, 0)
  );

  const principal = round2(deposits.filter((d) => d.date <= asOf).reduce((s, d) => s + Math.max(0, d.balance), 0));

  return {
    asOf,
    cash,
    principal,
    accrued,
    deposits: deposits.map((d) => ({
      id: d.id, date: d.date, original: d.amount, balance: round2(d.balance),
      rate: d.rate, term: d.term, anniversaries: d.anniversaries, rollovered: !!d.rolled,
      note: d.note,
    })),
    invest,
    marketValue,
    totalAssets: round2(cash + marketValue),
    realized,
    nextSettlement: next,
    ledger: cashRows,
    interestLog,
    warnings,
  };
}

/* ---------- 下單驗算 ---------- */

// 依「下單日之前最近一個有收盤價的交易日」取價（Day3 ② 前一日收盤價）
export function priceFor(dateStr, prices, ticker) {
  const p = prices[ticker];
  if (!p) return null;
  const cands = [];
  if (p.date) cands.push({ date: p.date, close: Number(p.close) });
  if (p.prev_date) cands.push({ date: p.prev_date, close: Number(p.prev_close) });
  // 2027-01-01 改：13:30 收盤後就用「當日」收盤價（prices.json 由 cron 13:40 更新），
  // 還沒更新時自然退回前一個交易日 → 一律取「<= 下單日」中最新的一筆
  const usable = cands.filter((c) => c.close > 0 && c.date <= dateStr).sort((a, b) => (a.date < b.date ? 1 : -1));
  return usable[0] || null;
}

export function validateBuy({ amount, ticker, cash, prices, dateStr, tickers }) {
  const errors = [];
  const amt = Number(amount);
  if (!(amt > 0)) errors.push('金額要大於 0');
  if (tickers && !tickers.includes(ticker)) errors.push(`標的只能是 ${tickers.join(' / ')}`);
  const pr = priceFor(dateStr || fmtDate(new Date()), prices || {}, ticker);
  if (!pr) errors.push(`${ticker} 查不到可用收盤價`);
  if (amt > Number(cash)) errors.push(`現金不足：現金只有 ${Number(cash).toFixed(2)}，最多可買 ${pr ? Math.floor((Number(cash) / pr.close) * 10000) / 10000 : 0} 股`);
  if (errors.length) return { ok: false, errors };
  const shares = Math.floor((amt / pr.close) * 10000) / 10000;
  return { ok: true, shares, price: pr.close, priceDate: pr.date, actualAmount: round2(shares * pr.close) };
}

export function validateSell({ shares, ticker, holdings, prices, dateStr }) {
  const errors = [];
  const sh = Number(shares);
  const held = holdings && holdings[ticker] ? Number(holdings[ticker].shares || 0) : 0;
  if (!(sh > 0)) errors.push('股數要大於 0');
  if (sh > held) errors.push(`持股不足：目前只有 ${held} 股`);
  const pr = priceFor(dateStr || fmtDate(new Date()), prices || {}, ticker);
  if (!pr) errors.push(`${ticker} 查不到可用收盤價`);
  if (errors.length) return { ok: false, errors };
  return { ok: true, price: pr.close, priceDate: pr.date, amount: Math.floor(sh * pr.close) };
}

/* ---------- 顯示 ---------- */

export function ntd(x, dp = 0) {
  const v = Number(x) || 0;
  const s = Math.abs(v).toFixed(dp).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (v < 0 ? '-' : '') + s;
}
