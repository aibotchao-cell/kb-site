// build_pages.mjs — 產生三個頁面（哈 / 吐 / 家長）
// 用法: node scripts/build_pages.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const cfg = JSON.parse(fs.readFileSync(path.join(DOCS, 'config.json'), 'utf8'));

const META = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow,noarchive">
<meta name="theme-color" content="#0e1420">`;

/* ============================ 小孩頁 ============================ */
function kidPage(kid) {
  const s = {
    kid,
    name: cfg.names[kid],
    rate: cfg.rate,
    tickers: cfg.tickers,
    dataUrl: './events.json',
    pricesUrl: '../../../prices.json',
    repo: cfg.repo,
    branch: cfg.branch,
    apiPath: `docs/data/${kid}/${cfg.links[kid]}/events.json`,
    apiBase: 'https://api.github.com',
  };
  return `<!doctype html><html lang="zh-Hant"><head>${META}
<title>${cfg.names[kid]} 的存錢簿</title>
<link rel="stylesheet" href="../../../assets/kbank.css"></head>
<body>
<div class="hero">
  <div>
    <h1 id="hname">${cfg.names[kid]} 的存錢簿</h1>
    <div class="muted" id="updated"></div>
  </div>
  <img class="avatar" src="../../../assets/${kid}.webp" alt="${cfg.names[kid]}">
</div>

<div class="card total">
  <div class="label">我的總資產</div>
  <div class="big"><small>NT$</small><span id="total">—</span></div>
  <div class="split">
    <div><div class="k">現金（年息 5%）</div><div class="v" id="cash">—</div></div>
    <div><div class="k">投資市值</div><div class="v" id="mv">—</div></div>
  </div>
</div>

<div class="card next">
  <div>
    <div class="k muted">下次結息</div>
    <div class="d" id="nextd">—</div>
  </div>
  <div style="text-align:right">
    <div class="amt" id="nexta">—</div>
    <div class="muted" id="nextn"></div>
  </div>
</div>

<h2>我的投資</h2>
<div class="card" id="invest"></div>

<h2>我要投資</h2>
<div class="card">
  <div class="tabs" id="otabs">
    <button data-t="buy" class="on">買進</button>
    <button data-t="sell">賣出</button>
  </div>
  <label>買什麼</label>
  <select id="o_ticker"></select>
  <div id="obox_buy">
    <label>投入多少錢（元）</label>
    <input id="o_amount" type="number" inputmode="decimal" step="1" placeholder="300">
    <label>為什麼想買（選填）</label>
    <input id="o_note" type="text" placeholder="想存久一點">
    <div class="muted" id="o_hint" style="margin-top:6px"></div>
  </div>
  <div id="obox_sell" class="hide">
    <label>賣幾股</label>
    <input id="o_shares" type="number" inputmode="decimal" step="0.0001" placeholder="5">
    <div class="muted" id="o_shint" style="margin-top:6px"></div>
  </div>
  <button id="osubmit">送出下單</button>
  <div id="omsg"></div>
  <details id="patbox" class="card" style="margin-top:12px;background:var(--soft)" open>
    <summary style="cursor:pointer;font-size:14.5px;font-weight:700;list-style:none">🔑 <span id="pattitle">下單前要先貼一次 token</span></summary>
    <div class="muted" style="margin-top:6px">只存在這支手機的瀏覽器，不會上傳、也不會進到網站。貼過一次就不用再貼。</div>
    <input id="opat" type="password" placeholder="github_pat_... 或 ghp_...">
    <button id="osavepat" class="ghost">儲存 token</button>
    <div class="muted" id="opatmsg" style="margin-top:8px"></div>
  </details>
</div>

<h2>每一筆錢</h2>
<div class="card">
  <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:6px">
    <div class="muted" id="ledgerinfo"></div>
    <select id="yrf" style="width:auto;margin:0;padding:8px 10px;font-size:13px"></select>
  </div>
  <div id="ledger"></div>
</div>

<div class="foot">
  錢放在爸爸這裡，每年 5% 利息，滿一年才給一次。<br>
  投資是 0050 / 0056，會賺也會賠，跟存款不一樣。<br>
  <span id="footprice"></span>
</div>

<script type="module">
import { simulate, ntd, fmtDate, validateBuy, validateSell, priceFor } from '../../../assets/engine.js';
const S = ${JSON.stringify(s)};
const $ = (id) => document.getElementById(id);
const state = { events: [], prices: {}, sim: null, otype: 'buy' };

function todayStr(){ const d=new Date(); return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10); }

