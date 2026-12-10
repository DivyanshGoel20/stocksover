import './style.css';
import { parseUnits, type Address } from 'viem';
import {
  account, connect, disconnect, DEP, CHAIN, EXPLORER, PENDING, ZERO, errText, readBoard, readGlobals, readPlayers,
  readWallet, recentEvents, pub, tx, wallets, type Player, type Tile,
} from './chain';
import {
  BOARD_BG, CARDS, CH, COLS, COMPANIES, GROUPS, GROUP_ICON, SPECIAL, WHEEL, companyIndex, icon, isCompany, rc,
} from './data';

// ------------------------------------------------------------------ helpers
const $ = (id: string) => document.getElementById(id)!;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const usd = (v: bigint | number) => {
  const n = typeof v === 'bigint' ? Number(v) / 1e6 : v;
  return (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const short = (a: string) => a.slice(0, 6) + '…' + a.slice(-4);
const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const nameOf = (a: string) => (same(a, account) ? 'You' : short(a));
const hash = (a: string) => parseInt(a.slice(2, 10), 16);
const pawnColor = (a: string) => (same(a, account) ? '#FFF07A' : COLS[(hash(a) % 7) + 1]);
const pawnLabel = (a: string) => (same(a, account) ? 'Y' : a.slice(2, 4).toUpperCase());
const tileName = (i: number) => (isCompany(i) ? COMPANIES[companyIndex(i)][0] : SPECIAL[i].t);
const fmtLeft = (s: number) => {
  if (s <= 0) return 'now';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
};

// ------------------------------------------------------------------ state
type Ev = { eventName: string; args: any; blockNumber: bigint; logIndex: number; transactionHash: string };
const st = {
  sel: 0,
  board: [] as Tile[],
  players: [] as { addr: Address; p: Player }[],
  me: null as Player | null,
  g: { bank: 0n, cooldown: 0, seasonEnd: 0, season: 1 },
  w: null as null | { usdc: bigint; allowance: bigint; eth: bigint; lastClaim: number },
  events: [] as Ev[],
  lastBlock: 0n,
  dice: [3, 4] as [number, number],
  anim: new Map<string, number>(),
  busy: false,
  status: '',
  loaded: false,
  sig: '',
};

// ------------------------------------------------------------------ rendering
function tileHtml(i: number) {
  const sel = st.sel === i;
  const comp = isCompany(i);
  if (comp) {
    const k = companyIndex(i), g = Math.floor(k / 3), c = COLS[g], t = st.board[i];
    const owner = t && t.owner !== ZERO ? t.owner : null;
    return `<div class="tb" style="border-color:${c}"></div>${sel ? '<div class="tsel"></div>' : ''}
      <div class="tband" style="background:${c}"></div>
      <div class="tin" style="padding-top:10px">${icon(GROUP_ICON[g], c, 27, 2.4)}
        <div class="tick">${COMPANIES[k][0]}</div>
        <div class="tprice">${t ? usd(t.price) : '…'}</div></div>
      ${owner ? `<div class="stamp">${same(owner, account) ? 'YOU' : owner.slice(2, 6)} ✓</div>` : ''}`;
  }
  const s = SPECIAL[i];
  return `<div class="tb" style="border-color:${CH}"></div>${sel ? '<div class="tsel"></div>' : ''}
    <div class="tin">${icon(s.ic, CH, 33, 2.4)}
      <div class="tick" style="font-size:${s.t.length > 6 ? 12 : 15}px">${s.t}</div>
      <div class="tsub">${s.sub}</div></div>`;
}

function pawnsAt(i: number) {
  const here = st.players.filter(x => (st.anim.get(x.addr.toLowerCase()) ?? x.p.pos) === i && !x.p.out);
  here.sort((a, b) => (same(a.addr, account) ? -1 : same(b.addr, account) ? 1 : 0));
  const shown = here.slice(0, 3).map(x => pawn(x.addr)).join('');
  return shown + (here.length > 3 ? `<div class="pawn more">+${here.length - 3}</div>` : '');
}
const pawn = (a: string) => `<div class="pawn" title="${a}" style="background:${pawnColor(a)}">${pawnLabel(a)}</div>`;

function dieHtml(v: number, n: number) {
  const face: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  return `<div class="die" style="transform:rotate(${n ? 6 : -5}deg)">${[...Array(9)].map((_, q) => `<div><i style="background:${face[v].includes(q) ? CH : 'transparent'}"></i></div>`).join('')}</div>`;
}

function centerHtml() {
  const me = st.me;
  let sub = 'every square is a real stock';
  if (!account) sub = 'connect your wallet to play';
  else if (!me?.joined) sub = 'deposit test USDC to join the board';
  else if (me.out) sub = 'out of money: deposit to play again';
  return `<div class="center">
    <div class="smudge a"></div><div class="smudge b"></div>
    <svg viewBox="0 0 660 660" class="chart" aria-hidden="true" fill="none" stroke="${CH}" stroke-width="3" stroke-linecap="round" opacity=".5"><path d="M80 560 L160 490 L220 520 L300 400 L360 440 L450 290 L520 330 L590 170"/><path d="M560 170 l32 -4 -6 32"/></svg>
    <div class="topline">buy it, rent it, take it over</div>
    <div class="title">StocksOver</div>
    <div class="subtitle">${sub}</div>
    <div class="dice">${dieHtml(st.dice[0], 0)}${dieHtml(st.dice[1], 1)}</div>
    <button class="btn chalkbtn roll" id="roll" style="--c:#FFF07A">ROLL</button>
    <div class="status" id="status">${esc(st.status)}</div>
    <div class="meta"><span>bank ${usd(st.g.bank)}</span><span>season ${st.g.season} · resets Monday in <b id="reset">${fmtLeft(st.g.seasonEnd - Math.floor(Date.now() / 1000))}</b></span></div>
  </div>`;
}

function cardHtml() {
  const i = st.sel;
  if (!isCompany(i)) {
    const s = SPECIAL[i];
    return `<div class="card" style="--c:${CH}"><div class="cb"></div><div class="ci">
      <div class="chead">${icon(s.ic, CH, 46, 2.4)}<div class="cbig" style="font-size:${s.t.length > 8 ? 32 : 44}px">${s.t}</div></div>
      <div class="cdesc">${s.rule}</div></div></div>`;
  }
  const k = companyIndex(i), g = Math.floor(k / 3), c = COLS[g], t = st.board[i];
  const [tk, nm, share] = COMPANIES[k];
  const owner = t && t.owner !== ZERO ? t.owner : null;
  const shares = t ? Number(t.stockAmount) / 1e18 : 0;
  const rows: [string, string][] = [
    ['1 share', usd(share)],
    ['Tile price', t ? usd(t.price) : '…'],
    ['Owner', owner ? nameOf(owner) : 'nobody'],
  ];
  if (owner) {
    rows.push(['Stock inside', `${shares.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${tk}`]);
    rows.push(['Rent', usd((t.price * 1000n) / 10000n)]);
    rows.push(['Take over', usd((t.price * 12000n) / 10000n)]);
  } else if (t) {
    rows.push(['You would get', `${(Number(t.price) / 1e6 / share).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${tk}`]);
  }
  return `<div class="card" style="--c:${c}"><div class="cb"></div><div class="ci">
    <div class="chead">${icon(GROUP_ICON[g], c, 46, 2.4)}<div class="cbig">${tk}</div></div>
    <div class="cdesc">${esc(nm)} · ${GROUPS[g]}</div>
    ${rows.map(r => `<div class="row"><span>${r[0]}</span><span>${r[1]}</span></div>`).join('')}</div></div>`;
}

function actionHtml(): string {
  if (!account) {
    return panel('Sign in', `<p>Connect a wallet on ${CHAIN.name} to roll on the shared board.</p>${btn('connect', 'connect wallet', '#FFF07A')}`);
  }
  if (!DEP) return panel('Not deployed', `<p>No contracts found for this network yet.</p>`);
  const me = st.me, w = st.w;
  if (!me?.joined || me.out) {
    const needEth = w && w.eth === 0n;
    return panel(me?.out ? 'You are out' : 'Join the board', `
      ${me?.out ? '<p>You ran out of money. Deposit again to keep playing. Your remaining tiles are still yours.</p>' : '<p>1. Get free test USDC. 2. Deposit some to the table. 3. Roll!</p>'}
      ${needEth ? `<p class="warn">You need a little Base Sepolia ETH for gas. <a href="https://portal.cdp.coinbase.com/products/faucet" target="_blank" rel="noopener">Get some free here</a>.</p>` : ''}
      <div class="btns">${btn('faucet', 'get $100 test USDC', '#B8F09E')}${btn('deposit', 'deposit', '#FFF07A')}</div>`);
  }
  const t = st.board[me.pendingTile];
  switch (me.pending) {
    case PENDING.Buy:
      return panel(`Buy ${tileName(me.pendingTile)}?`, `<p>Nobody owns it. Pay ${usd(t.price)} and that money buys real (test) ${tileName(me.pendingTile)} stock, held in your tile.</p>
        ${short$(me.balance, t.price)}
        <div class="btns">${btn('buy', `buy · ${usd(t.price)}`, '#B8F09E', undefined, me.balance < t.price)}${btn('pass', 'skip', CH)}</div>`, true);
    case PENDING.Takeover:
      return panel(`Take over ${tileName(me.pendingTile)}?`, `<p>You paid rent to ${nameOf(t.owner)}. Take the tile for ${usd((t.price * 12n) / 10n)}: they get ${usd((t.price * 11n) / 10n)}, the bank keeps 10%.</p>
        ${short$(me.balance, (t.price * 12n) / 10n)}
        <div class="btns">${btn('takeover', `take over · ${usd((t.price * 12n) / 10n)}`, '#FF9E9E', undefined, me.balance < (t.price * 12n) / 10n)}${btn('pass', 'skip', CH)}</div>`, true);
    case PENDING.Fly: {
      const ok = isCompany(st.sel);
      return panel('Fly anywhere', `<p>Click any company tile on the board, then fly there for $0.25. Or stay here for free.</p>
        ${short$(me.balance, 250000n)}
        <div class="btns">${ok ? btn('fly', `fly to ${tileName(st.sel)} · $0.25`, '#A3CCFF', undefined, me.balance < 250000n) : ''}${btn('pass', 'stay', CH)}</div>`, true);
    }
    case PENDING.RentDebt:
    case PENDING.BankDebt: {
      const rent = me.pending === PENDING.RentDebt;
      const mine = st.board.map((x, i) => [x, i] as const).filter(([x]) => same(x.owner, account));
      const what = rent ? `You can't pay ${usd(me.debt)} rent to ${nameOf(me.creditor)}. Hand them one of your tiles:` : `You can't pay ${usd(me.debt)} to the bank. Sell one of your tiles to the bank (it becomes free for anyone):`;
      return panel(rent ? 'Rent due' : 'Bank bill due', `<p>${what}</p>
        ${me.balance >= me.debt ? `<div class="btns">${btn('payDebt', `pay ${usd(me.debt)} in cash`, '#B8F09E')}</div><p class="dim">or give up a tile:</p>` : '<p class="dim">Or deposit more and pay in cash.</p>'}
        <div class="btns">${btn('deposit', 'deposit', '#FFF07A')}</div>
        <div class="btns">${mine.length ? mine.map(([x, i]) => btn(rent ? 'settleRent' : 'settleBank', `${tileName(i)} · ${usd(x.price)}`, '#FFC48C', i)).join('') : btn('settleNone', 'pay what I have', '#FFC48C')}</div>`, true);
    }
  }
  return panel('Your table', `
    <div class="row"><span>table balance</span><span>${usd(me.balance)}</span></div>
    <div class="row"><span>wallet</span><span>${w ? usd(w.usdc) : '…'} tUSDC</span></div>
    <div class="row"><span>tiles owned</span><span>${me.tilesOwned}</span></div>
    <div class="btns">${btn('deposit', 'deposit', '#FFF07A')}${btn('withdraw', 'withdraw', CH)}${btn('faucet', '+$100 test', '#B8F09E')}</div>`);
}
const panel = (title: string, body: string, hot = false) =>
  `<div class="card ${hot ? 'hot' : ''}" style="--c:${hot ? '#FFF07A' : CH}"><div class="cb ${hot ? '' : 'dashed'}"></div><div class="ci"><div class="ptitle">${title}</div>${body}</div></div>`;
const btn = (act: string, label: string, c: string, arg?: number, disabled = false) =>
  `<button class="btn chalkbtn small" style="--c:${c}" data-act="${act}" ${arg !== undefined ? `data-arg="${arg}"` : ''} ${disabled ? 'disabled' : ''}>${esc(label)}</button>`;
const short$ = (have: bigint, need: bigint) => (have >= need ? '' : `<p class="warn">You have ${usd(have)}: deposit ${usd(need - have)} more to do this.</p>`);

function playersHtml() {
  const list = [...st.players].filter(x => !x.p.out || same(x.addr, account)).sort((a, b) => (b.p.balance > a.p.balance ? 1 : -1)).slice(0, 8);
  if (!list.length) return '';
  return `<div class="card" style="--c:${CH}"><div class="cb dashed"></div><div class="ci"><div class="ptitle">players (${st.players.length})</div>
    ${list.map(x => `<div class="prow">${pawn(x.addr)}<span>${nameOf(x.addr)}</span><span class="dim">${x.p.tilesOwned} tiles</span><span>${usd(x.p.balance)}</span></div>`).join('')}</div></div>`;
}

function evText(e: Ev): string | null {
  const a = e.args, n = (x: string) => `<b>${nameOf(x)}</b>`;
  switch (e.eventName) {
    case 'Rolled': return `${n(a.player)} rolled ${a.d1}+${a.d2} → ${tileName(Number(a.to))}`;
    case 'Bought': return `${n(a.player)} bought ${tileName(Number(a.tile))} for ${usd(a.price)}`;
    case 'RentPaid': return `${n(a.player)} paid ${usd(a.amount)} rent to ${n(a.owner)}`;
    case 'TakenOver': return `${n(a.player)} took over ${tileName(Number(a.tile))} from ${n(a.previousOwner)} for ${usd(a.paid)}`;
    case 'CardDrawn': return `${n(a.player)} drew <i>${CARDS[Number(a.card)].t}</i>`;
    case 'WheelSpun': return `${n(a.player)} spun the wheel: ${Number(a.amount) === 0 ? '$0' : (Number(a.amount) > 0 ? '+' : '') + usd(Number(a.amount) / 1e6)}`;
    case 'Flew': return `${n(a.player)} flew to ${tileName(Number(a.to))}`;
    case 'TileHandedOver': return `${n(a.player)} handed ${tileName(Number(a.tile))} to ${n(a.owner)}`;
    case 'TileSoldToBank': return `${n(a.player)} sold ${tileName(Number(a.tile))} to the bank`;
    case 'Busted': return `${n(a.player)} is out of money`;
    case 'Deposited': return `${n(a.player)} deposited ${usd(a.amount)}`;
    case 'SeasonReset': return `New season ${a.season}: every tile is free again`;
  }
  return null;
}

function feedHtml() {
  const items = st.events.map(e => evText(e)).filter(Boolean).slice(-9).reverse();
  return `<div class="card" style="--c:${CH}"><div class="cb dashed"></div><div class="ci"><div class="ptitle">live board</div>
    ${items.length ? items.map(t => `<div class="ev">${t}</div>`).join('') : '<div class="ev dim">nothing yet. be the first to roll!</div>'}</div></div>`;
}

function draw() {
  const el = $('stage');
  el.style.background = BOARD_BG;
  el.innerHTML = `<div class="board">${Array.from({ length: 32 }, (_, i) => {
    const [r, c] = rc(i);
    return `<button class="tile" data-i="${i}" aria-label="${tileName(i)}" style="grid-row:${r};grid-column:${c}">${tileHtml(i)}<div class="pawns">${pawnsAt(i)}</div></button>`;
  }).join('')}<div style="grid-row:2/9;grid-column:2/9;padding:10px">${centerHtml()}</div></div>
  <div class="side">${actionHtml()}${cardHtml()}${playersHtml()}${feedHtml()}</div>`;
  el.querySelectorAll<HTMLElement>('.tile').forEach(b => (b.onclick = () => { st.sel = +b.dataset.i!; draw(); }));
  el.querySelectorAll<HTMLElement>('[data-act]').forEach(b => (b.onclick = () => act(b.dataset.act!, b.dataset.arg ? +b.dataset.arg : undefined)));
  $('roll').onclick = () => act('roll');
  tick();
  drawHeader();
}

function drawHeader() {
  const h = $('wallet');
  h.innerHTML = account
    ? `<span class="net">${CHAIN.name}</span><span class="addr" title="${account}">${short(account)}</span><button class="hbtn" id="disc">disconnect</button>`
    : `<span class="net">${CHAIN.name}</span><button class="hbtn" id="conn">connect wallet</button>`;
  const c = document.getElementById('conn'); if (c) c.onclick = () => act('connect');
  const d = document.getElementById('disc'); if (d) d.onclick = () => { disconnect(); st.me = null; st.w = null; draw(); };
}

/** Cheap per-second updates (no full redraw). */
function tick() {
  const r = document.getElementById('roll') as HTMLButtonElement | null;
  if (r) {
    const me = st.me;
    let label = 'ROLL', dis = st.busy || !account || !me?.joined || !!me?.out;
    if (me && (me.pending === PENDING.RentDebt || me.pending === PENDING.BankDebt)) { dis = true; label = 'SETTLE FIRST'; }
    else if (me && !me.bonusRoll && me.joined) {
      const left = me.lastRoll + st.g.cooldown - Math.floor(Date.now() / 1000);
      if (left > 0) { dis = true; label = `WAIT ${left}s`; }
    }
    if (me?.bonusRoll) label = 'ROLL AGAIN';
    if (st.busy) label = '…';
    r.disabled = dis;
    r.textContent = label;
  }
  const rs = document.getElementById('reset');
  if (rs) rs.textContent = fmtLeft(st.g.seasonEnd - Math.floor(Date.now() / 1000));
}
setInterval(tick, 1000);

function setStatus(s: string) {
  st.status = s;
  const el = document.getElementById('status');
  if (el) el.textContent = s;
}

// ------------------------------------------------------------------ modal
function modal(inner: string, color = CH): Promise<string> {
  return new Promise(res => {
    const m = $('modal');
    m.innerHTML = `<div class="mbox" style="--c:${color}"><div class="cb"></div><div class="ci">${inner}</div></div>`;
    m.classList.add('on');
    const done = (v: string) => { m.classList.remove('on'); m.innerHTML = ''; res(v); };
    m.querySelectorAll<HTMLElement>('[data-m]').forEach(b => (b.onclick = () => done(b.dataset.m!)));
    m.onclick = e => { if (e.target === m && !m.querySelector('[data-lock]')) done('close'); };
    (m.querySelector('input') as HTMLInputElement | null)?.focus();
  });
}
const mbtn = (v: string, label: string, c: string) => `<button class="btn chalkbtn small" style="--c:${c}" data-m="${v}">${esc(label)}</button>`;

async function cardModal(card: number, value: bigint) {
  const c = CARDS[card];
  const v = card === 5 || card === 6 ? String(value) : usd(value);
  const good = [0, 2, 5, 7].includes(card);
  await modal(`<div class="rtitle">RUMOR</div><div class="cbig" style="text-align:center">${c.t}</div><p class="big">${c.d(v)}</p><div class="btns center">${mbtn('ok', 'ok', good ? '#B8F09E' : '#FF9E9E')}</div>`, good ? '#B8F09E' : '#FF9E9E');
}

async function wheelModal(slot: number) {
  const n = WHEEL.length, seg = 360 / n;
  const cols = ['#B8F09E', '#8FE3D6', '#A3CCFF', CH, '#FFC48C', '#F7A8C8', '#FF9E9E'];
  const path = (k: number) => {
    const a0 = ((k * seg - 90) * Math.PI) / 180, a1 = (((k + 1) * seg - 90) * Math.PI) / 180;
    return `M100 100 L${100 + 90 * Math.cos(a0)} ${100 + 90 * Math.sin(a0)} A90 90 0 0 1 ${100 + 90 * Math.cos(a1)} ${100 + 90 * Math.sin(a1)} Z`;
  };
  const lab = (k: number) => {
    const a = (((k + 0.5) * seg - 90) * Math.PI) / 180, v = WHEEL[k];
    return `<text x="${100 + 60 * Math.cos(a)}" y="${100 + 60 * Math.sin(a) + 6}" text-anchor="middle" font-family="Cabin Sketch" font-weight="700" font-size="17" fill="#26352D">${v === 0 ? '$0' : (v > 0 ? '+' : '−') + '$' + Math.abs(v)}</text>`;
  };
  const final = 360 * 5 + (360 - (slot + 0.5) * seg);
  const v = WHEEL[slot];
  const p = modal(`<div class="rtitle">MARKET WHEEL</div>
    <div class="wheelwrap"><svg viewBox="0 0 200 200" width="300" height="300"><g id="wh" style="transform-origin:100px 100px;transition:transform 3.2s cubic-bezier(.17,.67,.2,1)">${WHEEL.map((_, k) => `<path d="${path(k)}" fill="${cols[k]}" stroke="#26352D" stroke-width="2"/>${lab(k)}`).join('')}</g><circle cx="100" cy="100" r="9" fill="#26352D" stroke="${CH}" stroke-width="3"/><path d="M100 4 l-9 -2 9 18 9 -18z" fill="${CH}"/></svg></div>
    <p class="big" id="wres" style="opacity:0">${v === 0 ? 'Nothing this time.' : v > 0 ? `The bank pays you ${usd(v)}!` : `You pay the bank ${usd(-v)}.`}</p>
    <div class="btns center" id="wok" style="visibility:hidden">${mbtn('ok', 'ok', v >= 0 ? '#B8F09E' : '#FF9E9E')}</div><i data-lock></i>`);
  await sleep(60);
  const g = document.getElementById('wh');
  if (g) g.style.transform = `rotate(${final}deg)`;
  await sleep(3300);
  const r = document.getElementById('wres'); if (r) r.style.opacity = '1';
  const o = document.getElementById('wok'); if (o) o.style.visibility = 'visible';
  await p;
}

// ------------------------------------------------------------------ actions
async function act(a: string, arg?: number) {
  if (st.busy) return;
  try {
    if (a === 'connect') {
      if (wallets.length > 1) {
        const pick = await modal(`<div class="ptitle">Choose a wallet</div><div class="btns col">${wallets.map((w, i) => `<button class="btn chalkbtn small" style="--c:#FFF07A" data-m="${i}"><img src="${w.info.icon}" alt="" width="20" height="20" style="vertical-align:middle;margin-right:8px">${esc(w.info.name)}</button>`).join('')}</div>`);
        if (pick === 'close') return;
        await connect(wallets[+pick].provider);
      } else await connect();
      await refresh(true);
      return;
    }
    st.busy = true; tick();
    switch (a) {
      case 'roll': await doRoll(); break;
      case 'buy': setStatus('buying…'); await run(tx.buy()); setStatus(`You own ${tileName(st.me!.pendingTile)}!`); break;
      case 'takeover': setStatus('taking over…'); await run(tx.takeover()); setStatus(`${tileName(st.me!.pendingTile)} is yours now.`); break;
      case 'pass': await run(tx.pass()); setStatus(''); break;
      case 'fly': {
        setStatus(`flying to ${tileName(st.sel)}…`);
        const r = await tx.fly(st.sel);
        await playLogs(r.logs);
        break;
      }
      case 'settleRent': await run(tx.settleRent(arg!)); setStatus(`You handed over ${tileName(arg!)}.`); break;
      case 'settleBank': await run(tx.settleBank(arg!)); setStatus(`You sold ${tileName(arg!)} to the bank.`); break;
      case 'settleNone': await run(tx.settleNoTiles()); break;
      case 'payDebt': await run(tx.payDebt()); setStatus('Bill paid.'); break;
      case 'faucet': {
        const left = (st.w?.lastClaim ?? 0) + 3600 - Math.floor(Date.now() / 1000);
        if (st.w?.lastClaim && left > 0) { setStatus(`Faucet again in ${fmtLeft(left)}.`); break; }
        setStatus('getting test USDC…'); await run(tx.faucet()); setStatus('+$100 test USDC in your wallet.'); break;
      }
      case 'deposit': {
        st.busy = false;
        const v = await askAmount('Deposit to the table', Math.min(20, Number(st.w?.usdc ?? 0n) / 1e6), st.w?.usdc);
        st.busy = true;
        if (!v) break;
        const amt = parseUnits(String(v), 6);
        if ((st.w?.allowance ?? 0n) < amt) { setStatus('approve test USDC in your wallet…'); await tx.approve(parseUnits('1000000', 6)); }
        setStatus('depositing…'); await run(tx.deposit(amt)); setStatus(`Deposited ${usd(amt)}. Roll!`); break;
      }
      case 'withdraw': {
        st.busy = false;
        const v = await askAmount('Withdraw to your wallet', Number(st.me?.balance ?? 0n) / 1e6, st.me?.balance);
        st.busy = true;
        if (!v) break;
        setStatus('withdrawing…'); await run(tx.withdraw(parseUnits(String(v), 6))); setStatus('Sent to your wallet.'); break;
      }
    }
  } catch (e) {
    setStatus(errText(e));
  } finally {
    st.busy = false;
    await refresh(true).catch(() => {});
  }
}

async function askAmount(title: string, def: number, max?: bigint): Promise<number | null> {
  const r = modal(`<div class="ptitle">${title}</div>
    <div class="amt">$<input id="amt" type="number" min="0" step="0.01" value="${Math.floor(def * 100) / 100}"></div>
    ${max !== undefined ? `<p class="dim">available: ${usd(max)}</p>` : ''}
    <div class="btns center">${mbtn('ok', 'confirm', '#FFF07A')}${mbtn('cancel', 'cancel', CH)}</div>`);
  let val = def;
  const inp = document.getElementById('amt') as HTMLInputElement;
  inp.oninput = () => { val = Number(inp.value); };
  inp.onkeydown = e => { if (e.key === 'Enter') (document.querySelector('[data-m="ok"]') as HTMLElement)?.click(); };
  const res = await r;
  if (res !== 'ok' || !(val > 0)) return null;
  return Math.floor(val * 1e6) / 1e6;
}

async function run(p: Promise<{ logs: any[] }>) {
  const r = await p;
  return r;
}

async function doRoll() {
  setStatus('rolling…');
  // dice wobble while the transaction confirms
  const spin = setInterval(() => { st.dice = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)]; const d = document.querySelector('.dice'); if (d) d.innerHTML = dieHtml(st.dice[0], 0) + dieHtml(st.dice[1], 1); }, 90);
  let r;
  try { r = await tx.roll(); } finally { clearInterval(spin); }
  await playLogs(r.logs);
}