async function refresh(){
  const bust = '?t=' + Date.now();
  const [ev, px] = await Promise.all([
    fetch(S.dataUrl + bust, {cache:'no-store'}).then(r=>r.json()),
    fetch(S.pricesUrl + bust, {cache:'no-store'}).then(r=>r.json()).catch(()=>({})),
  ]);
  const asOf = todayStr();
  const r = simulate(ev.events, { asOf, prices: px });
  state.events = ev.events; state.prices = px; state.sim = r;

  $('total').textContent = ntd(r.totalAssets);
  $('cash').textContent = ntd(r.cash);
  $('mv').textContent = ntd(r.marketValue);
  if (r.marketValue > 0) {
    const pnl = r.invest.reduce((s,i)=>s+i.pnl,0);
    const cost = r.invest.reduce((s,i)=>s+i.cost,0);
    const pct = cost>0 ? (pnl/cost*100) : 0;
    $('mv').innerHTML = ntd(r.marketValue) + ' <span class="'+(pnl>=0?'up':'down')+'" style="font-size:13px">'+(pnl>=0?'+':'')+ntd(pnl)+' ('+(pct>=0?'+':'')+pct.toFixed(1)+'%)</span>';
  }
  const _d = ev.updated ? new Date(ev.updated) : null;
  const _p = (n) => String(n).padStart(2, '0');
  const up = _d ? (_d.getFullYear() + '/' + _p(_d.getMonth() + 1) + '/' + _p(_d.getDate()) + ' ' +
                   _p(_d.getHours()) + ':' + _p(_d.getMinutes())) : '';
  $('updated').textContent = '資料更新 ' + (up || asOf) + '（' + ev.events.length + ' 筆紀錄）';

  if (r.nextSettlement) {
    $('nextd').textContent = r.nextSettlement.date;
    $('nexta').textContent = '+' + ntd(r.nextSettlement.amount, 2);
    $('nextn').textContent = '還有 ' + r.nextSettlement.days + ' 天';
  } else { $('nextd').textContent = '—'; }

  // 投資
  const inv = $('invest');
  if (!r.invest.length) {
    inv.innerHTML = '<div class="muted">還沒有投資。下面「我要投資」就可以自己買 0050 或 0056。</div>';
  } else {
    inv.innerHTML = r.invest.map(i=>\`
      <div class="row">
        <div class="l"><div class="t">\${i.ticker} <span class="pill">\${i.shares} 股</span></div>
          <div class="s">成本 \${ntd(i.cost)} ・ 現價 \${i.price} (\${i.priceDate})</div></div>
        <div class="a">\${ntd(i.marketValue)}
          <span class="bal \${i.pnl>=0?'up':'down'}">\${i.pnl>=0?'+':''}\${ntd(i.pnl)} (\${i.pnlPct>=0?'+':''}\${i.pnlPct}%)</span></div>
      </div>\`).join('');
  }

  // 明細（含累計餘額）— 預設只顯示最近 10 筆，可切年份/全部
  let run = 0;
  state.rows = r.ledger.map(x=>{
    run += x.amount;
    return { date: x.date, year: String(x.date).slice(0,4), amount: x.amount,
             html: '<div class="row">' +
               '<div class="l"><div class="t">' + x.label + (x.detail ? ' <span class="s">' + x.detail + '</span>' : '') + '</div>' +
                 '<div class="s">' + x.date + '</div></div>' +
               '<div class="a tag-' + x.type + '">' + (x.amount >= 0 ? '+' : '') + ntd(x.amount, 2) +
                 '<span class="bal">餘額 ' + ntd(run, 2) + '</span></div>' +
             '</div>' };
  }).reverse();
  buildYearOptions();
  renderLedger();
  $('footprice').textContent = px.updated ? ('股價資料日期 ' + px.updated) : '（尚無股價資料）';
  if (r.warnings.length) console.warn(r.warnings);
  renderOrder();
}

/* ---------- 明細篩選（最近 10 筆 / 年份 / 全部） ---------- */
function renderLedger(){
  const all = state.rows || [];
  const yr = $('yrf').value || 'recent';
  let rows = all;
  if (yr === 'recent') rows = all.slice(0, 10);
  else if (yr !== 'all') rows = all.filter(r => r.year === yr);
  $('ledger').innerHTML = rows.length ? rows.map(r => r.html).join('')
    : '<div class="muted">這個範圍沒有紀錄</div>';
  $('ledgerinfo').textContent = '顯示 ' + rows.length + ' / ' + all.length + ' 筆';
}

function buildYearOptions(){
  const years = [...new Set((state.rows || []).map(r => r.year))].sort().reverse();
  const sel = $('yrf');
  const cur = sel.value || 'recent';
  sel.innerHTML = '<option value="recent">最近 10 筆</option>' +
    years.map(y => '<option value="' + y + '">' + y + ' 年</option>').join('') +
    '<option value="all">全部</option>';
  sel.value = cur;
  if (!sel.value) sel.value = 'recent';
}

$('yrf').addEventListener('change', renderLedger);

/* ---------- 投資下單（小孩自己買賣） ---------- */
const heldOf = () => {
  const h = {};
  (state.sim?.invest || []).forEach(i => { h[i.ticker] = { shares: i.shares }; });
  return h;
};

function setOtype(t){
  state.otype = t;
  [...$('otabs').children].forEach(b => b.classList.toggle('on', b.dataset.t === t));
  $('obox_buy').classList.toggle('hide', t !== 'buy');
  $('obox_sell').classList.toggle('hide', t !== 'sell');
  $('omsg').innerHTML = '';
  renderOrder();
}

function renderOrder(){
  if (!state.sim) return;
  const use = priceFor(todayStr(), state.prices, $('o_ticker').value);
  if (use) {
    const tag = (use.date === todayStr()) ? '今日收盤' : '前一交易日收盤';
    $('o_hint').textContent = '現金 ' + ntd(state.sim.cash, 2) + ' ・ 成交價用 ' +
      use.date + ' ' + tag + ' ' + use.close;
  }
  const h = heldOf();
  $('o_shint').textContent = S.tickers.map(t => t + '：' + (h[t] ? h[t].shares : 0) + ' 股').join('　');
  [...$('o_ticker').options].forEach(o => {
    o.disabled = state.otype === 'sell' && !(h[o.value] && h[o.value].shares > 0);
  });
}

const b64u = (str) => {
  const b = new TextEncoder().encode(str); let s = '';
  b.forEach(x => { s += String.fromCharCode(x); }); return btoa(s);
};

async function commitOrder(payload, msg){
  const pat = localStorage.getItem('kb_pat');
  if (!pat) throw new Error('第一次下單要先在下面「🔑 下單前要先貼一次 token」貼上 GitHub token');
  const api = S.apiBase + '/repos/' + S.repo + '/contents/' + S.apiPath;
  let last = '';
  // 最多試 3 次：若別人同時寫入（409 = sha 對不上）就重新抓最新版本再送
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await fetch(api + '?ref=' + S.branch + '&t=' + Date.now(),
      { headers: { Authorization: 'token ' + pat }, cache: 'no-store' });
    if (!cur.ok) throw new Error('讀取失敗 ' + cur.status);
    const j = await cur.json();
    const put = await fetch(api, {
      method: 'PUT',
      headers: { Authorization: 'token ' + pat, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: msg, content: b64u(JSON.stringify(payload, null, 2)), sha: j.sha, branch: S.branch })
    });
    if (put.ok) return;
    last = put.status + ' ' + (await put.text()).slice(0, 120);
    if (put.status !== 409 && put.status !== 422) break;
    await new Promise(r => setTimeout(r, 700));
  }
  throw new Error('下單失敗（' + last + '）');
}

$('otabs').addEventListener('click', e => { if (e.target.dataset.t) setOtype(e.target.dataset.t); });
$('o_ticker').addEventListener('change', renderOrder);
$('o_amount').addEventListener('input', renderOrder);

$('osubmit').onclick = async () => {
  const box = $('omsg'); box.innerHTML = '';
  const date = todayStr();
  const r = state.sim;
  let ev = null;
  try {
    if (state.otype === 'buy') {
      const amount = Number($('o_amount').value);
      const v = validateBuy({ amount, ticker: $('o_ticker').value, cash: r.cash, prices: state.prices, dateStr: date, tickers: S.tickers });
      if (!v.ok) throw new Error(v.errors.join('\\n'));
      ev = { id: 'k-' + Date.now(), type: 'buy', date, ticker: $('o_ticker').value, amount: v.actualAmount,
             price_used: v.price, price_date: v.priceDate, shares: v.shares,
             note: ($('o_note') ? $('o_note').value : '') || '' };
    } else {
      const shares = Number($('o_shares').value);
      const v = validateSell({ shares, ticker: $('o_ticker').value, holdings: heldOf(), prices: state.prices, dateStr: date });
      if (!v.ok) throw new Error(v.errors.join('\\n'));
      ev = { id: 'k-' + Date.now(), type: 'sell', date, ticker: $('o_ticker').value, shares,
             price_used: v.price, price_date: v.priceDate, amount: v.amount };
    }
    const payload = { kid: S.kid, version: 1, updated: new Date().toISOString(),
                      events: state.events.concat([ev]) };
    $('osubmit').disabled = true; $('osubmit').textContent = '送出中…';
    await commitOrder(payload, 'kbank: kid ' + ev.type + ' ' + (ev.amount != null ? ev.amount : ev.shares + '股') + ' (' + S.kid + ')');
    await refresh();
    box.innerHTML = '<div class="ok">下單完成：' + (ev.type === 'buy'
      ? '買進 ' + ev.shares + ' 股（' + ntd(ev.amount) + ' 元）'
      : '賣出 ' + ev.shares + ' 股（' + ntd(ev.amount) + ' 元）') + '</div>';
    $('o_amount').value = ''; $('o_shares').value = '';
  } catch (e) {
    box.innerHTML = '<div class="err">' + e.message + '</div>';
  } finally {
    $('osubmit').disabled = false; $('osubmit').textContent = '送出下單';
    renderOrder();
  }
};

function updatePat(){
  const has = !!(localStorage.getItem('kb_pat') || '').trim();
  $('pattitle').textContent = has ? '寫入權杖已設定 ✓（點這裡可收起）' : '下單前要先貼一次 token（點這裡展開）';
  $('opatmsg').textContent = has
    ? '這支手機已經可以下單。要換 token 就貼新的再按「儲存 token」。'
    : '還沒有 token，貼上後按「儲存 token」才可以下單。';
  $('patbox').open = !has;   // 沒設定就自動展開（找得到），設定好就自動收起來
}
$('opat').value = localStorage.getItem('kb_pat') || '';
updatePat();
$('osavepat').onclick = () => {
  localStorage.setItem('kb_pat', $('opat').value.trim());
  updatePat();
  $('omsg').innerHTML = $('opat').value.trim() ? '<div class="ok">token 已儲存</div>' : '<div class="err">token 已清除</div>';
};

$('o_ticker').innerHTML = S.tickers.map(t => '<option value="' + t + '">' + t + '</option>').join('');
refresh();
</script></body></html>`;
}

/* ============================ 家長頁 ============================ */
function parentPage() {
  const s = {
    kids: Object.keys(cfg.names).map((k) => ({ kid: k, name: cfg.names[k], slug: cfg.links[k], avatar: '../../../assets/' + k + '.webp' })),
    rate: cfg.rate,
    tickers: cfg.tickers,
    pinSha: cfg.parent_pin_sha256,
    repo: cfg.repo,
    branch: cfg.branch,
    dataBase: '../../',          // 相對 docs/data/parent/<seg>/
    pricesUrl: '../../../prices.json',
    apiBase: 'https://api.github.com',
    cfgUrl: '../../../config.json',
    cfgPath: 'docs/config.json',
    allowUrl: '../../../allowance.json',
    allowPath: 'docs/allowance.json',
    sheetUrl: cfg.sheet_id ? ('https://docs.google.com/spreadsheets/d/' + cfg.sheet_id + '/edit') : '',
    commitsUrl: 'https://github.com/' + cfg.repo + '/commits/main',
  };
  return `<!doctype html><html lang="zh-Hant"><head>${META}
<title>家長區</title>
<link rel="stylesheet" href="../../../assets/kbank.css"></head>
<body>
<div id="gate" class="gate">
  <h1>家長區</h1>
  <div class="muted" style="margin:8px 0 16px">請輸入密碼</div>
  <input id="pin" class="pin" type="password" inputmode="numeric" maxlength="8" placeholder="••••">
  <button id="pinbtn">進入</button>
  <div id="pinerr" class="err hide"></div>
</div>

<div id="app" class="hide">
  <h1>家長區</h1>
  <div class="muted" id="pupdated"></div>

  <h2>兩個小孩</h2>
  <div class="card" id="summary"></div>

  <h2>專屬連結（只在這頁顯示，別外流）</h2>
  <div class="card" id="links"></div>

  <h2>記一筆</h2>
  <div class="card">
    <label>給誰</label>
    <select id="kid"></select>
    <div class="tabs" id="tabs">
      <button data-t="deposit" class="on">存入</button>
      <button data-t="withdraw">取出</button>
      <button data-t="buy">買進</button>
      <button data-t="sell">賣出</button>
    </div>

    <label>日期</label>
    <input id="f_date" type="date">

    <div id="box_deposit">
      <label>存入金額（元）</label><input id="f_amount" type="number" inputmode="decimal" step="1" placeholder="1000">
      <label>年利率（%）</label><input id="f_rate" type="number" step="0.1" value="5">
      <label>緣由／備註</label><input id="f_note" type="text" placeholder="紅包 / 零用錢 / 考試獎金">
    </div>

    <div id="box_withdraw" class="hide">
      <label>取出金額（元）</label><input id="w_amount" type="number" inputmode="decimal" step="1" placeholder="500">
      <label>緣由／備註</label><input id="w_note" type="text" placeholder="買玩具 / 學校費用 / 提領結清">
      <div class="muted" id="w_hint" style="margin-top:6px"></div>
    </div>

    <div id="box_buy" class="hide">
      <label>標的</label><select id="b_ticker"></select>
      <label>投入金額（元）</label><input id="b_amount" type="number" inputmode="decimal" step="1" placeholder="1000">
      <label>緣由／備註</label><input id="b_note" type="text" placeholder="用零用錢買 0050">
      <div class="muted" id="b_hint" style="margin-top:6px"></div>
    </div>

    <div id="box_sell" class="hide">
      <label>標的</label><select id="s_ticker"></select>
      <label>股數</label><input id="s_shares" type="number" inputmode="decimal" step="0.0001" placeholder="5">
      <label>緣由／備註</label><input id="s_note" type="text" placeholder="賣掉換現金">
      <div class="muted" id="s_hint" style="margin-top:6px"></div>
    </div>

    <button id="submit">送出</button>
    <div id="msg"></div>
  </div>

  <h2>零用金（自動發放）</h2>
  <div class="card">
    <div class="muted">設定後每天 07:10 自動檢查，到期就存進去（漏跑會補發）。以發放日入帳。</div>
    <div id="allowlist" style="margin-top:10px"></div>
    <label>給誰</label>
    <select id="a_kid"></select>
    <label>金額（元）</label>
    <input id="a_amount" type="number" inputmode="decimal" step="1" placeholder="100">
    <label>週期</label>
    <select id="a_cycle">
      <option value="monthly">每月</option>
      <option value="yearly">每年</option>
    </select>
    <div id="a_monthbox" class="hide">
      <label>幾月</label>
      <input id="a_month" type="number" min="1" max="12" value="1">
    </div>
    <label id="a_daylabel">每月幾號</label>
    <input id="a_day" type="number" min="1" max="31" value="5">
    <label>開始日</label>
    <input id="a_start" type="date">
    <label>備註</label>
    <input id="a_note" type="text" placeholder="零用金">
    <button id="a_add">新增規則</button>
    <div id="amsg"></div>
  </div>

  <h2>備份與修改紀錄</h2>
  <div class="card">
    <div class="linkbox"><code>Google Sheet（帳本＋每日快照）</code><button id="open_sheet">開啟</button></div>
    <div class="linkbox"><code>GitHub 修改紀錄（每一次異動）</code><button id="open_git">開啟</button></div>
    <div class="muted">「異動紀錄」分頁只增不減：網站上的資料就算被刪掉，Sheet 裡仍留著；git 也保留每一次 commit。</div>
  </div>

  <h2>更改密碼</h2>
  <div class="card">
    <div class="muted">4~8 位數字。改完立刻生效，三條連結都不受影響。</div>
    <label>新密碼（4~8 位數字）</label>
    <input id="np1" type="password" inputmode="numeric" maxlength="8" placeholder="••••">
    <label>再輸入一次</label>
    <input id="np2" type="password" inputmode="numeric" maxlength="8" placeholder="••••">
    <button id="pinchange">更改密碼</button>
    <div id="pinmsg"></div>
    <div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)">
      <div class="muted" id="pinstatus"></div>
      <button id="pintoggle" class="ghost" style="margin-top:8px">切換密碼保護</button>
    </div>
  </div>

  <h2>寫入憑證</h2>
  <div class="card">
    <div class="muted">你的 GitHub token 只存在這支手機的瀏覽器，不會上傳。</div>
    <label>GitHub token（只有一次要填）</label>
    <input id="pat" type="password" placeholder="github_pat_... 或 ghp_...">
    <button id="savepat" class="ghost">儲存 token</button>
    <div id="patmsg" class="muted" style="margin-top:8px"></div>
  </div>

  <div class="foot">利率 ${(cfg.rate * 100).toFixed(0)}% ・ 標的 ${cfg.tickers.join(' / ')}<br>
  金額以網站為準；Google Sheet 是每天 23:00 的鏡子。</div>
</div>

<script type="module">
import { simulate, ntd, fmtDate, validateBuy, validateSell, priceFor } from '../../../assets/engine.js';
const S = ${JSON.stringify(s)};
const $ = (id)=>document.getElementById(id);
const state = { prices:{}, data:{}, type:'deposit', cfg:null, allow:{rules:[]} };

function todayStr(){ const d=new Date(); const t=new Date(d.getTime()-d.getTimezoneOffset()*60000); return t.toISOString().slice(0,10); }
const b64 = (str)=>{ const b=new TextEncoder().encode(str); let s=''; b.forEach(x=>s+=String.fromCharCode(x)); return btoa(s); };

/* ---- PIN 閘門 ---- */
async function sha256hex(s){
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
$('pinbtn').onclick = async ()=>{
  const v = $('pin').value.trim();
  if (!/^[0-9]{4,8}$/.test(v)) { showPinErr('密碼是 4~8 位數字'); return; }
  // 每次開門都先抓一次遠端 config，家長改過密碼立刻生效（不會被寫死在頁面裡的舊 hash 卡住）
  if (!state.cfg) {
    try { state.cfg = await fetch(S.cfgUrl + '?t=' + Date.now()).then(r => r.json()); } catch (e) { /* 離線就用頁面內建的 */ }
  }
  const sha = (state.cfg && state.cfg.parent_pin_sha256) || S.pinSha;
  if (await sha256hex(v) === sha) {
    sessionStorage.setItem('kb_unlocked','1'); unlock();
  } else showPinErr('密碼不對');
};
function showPinErr(m){ const e=$('pinerr'); e.textContent=m; e.classList.remove('hide'); }
function unlock(){ $('gate').classList.add('hide'); $('app').classList.remove('hide'); boot(); }
async function bootGate(){
  try { state.cfg = await fetch(S.cfgUrl + '?t=' + Date.now()).then(r => r.json()); } catch (e) { /* 離線 */ }
  const needPin = !(state.cfg && state.cfg.parent_pin_required === false);
  if (!needPin) { unlock(); return; }
  if (sessionStorage.getItem('kb_unlocked') === '1') unlock();
}
bootGate();

/* ---- 資料 ---- */
function kidPath(k){ const s = S.kids.find(x=>x.kid===k); return \`\${S.dataBase}\${k}/\${s.slug}/events.json\`; }

async function load(){
  state.prices = await fetch(S.pricesUrl + '?t=' + Date.now(),{cache:'no-store'}).then(r=>r.json()).catch(()=>({}));
  for (const k of S.kids){
    const p = kidPath(k.kid);
    const j = await fetch(p + '?t=' + Date.now(), {cache:'no-store'}).then(r=>r.json());
    state.data[k.kid] = j;
  }
}

function sim(k){
  return simulate(state.data[k].events, { asOf: todayStr(), prices: state.prices });
}

function render(){
  const asOf = todayStr();
  let tot = 0, cash = 0, mv = 0;
  const rows = S.kids.map(k=>{
    const r = sim(k.kid);
    tot += r.totalAssets; cash += r.cash; mv += r.marketValue;
    return \`<div class="row">
      <div class="l" style="display:flex;gap:10px;align-items:center">
        <img class="avatar sm" src="\${k.avatar}" alt="\${k.name}">
        <div><div class="t">\${k.name}</div>
        <div class="s">現金 \${ntd(r.cash)} ・ 投資 \${ntd(r.marketValue)}</div></div></div>
      <div class="a">\${ntd(r.totalAssets)}
        <span class="bal">下次結息 \${r.nextSettlement? r.nextSettlement.date : '—'}</span></div>
    </div>\`;
  }).join('');
  $('summary').innerHTML = rows + \`<div class="row">
      <div class="l"><div class="t">合計</div><div class="s">現金 \${ntd(cash)} ・ 投資市值 \${ntd(mv)}</div></div>
      <div class="a">\${ntd(tot)}</div></div>\`;
  $('pupdated').textContent = '資料日期 ' + asOf;

  const host = location.href.split('/data/parent/')[0] + '/';
  const selfUrl = location.href.split('?')[0];
  const kidRows = S.kids.map(function(k){
    const url = host + 'data/' + k.kid + '/' + k.slug + '/index.html';
    return '<a class="linkrow" href="' + url + '">' +
             '<img class="avatar sm" src="' + k.avatar + '" alt="">' +
             '<span class="lname">' + k.name + '</span>' +
             '<span class="go">開啟 ›</span></a>';
  }).join('');
  const urls = S.kids.map(function(k){ return host + 'data/' + k.kid + '/' + k.slug + '/index.html'; });
  $('links').innerHTML = kidRows +
    '<a class="linkrow" href="' + selfUrl + '"><span class="lname">家長（本頁）</span><span class="go">開啟 ›</span></a>' +
    '<div class="muted" style="margin-top:8px;font-size:10.5px;line-height:1.7;word-break:break-all">' +
    urls.join('<br>') + '</div>';

  updateHints();
}

function updateHints(){
  const k = $('kid').value;
  const r = sim(k);
  $('w_hint').textContent = '目前現金 ' + ntd(r.cash) + '（最多可領 ' + ntd(r.cash) + '）';
  const held = {};
  r.invest.forEach(i=>held[i.ticker]={shares:i.shares});
  $('s_hint').textContent = S.tickers.map(t=>t+'：'+(held[t]?held[t].shares:0)+' 股').join('　');
  const pr = state.prices[$('b_ticker').value];
  const use = priceFor(todayStr(), state.prices, $('b_ticker').value);
  if (use) $('b_hint').textContent = '成交價：' + use.date + ' ' +
    (use.date === todayStr() ? '今日收盤' : '前一交易日收盤') + ' ' + use.close;
  // 賣出標的下拉只顯示有持股的
  [...$('s_ticker').options].forEach(o=>{ o.disabled = !(held[o.value] && held[o.value].shares>0); });
}

/* ---- 表單 ---- */
function setType(t){
  state.type = t;
  [...$('tabs').children].forEach(b=>b.classList.toggle('on', b.dataset.t===t));
  ['deposit','withdraw','buy','sell'].forEach(x=>$('box_'+x).classList.toggle('hide', x!==t));
  $('msg').innerHTML='';
}
[...$('tabs').children].forEach(b=>b.onclick=()=>setType(b.dataset.t));

function boot(){
  fetch(S.cfgUrl + '?t=' + Date.now()).then(r => r.json()).then(c => { state.cfg = c; }).catch(() => {});
  $('kid').innerHTML = S.kids.map(k=>\`<option value="\${k.kid}">\${k.name}</option>\`).join('');
  $('b_ticker').innerHTML = S.tickers.map(t=>\`<option value="\${t}">\${t}</option>\`).join('');
  $('s_ticker').innerHTML = S.tickers.map(t=>\`<option value="\${t}">\${t}</option>\`).join('');
  $('f_date').value = todayStr();
  $('a_kid').innerHTML = S.kids.map(k => '<option value="' + k.kid + '">' + k.name + '</option>').join('');
  $('a_start').value = todayStr();
  fetch(S.allowUrl + '?t=' + Date.now()).then(r => r.json()).then(function(a){ state.allow = a; renderAllow(); }).catch(function(){});
  $('kid').onchange = updateHints;
  $('b_ticker').onchange = updateHints;
  $('b_amount').oninput = updateHints;
  renderPinStatus();
  $('pat').value = localStorage.getItem('kb_pat') || '';
  $('patmsg').textContent = localStorage.getItem('kb_pat') ? '已存 token（' + (localStorage.getItem('kb_pat')||'').slice(0,10) + '…）' : '還沒存 token，送出前要填。';
  $('savepat').onclick = ()=>{ localStorage.setItem('kb_pat', $('pat').value.trim()); $('patmsg').textContent='已儲存'; };
  load().then(render).catch(e=>{ $('summary').innerHTML='<div class="err">載入失敗：'+e.message+'</div>'; });
}

/* ---- 寫入 GitHub ---- */
async function ghPut(relPath, obj, msg){
  const pat = localStorage.getItem('kb_pat');
  if (!pat) throw new Error('還沒設定 GitHub token（往下拉到「寫入憑證」）');
  const api = S.apiBase + '/repos/' + S.repo + '/contents/' + relPath;
  let last = '';
  // 最多試 3 次：409 = 有人同時寫入（sha 過期）→ 重新抓最新 sha 再送
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await fetch(api + '?ref=' + S.branch + '&t=' + Date.now(),
      { headers: { Authorization: 'token ' + pat }, cache: 'no-store' });
    if (!cur.ok) throw new Error('讀取遠端失敗 ' + cur.status);
    const j = await cur.json();
    const put = await fetch(api, {
      method: 'PUT',
      headers: { Authorization: 'token ' + pat, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: msg, content: b64(JSON.stringify(obj, null, 2)), sha: j.sha, branch: S.branch })
    });
    if (put.ok) return true;
    last = put.status + ' ' + (await put.text()).slice(0, 120);
    if (put.status !== 409 && put.status !== 422) break;
    await new Promise(r => setTimeout(r, 700));
  }
  throw new Error('寫入失敗（' + last + '）');
}

async function commitEvents(kid, payload, msg){
  const slug = S.kids.find(x => x.kid === kid).slug;
  return ghPut('docs/data/' + kid + '/' + slug + '/events.json', payload, msg);
}

function commitFile(relPath, obj, msg){ return ghPut(relPath, obj, msg); }

/* ---- 零用金規則 ---- */
function renderAllow(){
  const box = $('allowlist');
  const rs = state.allow.rules || [];
  if (!rs.length) { box.innerHTML = '<div class="muted">還沒有設定。</div>'; return; }
  box.innerHTML = rs.map(function(x, i){
    const who = (S.kids.find(function(k){ return k.kid === x.kid; }) || {}).name || x.kid;
    const cyc = x.cycle === 'yearly' ? ('每年 ' + (x.month||1) + '/' + x.day + ' 日') : ('每月 ' + x.day + ' 號');
    const off = x.active === false ? '（已停用）' : '';
    return '<div class="arow"><div class="al"><div class="t">' + who + ' ' + ntd(x.amount) + ' 元 ' + off + '</div>' +
      '<div class="s">' + cyc + ' ・ 從 ' + x.start + ' 起' + (x.end ? (' 到 ' + x.end) : '') + (x.note ? (' ・ ' + x.note) : '') + '</div></div>' +
      '<div class="acts"><button class="ghost" data-i="' + i + '" data-act="toggle">' +
      (x.active === false ? '啟用' : '停用') + '</button>' +
      '<button class="ghost" data-i="' + i + '" data-act="del">刪除</button></div></div>';
  }).join('');
  box.querySelectorAll('button').forEach(function(b){
    b.onclick = async function(){
      const i = Number(b.dataset.i);
      const rules = state.allow.rules.slice();
      if (b.dataset.act === 'del') {
        if (!confirm('確定刪除這條零用金規則？（已發出去的錢不會被收回）')) return;
        rules.splice(i, 1);
      } else {
        rules[i] = Object.assign({}, rules[i], { active: rules[i].active === false });
      }
      try {
        b.disabled = true;
        await saveAllow(rules, b.dataset.act === 'del' ? 'kbank: 刪除零用金規則' : 'kbank: 切換零用金規則');
        $('amsg').innerHTML = '<div class="ok">已更新零用金設定。</div>';
      } catch (e) {
        $('amsg').innerHTML = '<div class="err">' + e.message + '</div>';
      } finally { b.disabled = false; renderAllow(); }
    };
  });
}

async function saveAllow(rules, msg){
  const obj = Object.assign({}, state.allow, { rules: rules, updated: new Date().toISOString() });
  await commitFile(S.allowPath, obj, msg);
  state.allow = obj;
}

$('a_cycle').onchange = function(){
  const yearly = $('a_cycle').value === 'yearly';
  $('a_monthbox').classList.toggle('hide', !yearly);
  $('a_daylabel').textContent = yearly ? '幾號' : '每月幾號';
};

$('a_add').onclick = async function(){
  const box = $('amsg'); box.innerHTML = '';
  try {
    const kid = $('a_kid').value;
    const amount = Number($('a_amount').value);
    const cycle = $('a_cycle').value;
    const day = Number($('a_day').value);
    const month = Number($('a_month').value);
    const start = $('a_start').value || todayStr();
    if (!(amount > 0)) throw new Error('金額要大於 0');
    if (!(day >= 1 && day <= 31)) throw new Error('日期請填 1~31');
    if (cycle === 'yearly' && !(month >= 1 && month <= 12)) throw new Error('月份請填 1~12');
    const rule = {
      id: 'r' + Date.now().toString(36), kid: kid, amount: amount, rate: S.rate, cycle: cycle,
      day: day, month: cycle === 'yearly' ? month : null, start: start, end: null,
      note: $('a_note').value || '零用金', active: true
    };
    $('a_add').disabled = true; $('a_add').textContent = '寫入中…';
    await saveAllow((state.allow.rules || []).concat([rule]), 'kbank: 新增零用金規則');
    renderAllow();
    $('a_amount').value = ''; $('a_note').value = '';
    box.innerHTML = '<div class="ok">已新增，明天早上 07:10 起會自動發放。</div>';
  } catch (e) {
    box.innerHTML = '<div class="err">' + e.message + '</div>';
  } finally {
    $('a_add').disabled = false; $('a_add').textContent = '新增規則';
  }
};

$('open_sheet').onclick = function(){ if (S.sheetUrl) window.open(S.sheetUrl, '_blank'); else alert('還沒建立 Sheet'); };
$('open_git').onclick = function(){ window.open(S.commitsUrl, '_blank'); };

/* ---- 更改密碼 ---- */
$('pinchange').onclick = async () => {
  const box = $('pinmsg'); box.innerHTML = '';
  const a = $('np1').value.trim(), b = $('np2').value.trim();
  try {
    if (!/^[0-9]{4,8}$/.test(a)) throw new Error('新密碼要 4~8 位數字');
    if (a !== b) throw new Error('兩次輸入不一樣');
    const h = await sha256hex(a);
    const cfg = state.cfg || (await fetch(S.cfgUrl + '?t=' + Date.now()).then(r => r.json()));
    cfg.parent_pin_sha256 = h;
    $('pinchange').disabled = true; $('pinchange').textContent = '寫入中…';
    await commitFile(S.cfgPath, cfg, 'kbank: 更改家長密碼');
    state.cfg = cfg;
    $('np1').value = ''; $('np2').value = '';
    box.innerHTML = '<div class="ok">密碼已更改，下次開這個頁面就用新密碼。</div>';
  } catch (e) {
    box.innerHTML = '<div class="err">' + e.message + '</div>';
  } finally {
    $('pinchange').disabled = false; $('pinchange').textContent = '更改密碼';
  }
};

function renderPinStatus(){
  const on = !(state.cfg && state.cfg.parent_pin_required === false);
  $('pinstatus').textContent = on
    ? '目前：有密碼保護（要輸入密碼才能進來）'
    : '目前：沒有密碼保護（任何人拿到這條連結都能進來）';
  $('pintoggle').textContent = on ? '關閉密碼保護' : '開啟密碼保護';
}

$('pintoggle').onclick = async () => {
  const box = $('pinmsg'); box.innerHTML = '';
  try {
    const cfg = state.cfg || (await fetch(S.cfgUrl + '?t=' + Date.now()).then(r => r.json()));
    const on = !(cfg.parent_pin_required === false);
    cfg.parent_pin_required = !on;          // 切換
    $('pintoggle').disabled = true; $('pintoggle').textContent = '寫入中…';
    await commitFile(S.cfgPath, cfg, 'kbank: ' + (cfg.parent_pin_required ? '開啟' : '關閉') + '家長頁密碼');
    state.cfg = cfg;
    renderPinStatus();
    box.innerHTML = '<div class="ok">已' + (cfg.parent_pin_required ? '開啟' : '關閉') + '密碼保護（重新整理後生效）</div>';
  } catch (e) {
    box.innerHTML = '<div class="err">' + e.message + '</div>';
  } finally {
    $('pintoggle').disabled = false;
    renderPinStatus();
  }
};

$('submit').onclick = async ()=>{
  const msg = $('msg');
  msg.innerHTML = '';
  const kid = $('kid').value;
  const date = $('f_date').value || todayStr();
  const r = sim(kid);
  const events = state.data[kid].events;
  let ev = null;

  try{
    if (state.type === 'deposit'){
      const amount = Number($('f_amount').value);
      const rate = Number($('f_rate').value)/100;
      if (!(amount>0)) throw new Error('金額要大於 0');
      ev = { id:'p-'+Date.now(), type:'deposit', date, amount,
             rate: rate||S.rate, term_years:null, note: $('f_note').value || '家長存入' };
    } else if (state.type === 'withdraw'){
      const amount = Number($('w_amount').value);
      if (!(amount>0)) throw new Error('金額要大於 0');
      if (amount > r.cash) throw new Error('現金只有 ' + ntd(r.cash) + '，不能領 ' + ntd(amount));
      ev = { id:'p-'+Date.now(), type:'withdraw', date, amount,
             note: $('w_note').value || '家長提出' };
    } else if (state.type === 'buy'){
      const amount = Number($('b_amount').value);
      const v = validateBuy({ amount, ticker:$('b_ticker').value, cash:r.cash, prices:state.prices, dateStr:date, tickers:S.tickers });
      if (!v.ok) throw new Error(v.errors.join('\\n'));
      ev = { id:'p-'+Date.now(), type:'buy', date, ticker:$('b_ticker').value, amount:v.actualAmount,
             price_used:v.price, price_date:v.priceDate, shares:v.shares,
             note: $('b_note').value || '' };
    } else {
      const shares = Number($('s_shares').value);
      const held = {}; r.invest.forEach(i=>held[i.ticker]={shares:i.shares});
      const v = validateSell({ shares, ticker:$('s_ticker').value, holdings:held, prices:state.prices, dateStr:date });
      if (!v.ok) throw new Error(v.errors.join('\\n'));
      ev = { id:'p-'+Date.now(), type:'sell', date, ticker:$('s_ticker').value, shares,
             price_used:v.price, price_date:v.priceDate, amount:v.amount,
             note: $('s_note').value || '' };
    }

    const payload = { ...state.data[kid], updated: new Date().toISOString(), events: events.concat([ev]) };
    $('submit').disabled = true;
    $('submit').textContent = '寫入中…';
    await commitEvents(kid, payload, \`kbank: \${state.type} \${ev.amount ?? ev.shares} (\${kid}) by parent\`);
    await load();
    render();
    msg.innerHTML = '<div class="ok">已寫入：' + (ev.type) + ' ' + (ev.amount!=null? ntd(ev.amount): ev.shares+' 股') + '（' + (S.kids.find(k=>k.kid===kid)||{}).name + '）<br>小孩頁重新整理就看得到。</div>';
  } catch(e){
    msg.innerHTML = '<div class="err">' + e.message + '</div>';
  } finally {
    $('submit').disabled = false;
    $('submit').textContent = '送出';
    updateHints();
  }
};
</script></body></html>`;
}

/* ============================ 產生 ============================ */
function writeKid(kid) {
  const dir = path.join(DOCS, 'data', kid, cfg.links[kid]);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), kidPage(kid), 'utf8');
  console.log('kid page →', path.relative(ROOT, path.join(dir, 'index.html')));
}
function writeParent() {
  const dir = path.join(DOCS, 'data', 'parent', cfg.links.parent);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), parentPage(), 'utf8');
  console.log('parent page →', path.relative(ROOT, path.join(dir, 'index.html')));
}
function writeRoot() {
  fs.writeFileSync(path.join(DOCS, 'index.html'),
    `<!doctype html><html><head>${META}<title>404</title></head><body style="background:#0e1420;color:#8fa0bd;font-family:sans-serif;padding:40px"><h1>404</h1><p>這裡沒有東西。</p></body></html>`, 'utf8');
  fs.writeFileSync(path.join(DOCS, 'robots.txt'), 'User-agent: *\nDisallow: /\n', 'utf8');
  console.log('root index + robots →', 'docs/');
}
for (const k of Object.keys(cfg.names)) writeKid(k);
writeParent();
writeRoot();