/** Replays my transaction's events: pawn hops, Rumor card, wheel spin, rent, bust. */
async function playLogs(logs: any[]) {
  const me = account!.toLowerCase();
  const mine = logs.filter(l => same(l.args?.player, me) || l.eventName === 'SeasonReset');
  let pos = st.me?.pos ?? 0;
  for (const l of mine) {
    const a = l.args;
    switch (l.eventName) {
      case 'SeasonReset': await modal(`<div class="rtitle">NEW SEASON</div><p class="big">It's Monday! Every tile is free again at its starting price. Owners kept their stock.</p><div class="btns center">${mbtn('ok', 'ok', '#FFF07A')}</div>`); break;
      case 'Rolled': {
        st.dice = [Number(a.d1), Number(a.d2)]; draw();
        setStatus(`You rolled ${a.d1} + ${a.d2}`);
        await hop(me, pos, Number(a.d1) + Number(a.d2), 1);
        pos = Number(a.to);
        break;
      }
      case 'Moved': {
        const to = Number(a.to), from = Number(a.from);
        if (Number(a.reason) === 5) await hop(me, from, (to - from + 32) % 32, 1);
        else if (Number(a.reason) === 6) await hop(me, from, (from - to + 32) % 32, -1);
        else { st.anim.set(me, to); st.sel = to; draw(); await sleep(250); }
        pos = to;
        break;
      }
      case 'CardDrawn': await cardModal(Number(a.card), a.value); break;
      case 'WheelSpun': await wheelModal(Number(a.slot)); break;
      case 'RentPaid': setStatus(`You paid ${usd(a.amount)} rent to ${nameOf(a.owner)}.`); break;
      case 'Busted': await modal(`<div class="rtitle">OUT OF MONEY</div><p class="big">You couldn't pay, so everything you had went to ${a.to === ZERO ? 'the bank' : nameOf(a.to)}. Deposit again to keep playing.</p><div class="btns center">${mbtn('ok', 'ok', '#FF9E9E')}</div>`, '#FF9E9E'); break;
    }
  }
  st.sel = pos;
  await refresh(true);
  st.anim.delete(me);
  const p = st.me;
  if (p?.pending === PENDING.Buy) setStatus(`${tileName(p.pendingTile)} is free. Buy it?`);
  else if (p?.pending === PENDING.Fly) setStatus('Fly Anywhere! Pick a company tile.');
  else if (p?.pending === PENDING.RentDebt || p?.pending === PENDING.BankDebt) setStatus('You need to settle a bill.');
  else if (p?.bonusRoll) setStatus('Double Down: roll again!');
  draw();
}

async function hop(who: string, from: number, steps: number, dir: 1 | -1) {
  for (let s = 1; s <= steps; s++) {
    const at = (from + dir * s + 32) % 32;
    st.anim.set(who, at);
    st.sel = at;
    draw();
    await sleep(150);
  }
}

// ------------------------------------------------------------------ data
async function refresh(force = false) {
  if (!DEP) { st.loaded = true; draw(); return; }
  if (st.busy && !force) return;
  const [board, players, g, block] = await Promise.all([readBoard(), readPlayers(), readGlobals(), pub.getBlockNumber()]);
  st.board = board; st.players = players; st.g = g;
  st.me = account ? players.find(x => same(x.addr, account))?.p ?? null : null;
  if (account) st.w = await readWallet(account);
  const from = st.lastBlock ? st.lastBlock + 1n : (block > 4000n ? block - 4000n : 0n);
  const start = BigInt(DEP.deployBlock) > from ? BigInt(DEP.deployBlock) : from;
  if (block >= start) {
    const evs = await recentEvents(start).catch(() => []);
    st.events.push(...evs);
    st.events = st.events.slice(-60);
  }
  st.lastBlock = block;
  const sig = JSON.stringify([board, players, g, st.w, st.events.length, account], (_, v) => (typeof v === 'bigint' ? v.toString() : v));
  if (sig !== st.sig || force) { st.sig = sig; if (!st.busy || force) draw(); }
  st.loaded = true;
}

// ------------------------------------------------------------------ US gate + boot
async function gate(): Promise<boolean> {
  let country = '';
  try { country = (await (await fetch('/api/geo')).json()).country ?? ''; } catch { /* local dev */ }
  if (country === 'US') {
    $('modal').classList.add('on');
    $('modal').innerHTML = `<div class="mbox" style="--c:#FF9E9E"><div class="cb"></div><div class="ci"><div class="ptitle">Not available in the US</div><p class="big">StocksOver is not available to people in the United States.</p></div></div>`;
    return false;
  }
  if (localStorage.getItem('so.notUS') === '1') return true;
  const r = await modal(`<div class="ptitle">Before you play</div>
    <p class="big">StocksOver is a testnet game on ${CHAIN.name}. It is not available to US persons or people located in the United States.</p>
    <div class="btns center">${mbtn('yes', "I'm not a US person", '#B8F09E')}${mbtn('no', 'I am in the US', '#FF9E9E')}</div><i data-lock></i>`);
  if (r !== 'yes') {
    $('modal').classList.add('on');
    $('modal').innerHTML = `<div class="mbox" style="--c:#FF9E9E"><div class="cb"></div><div class="ci"><div class="ptitle">Sorry!</div><p class="big">StocksOver is not available in the United States.</p></div></div>`;
    return false;
  }
  localStorage.setItem('so.notUS', '1');
  return true;
}

function fit() {
  const el = $('stage');
  const sc = Math.min(1, (innerWidth - 16) / 1320, (innerHeight - 70) / 960);
  el.style.transform = `scale(${Math.max(sc, 0.3)})`;
  el.style.marginBottom = `${960 * sc - 960 + 16}px`;
  el.style.marginRight = el.style.marginLeft = `${Math.max(0, (innerWidth - 1320 * sc) / 2)}px`;
}
addEventListener('resize', fit);

async function boot() {
  fit();
  draw();
  if (!(await gate())) return;
  if (localStorage.getItem('so.connected') === '1') {
    await sleep(300);
    try {
      const p = wallets[0]?.provider ?? (window as any).ethereum;
      const accs = p ? await p.request({ method: 'eth_accounts' }) : [];
      if (accs.length) await connect(p);
    } catch { /* stay signed out */ }
  }
  await refresh(true).catch(e => setStatus(errText(e)));
  setInterval(() => refresh().catch(() => {}), 3000);
}
boot();
if (import.meta.env.DEV) (window as any).__so = { cardModal, wheelModal, modal };
