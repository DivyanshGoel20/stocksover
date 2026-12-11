import './style.css';
import { parseUnits, type Address } from 'viem';
import {
  account, connect, disconnect, DEP, CHAIN, PENDING, ZERO, CHAIN_ID, errText, readBoard, readGlobals, readPlayers, readNames,
  readWallet, recentEvents, pub, tx, wallets, session, loadSession, startSession, sessionGasLeft, rollsLeft, DAILY_ROLLS, vsMarket, readStockBalances, type Player, type Tile,
} from './chain';
import {
  BOARD_BG, CARDS, CH, COLS, COMPANIES, GROUPS, GROUP_ICON, SPECIAL, WHEEL, companyIndex, icon, isCompany, rc,
} from './data';
import { sfx, wheelTicks, prefs, setMusic, setSfx, unlock } from './sound';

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
const now = () => Math.floor(Date.now() / 1000);
const fmtLeft = (s: number) => {
  if (s <= 0) return 'now';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
};
const tileName = (i: number) => (isCompany(i) ? COMPANIES[companyIndex(i)][0] : SPECIAL[i].t);

// Player identity: vivid colours (you are always yellow), names from the contract.
const PCOLS = ['#FF6B6B', '#46C2FF', '#B27CFF', '#3BE8A0', '#FF9F1C', '#FF6FD8', '#00E0D0', '#C8F542', '#FF8A65', '#8C9EFF'];
const YOU = '#FFE14D';
const hashA = (a: string) => parseInt(a.slice(2, 10), 16);
const colorOf = (a: string) => (same(a, account) ? YOU : PCOLS[hashA(a) % PCOLS.length]);
const nameOf = (a: string) => (same(a, account) ? 'You' : st.names.get(a.toLowerCase()) || short(a));
const labelOf = (a: string) => {
  const n = st.names.get(a.toLowerCase());
  if (n) return n.slice(0, 1).toUpperCase();
  return same(a, account) ? 'Y' : a.slice(2, 4).toUpperCase();
};

// ------------------------------------------------------------------ state
type Ev = { eventName: string; args: any; blockNumber: bigint; logIndex: number; transactionHash: string };
const st = {
  sel: 0,
  board: [] as Tile[],
  players: [] as { addr: Address; p: Player }[],
  names: new Map<string, string>(),
  me: null as Player | null,
  g: { bank: 0n, cooldown: 0, seasonEnd: 0, season: 1 },
  w: null as null | { usdc: bigint; allowance: bigint; eth: bigint; lastClaim: number },
  events: [] as Ev[],
  seen: new Set<string>(),
  lastBlock: 0n,
  dice: [3, 4] as [number, number],
  anim: new Map<string, number>(),
  busy: false,
  modalOpen: false,
  flyPick: false,
  hl: '' as string,
  status: '',
  decideSig: '',
  sessionGas: 0n,
  myTxs: new Set<string>(),
  stocks: [] as bigint[],
  stocksAt: 0,
};

/** Company squares of the same sector (3 per sector, in board order). */
function sectorSquares(sq: number): number[] {
  const g = Math.floor(companyIndex(sq) / 3);
  return [0, 1, 2].map(j => { const c = g * 3 + j; return c + Math.floor(c / 3) + 1; });
}
const ownsSet = (who: string, sq: number) => sectorSquares(sq).every(q => st.board[q] && same(st.board[q].owner, who));
const cutOf = (who: string, sq: number) => (ownsSet(who, sq) ? 40 : 20);
const tollOf = (t: Tile) => (t.price * 2500n) / 10000n;
const pctHtml = (v: number | null) => v === null ? '<span class="dim">–</span>' : `<b style="color:${v <= 0 ? '#B8F09E' : '#FF9E9E'}">${v <= 0 ? '−' : '+'}${Math.abs(v).toFixed(1)}%</b>`;
const amt = (x: bigint) => (Number(x) / 1e18).toLocaleString('en-US', { maximumFractionDigits: 4 });

// ------------------------------------------------------------------ layout (built once) + partial redraws
function buildStage() {
  const el = $('stage');
  el.style.background = BOARD_BG;
  el.innerHTML = `<div class="board" id="board"><div id="tiles" style="display:contents"></div>
    <div class="centerwrap">
      <div class="boardcenter">
        <div class="smudge a"></div><div class="smudge b"></div>
        <svg viewBox="0 0 660 660" class="chart" aria-hidden="true" fill="none" stroke="${CH}" stroke-width="3" stroke-linecap="round" opacity=".4"><path d="M80 560 L160 490 L220 520 L300 400 L360 440 L450 290 L520 330 L590 170"/><path d="M560 170 l32 -4 -6 32"/></svg>
        <div class="title">StocksOver</div>
        <div class="subtitle" id="sub"></div>
        <div class="dice" id="dice">${dieHtml(0)}${dieHtml(1)}</div>
        <button class="btn chalkbtn roll" id="roll" style="--c:#FFF07A">ROLL</button>
        <div class="status" id="status"></div>
        <div class="meta" id="meta"></div>
      </div>
    </div>
    <div id="pawnlayer" class="pawnlayer"></div>
  </div>
  <div class="side" id="side"></div>`;
  $('roll').onclick = () => act('roll');
  setDice(st.dice, false);
}

function draw() {
  drawTiles();
  drawPawns();
  drawCenter();
  drawSide();
  drawHeader();
  tick();
}

function drawTiles() {
  $('tiles').innerHTML = Array.from({ length: 32 }, (_, i) => {
    const [r, c] = rc(i);
    const t = st.board[i];
    const owner = t && t.owner !== ZERO ? t.owner : null;
    const cls = ['tile', st.sel === i ? 'sel' : '', owner && same(owner, account) ? 'mine' : '', owner && st.hl && same(owner, st.hl) ? 'hl' : '', st.flyPick && isCompany(i) ? 'pick' : ''].join(' ');
    return `<button class="${cls}" data-i="${i}" aria-label="${tileName(i)}" style="grid-row:${r};grid-column:${c};${owner ? `--o:${colorOf(owner)}` : ''}">${tileHtml(i)}</button>`;
  }).join('');
  $('tiles').querySelectorAll<HTMLElement>('.tile').forEach(b => (b.onclick = () => tileClick(+b.dataset.i!)));
}

function tileHtml(i: number) {
  if (isCompany(i)) {
    const k = companyIndex(i), g = Math.floor(k / 3), c = COLS[g], t = st.board[i];
    const owner = t && t.owner !== ZERO ? t.owner : null;
    return `${owner ? '<div class="tint"></div>' : ''}<div class="tb" style="border-color:${c}"></div>
      <div class="tband" style="background:${owner ? colorOf(owner) : c}">${owner ? `<span>${esc(same(owner, account) ? 'YOURS' : nameOf(owner))}</span>` : ''}</div>
      <div class="tin">${icon(GROUP_ICON[g], c, 26, 2.4)}
        <div class="tick">${COMPANIES[k][0]}</div>
        <div class="tprice">${t ? usd(t.price) : '…'}</div></div>`;
  }
  const s = SPECIAL[i];
  return `<div class="tb" style="border-color:${CH}"></div>
    <div class="tin">${icon(s.ic, CH, 33, 2.4)}
      <div class="tick" style="font-size:${s.t.length > 6 ? 12 : 15}px">${s.t}</div>
      <div class="tsub">${s.sub}</div></div>`;
}

// Pawns live on their own layer so they can slide between squares.
const CELL = 880 / 9;
function drawPawns() {
  const layer = $('pawnlayer');
  const live = st.players.filter(x => x.p.joined && (!x.p.out || same(x.addr, account)));
  const byTile = new Map<number, string[]>();
  for (const x of live) {
    const pos = st.anim.get(x.addr.toLowerCase()) ?? x.p.pos;
    if (!byTile.has(pos)) byTile.set(pos, []);
    byTile.get(pos)!.push(x.addr.toLowerCase());
  }
  const keep = new Set<string>();
  for (const [pos, list] of byTile) {
    list.sort((a, b) => (same(a, account) ? 1 : same(b, account) ? -1 : 0)); // you on top
    const [r, c] = rc(pos);
    const n = Math.min(list.length, 4);
    list.forEach((a, k) => {
      keep.add(a);
      let el = layer.querySelector<HTMLElement>(`[data-p="${a}"]`);
      if (!el) {
        el = document.createElement('div');
        el.dataset.p = a;
        layer.appendChild(el);
      }
      const me = same(a, account);
      el.className = `pawn3 ${me ? 'me' : ''} ${st.hl && same(a, st.hl) ? 'hl' : ''}`;
      el.style.setProperty('--pc', colorOf(a));
      el.innerHTML = `<span>${esc(labelOf(a))}</span>${me ? '<i class="youtag">YOU</i>' : ''}`;
      el.title = nameOf(a);
      const slot = Math.min(k, 3);
      const x = (c - 1) * CELL + CELL / 2 + (slot - (n - 1) / 2) * 22;
      const y = (r - 1) * CELL + CELL - 22;
      el.style.transform = `translate(${x - 16}px, ${y - 16}px)`;
      el.style.zIndex = me ? '6' : String(3 + slot);
    });
  }
  layer.querySelectorAll<HTMLElement>('[data-p]').forEach(el => { if (!keep.has(el.dataset.p!)) el.remove(); });
}

function drawCenter() {
  const me = st.me;
  let sub = 'every square is a real stock';
  if (!account) sub = 'connect your wallet to play';
  else if (!me?.joined) sub = 'grab $100 of test money to join';
  else if (me.out) sub = 'out of money: deposit to play again';
  else if (st.flyPick) sub = 'click a company tile to fly there';
  $('sub').textContent = sub;
  $('meta').innerHTML = `${st.me?.joined ? `<span>rolls left <b>${rollsLeft(st.me)}</b>/${DAILY_ROLLS} today</span>` : ''}<span>bank ${usd(st.g.bank)}</span><span>season ${st.g.season} · board resets Monday in <b id="reset">${fmtLeft(st.g.seasonEnd - now())}</b></span>`;
  setStatus(st.status);
}

function drawSide() {
  $('side').innerHTML = `${cardHtml()}${myStockHtml()}${playersHtml()}${feedHtml()}`;
  $('side').querySelectorAll<HTMLElement>('[data-pl]').forEach(r => {
    r.onmouseenter = () => { st.hl = r.dataset.pl!; drawTiles(); drawPawns(); };
    r.onmouseleave = () => { st.hl = ''; drawTiles(); drawPawns(); };
    r.onclick = () => {
      const x = st.players.find(p => same(p.addr, r.dataset.pl));
      if (x) { st.sel = st.anim.get(x.addr.toLowerCase()) ?? x.p.pos; drawTiles(); drawSide(); }
    };
  });
}

function infoRows(i: number): [string, string][] {
  const k = companyIndex(i), t = st.board[i];
  const [tk, , share] = COMPANIES[k];
  const owner = t && t.owner !== ZERO ? t.owner : null;
  const rows: [string, string][] = [['1 share', usd(share)], ['Tile price', t ? usd(t.price) : '…'], ['Owner', owner ? nameOf(owner) : 'nobody']];
  if (owner && t) {
    rows.push(['Stock inside', `${(Number(t.stockAmount) / 1e18).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${tk}`]);
    rows.push(['Landing toll', `${usd(tollOf(t))} of ${tk}`]);
    rows.push(['Owner\'s cut', `${cutOf(owner, i)}%${ownsSet(owner, i) ? ' · full sector!' : ''}`]);
    rows.push(['Take over', usd((t.price * 12000n) / 10000n)]);
  } else if (t) rows.push(['You would get', `${(Number(t.price) / 1e6 / share).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${tk}`]);
  return rows;
}

function cardHtml() {
  const i = st.sel;
  if (!isCompany(i)) {
    const s = SPECIAL[i];
    return `<div class="card" style="--c:${CH}"><div class="cb"></div><div class="ci">
      <div class="chead">${icon(s.ic, CH, 46, 2.4)}<div class="cbig" style="font-size:${s.t.length > 8 ? 32 : 44}px">${s.t}</div></div>
      <div class="cdesc">${s.rule}</div></div></div>`;
  }
  const k = companyIndex(i), g = Math.floor(k / 3), c = COLS[g];
  return `<div class="card" style="--c:${c}"><div class="cb"></div><div class="ci">
    <div class="chead">${icon(GROUP_ICON[g], c, 46, 2.4)}<div class="cbig">${COMPANIES[k][0]}</div></div>
    <div class="cdesc">${esc(COMPANIES[k][1])} · ${GROUPS[g]}</div>
    ${infoRows(i).map(r => `<div class="row"><span>${r[0]}</span><span>${esc(r[1])}</span></div>`).join('')}</div></div>`;
}

/** Your stock: what's in your wallet (tolls, takeovers, Monday payouts) + inside your tiles, and your price vs market. */
function myStockHtml() {
  if (!account || !st.me?.joined) return '';
  const held = COMPANIES.map((c, k) => {
    let a = st.stocks[k] ?? 0n;
    const sq = k + Math.floor(k / 3) + 1;
    const t = st.board[sq];
    if (t && same(t.owner, account)) a += t.stockAmount;
    return { tk: c[0], a, usd: (Number(a) / 1e18) * c[2] };
  }).filter(x => x.a > 0n).sort((a, b) => b.usd - a.usd);
  const total = held.reduce((s, x) => s + x.usd, 0);
  const v = vsMarket(st.me);
  return `<div class="card" style="--c:#B8F09E"><div class="cb dashed"></div><div class="ci"><div class="ptitle">your stock <span class="dim">· $${total.toFixed(2)}</span></div>
    <div class="row"><span>your price vs market</span><span>${pctHtml(v)}</span></div>
    ${held.length ? `<div class="holdings">${held.slice(0, 8).map(x => `<span class="hold">${amt(x.a)} <b>${x.tk}</b></span>`).join('')}</div>` : '<p class="dim" style="margin:4px 0 0">Land on tiles to start collecting stock.</p>'}
  </div></div>`;
}

function playersHtml() {
  const list = [...st.players].filter(x => !x.p.out || same(x.addr, account)).sort((a, b) => (vsMarket(a.p) ?? 999) - (vsMarket(b.p) ?? 999)).slice(0, 10);
  if (!list.length) return '';
  return `<div class="card" style="--c:${CH}"><div class="cb dashed"></div><div class="ci"><div class="ptitle">best price <span class="dim">· vs market · hover for tiles</span></div>
    ${list.map(x => `<div class="prow ${same(x.addr, account) ? 'me' : ''}" data-pl="${x.addr}"><i class="dot" style="--pc:${colorOf(x.addr)}">${esc(labelOf(x.addr))}</i><span class="pn">${esc(nameOf(x.addr))}</span><span class="dim">${x.p.tilesOwned} tiles</span><span>${pctHtml(vsMarket(x.p))}</span></div>`).join('')}</div></div>`;
}

function evText(e: Ev): string | null {
  const a = e.args, n = (x: string) => `<b style="color:${colorOf(x)}">${esc(nameOf(x))}</b>`;
  switch (e.eventName) {
    case 'Rolled': return `${n(a.player)} rolled ${a.d1}+${a.d2} → ${tileName(Number(a.to))}`;
    case 'Bought': return `${n(a.player)} bought ${tileName(Number(a.tile))} for ${usd(a.price)}`;
    case 'RentPaid': return `${n(a.player)} bought ${usd(a.amount)} of ${tileName(Number(a.tile))} on ${n(a.owner)}'s tile`;
    case 'Salary': return `${n(a.player)} passed START +${usd(a.amount)}`;
    case 'TakenOver': return `${n(a.player)} took over ${tileName(Number(a.tile))} from ${n(a.previousOwner)}`;
    case 'CardDrawn': return `${n(a.player)} drew <i>${CARDS[Number(a.card)].t}</i>`;
    case 'WheelSpun': return `${n(a.player)} spun ${Number(a.amount) === 0 ? '$0' : (Number(a.amount) > 0 ? '+' : '') + usd(Number(a.amount) / 1e6)}`;
    case 'Flew': return `${n(a.player)} flew to ${tileName(Number(a.to))}`;
    case 'TileHandedOver': return `${n(a.player)} handed ${tileName(Number(a.tile))} to ${n(a.owner)}`;
    case 'TileSoldToBank': return `${n(a.player)} sold ${tileName(Number(a.tile))} to the bank`;
    case 'Busted': return `${n(a.player)} is out of money`;
    case 'Deposited': return `${n(a.player)} deposited ${usd(a.amount)}`;
    case 'NameSet': return `${short(a.player)} is now <b>${esc(a.name)}</b>`;
    case 'SeasonReset': return `New season ${a.season}: every tile is free again`;
  }
  return null;
}

function feedHtml() {
  const items = st.events.map(e => evText(e)).filter(Boolean).slice(-10).reverse();
  return `<div class="card" style="--c:${CH}"><div class="cb dashed"></div><div class="ci"><div class="ptitle">live board</div>
    ${items.length ? items.map(t => `<div class="ev">${t}</div>`).join('') : '<div class="ev dim">nothing yet. be the first to roll!</div>'}</div></div>`;
}

function drawHeader() {
  const h = $('wallet');
  if (!account) {
    h.innerHTML = `${soundBtns()}<span class="net">${CHAIN.name}</span><button class="hbtn" data-h="connect">connect wallet</button>`;
  } else {
    const me = st.me;
    const q = session
      ? `<button class="chip on" data-h="quick" title="Moves are signed by a key in this browser, no wallet pop-ups">⚡ Quick Play · ${fmtLeft(session.expiry - now())}${CHAIN_ID !== 31337 && st.sessionGas < 50_000_000_000_000n ? ' · low gas' : ''}</button>`
      : `<button class="chip" data-h="quick">⚡ turn on Quick Play</button>`;
    h.innerHTML = `${soundBtns()}${q}
      <span class="tbl">table <b>${me ? usd(me.balance) : '$0.00'}</b></span>
      <button class="hbtn" data-h="deposit">+ deposit</button>
      ${me?.joined ? '<button class="hbtn ghost" data-h="withdraw">withdraw</button>' : ''}
      <button class="hbtn green" data-h="faucet" title="Free test USDC straight onto your table (once an hour)">+$100 test</button>
      <span class="addr" title="${account}">${esc(st.names.get(account.toLowerCase()) || short(account))}</span>
      <button class="hbtn ghost" data-h="disconnect" title="disconnect">⏏</button>`;
  }
  h.querySelectorAll<HTMLElement>('[data-h]').forEach(b => (b.onclick = () => headerAct(b.dataset.h!)));
  fit();
}
const NOTE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>';
const SPEAKER = (on: boolean) => `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z"/>${on ? '<path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>' : '<path d="M17 9l5 6M22 9l-5 6"/>'}</svg>`;
const soundBtns = () =>
  `<button class="sbtn ${prefs.music ? 'on' : ''}" data-h="music" title="Background music ${prefs.music ? 'on' : 'off'}" aria-label="Background music" aria-pressed="${prefs.music}">${NOTE}</button><button class="sbtn ${prefs.sfx ? 'on' : ''}" data-h="sfx" title="Sound effects ${prefs.sfx ? 'on' : 'off'}" aria-label="Sound effects" aria-pressed="${prefs.sfx}">${SPEAKER(prefs.sfx)}</button>`;

async function headerAct(h: string) {
  unlock();
  if (h !== 'music' && h !== 'sfx') sfx.click();
  if (h === 'music') { setMusic(!prefs.music); drawHeader(); return; }
  if (h === 'sfx') { setSfx(!prefs.sfx); drawHeader(); return; }
  if (h === 'disconnect') { disconnect(); st.me = null; st.w = null; draw(); return; }
  if (h === 'quick') { if (!session) await quickPlayModal(true); else await quickInfoModal(); return; }
  await act(h);
}

/** Cheap per-second updates. */
function tick() {
  const r = document.getElementById('roll') as HTMLButtonElement | null;
  if (r) {
    const me = st.me;
    let label = 'ROLL', dis = st.busy || st.modalOpen;
    if (!account) label = 'CONNECT';
    else if (!me?.joined || me.out) label = 'JOIN';
    else if (me.pending === PENDING.RentDebt || me.pending === PENDING.BankDebt) label = 'PAY BILL';
    else if (me.pending === PENDING.Buy || me.pending === PENDING.Takeover || me.pending === PENDING.Fly) label = 'DECIDE';
    else if (me.rollBlock && me.rollBlock !== 0n) label = 'SHOW ROLL';
    else if (me.bonusRoll) label = 'ROLL AGAIN';
    else if (rollsLeft(me) <= 0) { dis = true; label = `REFILL ${fmtLeft(86400 - (now() % 86400))}`; }
    else {
      const left = me.lastRoll + st.g.cooldown - now();
      if (left > 0) { dis = true; label = `WAIT ${left}s`; }
    }
    if (st.busy) label = st.status.startsWith('roll') ? 'ROLLING…' : '…';
    r.disabled = dis;
    r.textContent = label;
  }
  const rs = document.getElementById('reset');
  if (rs) rs.textContent = fmtLeft(st.g.seasonEnd - now());
}
setInterval(tick, 1000);

function setStatus(s: string) {
  st.status = s;
  const el = document.getElementById('status');
  if (el) el.innerHTML = esc(s);
}

// ------------------------------------------------------------------ 3D chalk dice
const FACE: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const ORIENT: Record<number, [number, number]> = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
function dieHtml(n: number) {
  const face = (v: number) => `<div class="face f${v}"><div class="fb"></div><div class="pips">${[...Array(9)].map((_, q) => `<div>${FACE[v].includes(q) ? '<i></i>' : ''}</div>`).join('')}</div></div>`;
  return `<div class="die3d" id="die${n}"><div class="cube">${[1, 2, 3, 4, 5, 6].map(face).join('')}</div><div class="dshadow"></div></div>`;
}
let rattleTimer: number | undefined;
function startDice() {
  for (const n of [0, 1]) {
    const d = $(`die${n}`), cube = d.querySelector<HTMLElement>('.cube')!;
    cube.style.transition = 'none';
    cube.style.transform = '';
    cube.classList.add('rolling');
    cube.style.animationDuration = n ? '.42s' : '.5s';
    d.classList.remove('land');
    d.classList.add('shake');
  }
  sfx.rattle();
  clearInterval(rattleTimer);
  rattleTimer = window.setInterval(() => sfx.rattle(), 210);
}
function setDice(v: [number, number], animate: boolean) {
  clearInterval(rattleTimer);
  for (const n of [0, 1]) {
    const d = $(`die${n}`), cube = d.querySelector<HTMLElement>('.cube')!;
    const [rx, ry] = ORIENT[v[n]];
    cube.classList.remove('rolling');
    d.classList.remove('shake');
    if (!animate) { cube.style.transition = 'none'; cube.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`; continue; }
    cube.style.transition = 'none';
    cube.style.transform = `rotateX(${n ? 40 : -30}deg) rotateY(${n ? -50 : 35}deg)`;
    void cube.offsetWidth;
    cube.style.transition = `transform ${n ? 1.05 : 0.95}s cubic-bezier(.12,.85,.3,1.08)`;
    cube.style.transform = `rotateX(${rx + 720 * (n ? 1 : -1)}deg) rotateY(${ry + 720}deg)`;
    d.classList.remove('land');
    void d.offsetWidth;
    d.classList.add('land');
  }
  if (animate) setTimeout(() => { sfx.diceLand(); chalkDust(); }, 520);
}
function chalkDust() {
  const box = $('dice');
  for (let i = 0; i < 18; i++) {
    const s = document.createElement('span');
    s.className = 'dust';
    const a = Math.random() * Math.PI * 2, r = 40 + Math.random() * 70;
    s.style.setProperty('--dx', `${Math.cos(a) * r}px`);
    s.style.setProperty('--dy', `${Math.sin(a) * r * 0.6 + 10}px`);
    s.style.left = `${50 + (Math.random() - 0.5) * 60}%`;
    s.style.width = s.style.height = `${3 + Math.random() * 5}px`;
    box.appendChild(s);
    setTimeout(() => s.remove(), 900);
  }
}

// ------------------------------------------------------------------ modal / toasts
function modal(inner: string, color = CH, locked = false): Promise<string> {
  return new Promise(res => {
    const m = $('modal');
    st.modalOpen = true; tick();
    m.innerHTML = `<div class="mbox" style="--c:${color}"><div class="cb"></div><div class="ci">${inner}</div></div>`;
    m.classList.add('on');
    const done = (v: string) => { m.classList.remove('on'); m.innerHTML = ''; st.modalOpen = false; tick(); res(v); };
    m.querySelectorAll<HTMLElement>('[data-m]').forEach(b => (b.onclick = () => { sfx.click(); done(b.dataset.m!); }));
    m.onclick = e => { if (e.target === m && !locked) done('close'); };
    (m.querySelector('input') as HTMLInputElement | null)?.focus();
  });
}
const mbtn = (v: string, label: string, c: string, disabled = false) => `<button class="btn chalkbtn small" style="--c:${c}" data-m="${v}" ${disabled ? 'disabled' : ''}>${esc(label)}</button>`;

function toast(html: string, color = '#FFF07A') {
  const t = document.createElement('div');
  t.className = 'toast';
  t.style.setProperty('--c', color);
  t.innerHTML = html;
  $('toasts').appendChild(t);
  setTimeout(() => t.classList.add('out'), 4200);
  setTimeout(() => t.remove(), 4800);
}

async function cardModal(card: number, value: bigint) {
  const c = CARDS[card];
  const v = card === 5 || card === 6 ? String(value) : usd(value);
  const good = [0, 2, 5, 7].includes(card);
  sfx.card();
  setTimeout(() => (good ? sfx.good() : card === 4 ? sfx.bell() : sfx.bad()), 250);
  await modal(`<div class="flip"><div class="rtitle">RUMOR</div><div class="cbig" style="text-align:center">${c.t}</div><p class="big">${c.d(v)}</p><div class="btns center">${mbtn('ok', 'ok', good ? '#B8F09E' : '#FF9E9E')}</div></div>`, good ? '#B8F09E' : '#FF9E9E');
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
    <div class="btns center" id="wok" style="visibility:hidden">${mbtn('ok', 'ok', v >= 0 ? '#B8F09E' : '#FF9E9E')}</div>`, CH, true);
  await sleep(60);
  const g = document.getElementById('wh');
  if (g) g.style.transform = `rotate(${final}deg)`;
  wheelTicks(3100);
  await sleep(3300);
  if (v > 0) sfx.good(); else if (v < 0) sfx.bad(); else sfx.click();
  const r = document.getElementById('wres'); if (r) r.style.opacity = '1';
  const o = document.getElementById('wok'); if (o) o.style.visibility = 'visible';
  await p;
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

// ------------------------------------------------------------------ decisions (centre pop-ups)
function tileHeader(i: number) {
  const k = companyIndex(i), g = Math.floor(k / 3), c = COLS[g];
  return `<div class="chead" style="justify-content:center">${icon(GROUP_ICON[g], c, 54, 2.4)}<div><div class="cbig">${COMPANIES[k][0]}</div><div class="dim" style="font-size:18px">${esc(COMPANIES[k][1])} · ${GROUPS[g]}</div></div></div>
    <div class="mrows">${infoRows(i).map(r => `<div class="row"><span>${r[0]}</span><span>${esc(r[1])}</span></div>`).join('')}</div>`;
}
const need = (have: bigint, cost: bigint) => (have >= cost ? '' : `<p class="warn">You have ${usd(have)} on the table. Deposit ${usd(cost - have)} more to do this.</p>`);

/** Shows the right pop-up for whatever the player has to decide. */
async function maybeDecide(force = false) {
  const me = st.me;
  if (!me || !account || st.busy || st.modalOpen) return;
  const sig = `${me.pending}:${me.pendingTile}:${me.balance}:${me.debt}`;
  if (me.pending === PENDING.None) { st.decideSig = ''; return; }
  if (!force && sig === st.decideSig) return;
  st.decideSig = sig;
  const i = me.pendingTile, t = st.board[i];
  let choice = 'close';
  if (me.pending === PENDING.Buy) {
    const cost = t.price;
    choice = await modal(`<div class="rtitle">NOBODY OWNS THIS TILE</div>${tileHeader(i)}
      <p class="big">Buy it for ${usd(cost)}. That money buys ${COMPANIES[companyIndex(i)][0]} stock, held in your tile.</p>${need(me.balance, cost)}
      <div class="btns center">${me.balance >= cost ? mbtn('buy', `buy · ${usd(cost)}`, '#B8F09E') : mbtn('deposit', 'deposit more', '#FFF07A')}${mbtn('pass', 'skip', CH)}</div>`, COLS[Math.floor(companyIndex(i) / 3)]);
  } else if (me.pending === PENDING.Takeover) {
    const cost = (t.price * 12n) / 10n;
    choice = await modal(`<div class="rtitle">YOU BOUGHT ${COMPANIES[companyIndex(i)][0]} ON ${esc(nameOf(t.owner).toUpperCase())}'S TILE</div>${tileHeader(i)}
      <p class="big">Take it over for ${usd(cost)}? ${usd(t.price)} buys fresh ${COMPANIES[companyIndex(i)]?.[0] ?? ''} stock for you, ${esc(nameOf(t.owner))} keeps their stock plus ${usd(t.price / 10n)}.</p>${need(me.balance, cost)}
      <div class="btns center">${me.balance >= cost ? mbtn('takeover', `take over · ${usd(cost)}`, '#FF9E9E') : mbtn('deposit', 'deposit more', '#FFF07A')}${mbtn('pass', 'skip', CH)}</div>`, '#FF9E9E');
  } else if (me.pending === PENDING.Fly) {
    if (st.flyPick && !force) return;
    choice = await modal(`<div class="rtitle">FLY ANYWHERE</div><div class="chead" style="justify-content:center">${icon('fly', CH, 60, 2.4)}</div>
      <p class="big">Pay $0.25 and fly to any company tile, or stay here for free.</p>${need(me.balance, 250_000n)}
      <div class="btns center">${me.balance >= 250_000n ? mbtn('pick', 'pick a tile', '#A3CCFF') : mbtn('deposit', 'deposit more', '#FFF07A')}${mbtn('pass', 'stay', CH)}</div>`, '#A3CCFF');
    if (choice === 'pick') { st.flyPick = true; setStatus('Click any company tile to fly there.'); draw(); return; }
  } else if (me.pending === PENDING.RentDebt || me.pending === PENDING.BankDebt) {
    const rent = me.pending === PENDING.RentDebt;
    const mine = st.board.map((x, k) => [x, k] as const).filter(([x]) => same(x.owner, account));
    choice = await modal(`<div class="rtitle">${rent ? 'TOLL DUE' : 'BILL DUE'}</div>
      <p class="big">${rent ? `This tile's toll is ${usd(me.debt)} (it buys you stock)` : `You owe the bank ${usd(me.debt)}`}, but you only have ${usd(me.balance)}.</p>
      <div class="btns center">${me.balance >= me.debt ? mbtn('payDebt', `pay ${usd(me.debt)}`, '#B8F09E') : mbtn('deposit', 'deposit more', '#FFF07A')}</div>
      ${mine.length ? `<p class="dim" style="text-align:center">${rent ? `or give ${esc(nameOf(me.creditor))} one of your tiles:` : 'or sell one of your tiles to the bank (it becomes free for anyone):'}</p>
        <div class="btns center">${mine.map(([x, k]) => mbtn(`settle:${k}`, `${tileName(k)} · ${usd(x.price)}`, '#FFC48C')).join('')}</div>`
        : me.balance < me.debt ? `<div class="btns center">${mbtn('settleNone', 'pay what I have and sit out', '#FF9E9E')}</div>` : ''}`, '#FFC48C', true);
  }
  if (choice === 'close') { setStatus(decideHint()); return; }
  if (choice.startsWith('settle:')) await act(me.pending === PENDING.RentDebt ? 'settleRent' : 'settleBank', +choice.split(':')[1]);
  else await act(choice);
}
function decideHint() {
  const me = st.me;
  if (!me) return '';
  if (me.pending === PENDING.Buy) return `${tileName(me.pendingTile)} is free. Press DECIDE to buy or skip.`;
  if (me.pending === PENDING.Takeover) return 'Press DECIDE to take over or skip.';
  if (me.pending === PENDING.Fly) return 'Fly Anywhere: press DECIDE.';
  return '';
}

async function tileClick(i: number) {
  sfx.chalk();
  st.sel = i;
  drawTiles(); drawSide();
  if (st.flyPick && st.me?.pending === PENDING.Fly) {
    if (!isCompany(i)) { setStatus('Only company tiles. Pick another.'); return; }
    const c = await modal(`<div class="rtitle">FLY HERE?</div>${tileHeader(i)}<div class="btns center">${mbtn('fly', `fly to ${tileName(i)} · $0.25`, '#A3CCFF')}${mbtn('again', 'pick another', CH)}${mbtn('pass', 'stay', CH)}</div>`, '#A3CCFF');
    if (c === 'fly') await act('fly', i);
    else if (c === 'pass') await act('pass');
  }
}

// ------------------------------------------------------------------ onboarding + quick play
async function onboard() {
  const c = await modal(`<div class="rtitle">WELCOME TO</div><div class="title" style="font-size:54px;text-align:center">StocksOver</div>
    <p class="big">One shared board. Every company square holds real (test) stock. Every landing buys you stock. Own tiles and you get a cut of everyone else's: that's how you buy cheaper than market.</p>
    <p class="big">Grab <b>$100 of free test money</b> to start. It goes straight onto your table.</p>
    <div class="btns center">${mbtn('faucet', 'get $100 & join', '#B8F09E')}${mbtn('deposit', 'deposit my own', CH)}</div>`, '#B8F09E');
  if (c === 'faucet' || c === 'deposit') await act(c);
}

async function quickPlayModal(fromChip = false): Promise<boolean> {
  const cur = st.names.get(account!.toLowerCase()) ?? '';
  const p = modal(`<div class="rtitle">⚡ QUICK PLAY</div>
    <p class="big">Sign <b>once</b> and every roll, buy and takeover happens instantly for 24 hours, with no wallet pop-ups.</p>
    <p class="dim" style="text-align:center">A small game key is kept in this browser. It can play moves for you but can never withdraw your money.${CHAIN_ID !== 31337 ? ' It also takes 0.0005 test ETH for gas.' : ''}</p>
    <div class="namefield"><label for="pname">your name on the board</label><input id="pname" maxlength="20" placeholder="e.g. chalkqueen" value="${esc(cur)}"></div>
    <div class="btns center">${mbtn('on', 'turn on quick play', '#FFF07A')}${mbtn('no', fromChip ? 'cancel' : 'no, sign each move', CH)}</div>`, '#FFF07A');
  let name = cur;
  const inp = document.getElementById('pname') as HTMLInputElement | null;
  if (inp) inp.oninput = () => { name = inp.value.trim(); };
  const c = await p;
  if (c !== 'on') { if (!fromChip && c === 'no') sessionStorage.setItem('so.noquick', '1'); return false; }
  try {
    st.busy = true; tick(); setStatus('Confirm Quick Play in your wallet…');
    await startSession(name);
    if (name) st.names.set(account!.toLowerCase(), name);
    sfx.good(); toast('⚡ Quick Play is on. No more wallet pop-ups!');
    setStatus('Quick Play is on. Roll away!');
    return true;
  } catch (e) { setStatus(errText(e)); toast(esc(errText(e)), '#FF8A7A'); sfx.bad(); return false; }
  finally { st.busy = false; await refresh(true).catch(() => {}); }
}

async function quickInfoModal() {
  let name = st.names.get(account!.toLowerCase()) ?? '';
  const p = modal(`<div class="rtitle">⚡ QUICK PLAY IS ON</div><p class="big">Moves are signed by this browser's game key for another ${fmtLeft(session!.expiry - now())}.</p>
    ${CHAIN_ID !== 31337 ? `<p class="dim" style="text-align:center">gas left on the key: ${(Number(st.sessionGas) / 1e18).toFixed(5)} ETH</p>` : ''}
    <div class="namefield"><label for="pname">your name on the board</label><input id="pname" maxlength="20" value="${esc(name)}"></div>
    <div class="btns center">${mbtn('name', 'save name', '#FFF07A')}${mbtn('renew', 'renew 24h + gas', '#B8F09E')}${mbtn('close', 'close', CH)}</div>`, '#FFF07A');
  const inp = document.getElementById('pname') as HTMLInputElement | null;
  if (inp) inp.oninput = () => { name = inp.value.trim(); };
  const c = await p;
  if (c === 'name' && name) await act('setName', undefined, name);
  if (c === 'renew') {
    try { st.busy = true; await startSession(name); toast('⚡ Quick Play renewed'); }
    catch (e) { setStatus(errText(e)); } finally { st.busy = false; await refresh(true); }
  }
}

// ------------------------------------------------------------------ actions
async function act(a: string, arg?: number, text?: string) {
  unlock();
  if (st.busy) return;
  try {
    if (a === 'connect') { await doConnect(); return; }
    if (a === 'roll') {
      if (!account) { await doConnect(); return; }
      const me = st.me;
      if (!me?.joined || me.out) { await onboard(); return; }
      if (me.pending !== PENDING.None) { await maybeDecide(true); return; }
      if (!session && !sessionStorage.getItem('so.noquick')) {
        const on = await quickPlayModal();
        if (!on && !sessionStorage.getItem('so.noquick')) return; // closed the pop-up: don't roll
      }
    }
    st.busy = true; tick();
    switch (a) {
      case 'roll': await doRoll(); break;
      case 'buy': {
        const i = st.me!.pendingTile;
        setStatus('buying…'); await tx.buy();
        sfx.buy(); toast(`You own <b>${tileName(i)}</b>! You get 20% of the stock everyone who lands there buys (40% if you own the whole sector).`, '#B8F09E');
        setStatus(`You own ${tileName(i)}!`); break;
      }
      case 'takeover': {
        const i = st.me!.pendingTile;
        setStatus('taking over…'); await tx.takeover();
        sfx.takeover(); toast(`<b>${tileName(i)}</b> is yours now!`, '#FF9E9E');
        setStatus(`${tileName(i)} is yours now.`); break;
      }
      case 'pass': st.flyPick = false; await tx.pass(); setStatus(''); break;
      case 'fly': {
        st.flyPick = false;
        setStatus(`flying to ${tileName(arg!)}…`);
        const r = await tx.fly(arg!);
        sfx.whoosh();
        await playLogs(r.logs);
        break;
      }
      case 'settleRent': await tx.settleRent(arg!); sfx.pay(); setStatus(`You handed over ${tileName(arg!)}.`); break;
      case 'settleBank': await tx.settleBank(arg!); sfx.pay(); setStatus(`You sold ${tileName(arg!)} to the bank.`); break;
      case 'settleNone': await tx.settleNoTiles(); sfx.bust(); break;
      case 'payDebt': await tx.payDebt(); sfx.pay(); setStatus('Bill paid.'); break;
      case 'setName': if (text) { await tx.setName(text); st.names.set(account!.toLowerCase(), text); } break;
      case 'faucet': {
        if (!account) { st.busy = false; await doConnect(); return; }
        const left = (st.w?.lastClaim ?? 0) + 3600 - now();
        if (st.w?.lastClaim && left > 0) { setStatus(`Free money again in ${fmtLeft(left)}.`); toast(`Faucet again in ${fmtLeft(left)}`, CH); break; }
        setStatus('getting $100 test USDC…'); await tx.faucet();
        sfx.coin(); setTimeout(() => sfx.coin(), 150);
        toast('+$100 on your table!', '#B8F09E'); setStatus('+$100 on your table. Roll!'); break;
      }
      case 'deposit': {
        if (!account) { st.busy = false; await doConnect(); return; }
        st.busy = false;
        if ((st.w?.usdc ?? 0n) === 0n) {
          const c = await modal(`<div class="ptitle">No test USDC in your wallet</div><p class="big">Get $100 of free test money straight onto your table instead?</p><div class="btns center">${mbtn('faucet', 'get $100', '#B8F09E')}${mbtn('close', 'cancel', CH)}</div>`);
          if (c === 'faucet') await act('faucet');
          return;
        }
        const v = await askAmount('Deposit to the table', Math.min(20, Number(st.w?.usdc ?? 0n) / 1e6), st.w?.usdc);
        st.busy = true;
        if (!v) break;
        const amt = parseUnits(String(v), 6);
        if ((st.w?.allowance ?? 0n) < amt) { setStatus('approve test USDC in your wallet…'); await tx.approve(parseUnits('1000000', 6)); }
        setStatus('depositing…'); await tx.deposit(amt);
        sfx.coin(); toast(`Deposited ${usd(amt)}`, '#B8F09E'); setStatus(`Deposited ${usd(amt)}.`); break;
      }
      case 'withdraw': {
        st.busy = false;
        const v = await askAmount('Withdraw to your wallet', Number(st.me?.balance ?? 0n) / 1e6, st.me?.balance);
        st.busy = true;
        if (!v) break;
        setStatus('withdrawing…'); await tx.withdraw(parseUnits(String(v), 6)); sfx.pay(); setStatus('Sent to your wallet.'); break;
      }
    }
  } catch (e) {
    clearInterval(rattleTimer);
    setDice(st.dice, false);
    setStatus(errText(e));
    toast(esc(errText(e)), '#FF8A7A');
    sfx.bad();
  } finally {
    st.busy = false;
    await refresh(true).catch(() => {});
    maybeDecide();
  }
}

async function doConnect() {
  if (wallets.length > 1) {
    const pick = await modal(`<div class="ptitle">Choose a wallet</div><div class="btns col">${wallets.map((w, i) => `<button class="btn chalkbtn small" style="--c:#FFF07A" data-m="${i}">${w.info.icon ? `<img src="${w.info.icon}" alt="" width="20" height="20" style="vertical-align:middle;margin-right:8px">` : ''}${esc(w.info.name)}</button>`).join('')}</div>`);
    if (pick === 'close') return;
    await connect(wallets[+pick].provider);
  } else await connect();
  await loadSession().catch(() => null);
  await refresh(true);
  sfx.good();
  if (!st.me?.joined) await onboard();
  else maybeDecide();
}

async function doRoll() {
  setStatus('rolling…');
  startDice();
  const r = st.me?.rollBlock ? await tx.reveal() : await tx.roll();
  await playLogs(r.logs);
}

/** Replays my transaction's events: dice, pawn hops, Rumor card, wheel spin, rent, bust. */
async function playLogs(logs: any[]) {
  const me = account!.toLowerCase();
  logs.forEach(l => st.myTxs.add(l.transactionHash));
  const mine = logs.filter(l => same(l.args?.player, me) || l.eventName === 'SeasonReset');
  let pos = st.me?.pos ?? 0;
  for (const l of mine) {
    const a = l.args;
    switch (l.eventName) {
      case 'SeasonReset': sfx.bell(); await modal(`<div class="rtitle">NEW SEASON</div><p class="big">It's Monday! Every tile is free again at its starting price. Owners kept their stock.</p><div class="btns center">${mbtn('ok', 'ok', '#FFF07A')}</div>`); break;
      case 'Rolled': {
        st.dice = [Number(a.d1), Number(a.d2)];
        setDice(st.dice, true);
        await sleep(1050);
        setStatus(`You rolled ${a.d1} + ${a.d2}`);
        await hop(me, pos, Number(a.d1) + Number(a.d2), 1);
        pos = Number(a.to);
        break;
      }
      case 'Moved': {
        const to = Number(a.to), from = Number(a.from);
        if (Number(a.reason) === 5) await hop(me, from, (to - from + 32) % 32, 1);
        else if (Number(a.reason) === 6) await hop(me, from, (from - to + 32) % 32, -1);
        else { st.anim.set(me, to); st.sel = to; drawPawns(); drawTiles(); await sleep(450); }
        pos = to;
        break;
      }
      case 'CardDrawn': await sleep(200); await cardModal(Number(a.card), a.value); break;
      case 'WheelSpun': await sleep(200); await wheelModal(Number(a.slot)); break;
      case 'Salary': sfx.coin(); toast(`+${usd(a.amount)} for passing START`, '#B8F09E'); break;
      case 'RollForfeited': toast('That roll expired before it was shown, so it was skipped.', '#FFC48C'); break;
      case 'RentPaid': break;
      case 'TollPaid': { const tk = COMPANIES[companyIndex(Number(a.tile))][0]; sfx.buy(); setStatus(`You bought ${usd(a.paid)} of ${tk}.`); toast(`+${amt(a.toPlayer)} ${tk} for you · <b style="color:${colorOf(a.owner)}">${esc(nameOf(a.owner))}</b> got a ${amt(a.toOwner)} cut`, '#FFC48C'); break; }
      case 'Busted': sfx.bust(); await modal(`<div class="rtitle">OUT OF MONEY</div><p class="big">You couldn't pay, so everything you had went to ${a.to === ZERO ? 'the bank' : esc(nameOf(a.to))}. Deposit again to keep playing.</p><div class="btns center">${mbtn('ok', 'ok', '#FF9E9E')}</div>`, '#FF9E9E'); break;
    }
  }
  st.sel = pos;
  await refresh(true);
  st.anim.delete(me);
  drawPawns();
  const p = st.me;
  if (p?.bonusRoll) setStatus('Double Down: roll again!');
  else if (p?.pending === PENDING.None && !st.status.startsWith('You paid') && !st.status.startsWith('You bought')) setStatus(`You landed on ${tileName(pos)}.`);
}

async function hop(who: string, from: number, steps: number, dir: 1 | -1, quiet = false) {
  for (let s = 1; s <= steps; s++) {
    const at = (from + dir * s + 32) % 32;
    st.anim.set(who, at);
    if (!quiet) { st.sel = at; drawTiles(); sfx.hop(s); }
    drawPawns();
    const el = document.querySelector<HTMLElement>(`[data-p="${who}"]`);
    if (el) { el.classList.remove('hop'); void el.offsetWidth; el.classList.add('hop'); }
    await sleep(quiet ? 130 : 190);
  }
}

// ------------------------------------------------------------------ other players: toasts + moving pawns
const othersQueue: Ev[] = [];
let othersRunning = false;
async function runOthers() {
  if (othersRunning) return;
  othersRunning = true;
  while (othersQueue.length) {
    const e = othersQueue.shift()!;
    if (st.busy) continue; // don't fight my own animation; positions refresh anyway
    const who = String(e.args.player).toLowerCase();
    if (e.eventName === 'Rolled') await hop(who, Number(e.args.from), (Number(e.args.to) - Number(e.args.from) + 32) % 32, 1, true);
    else { st.anim.set(who, Number(e.args.to)); drawPawns(); await sleep(150); }
    st.anim.delete(who);
  }
  othersRunning = false;
  drawPawns();
}

function onNewEvents(evs: Ev[], initial: boolean) {
  if (initial || !account) return;
  for (const e of evs) {
    if (st.myTxs.has(e.transactionHash)) continue;
    const a = e.args;
    if (e.eventName === 'TollPaid' && same(a.owner, account) && !same(a.player, account)) {
      const tk = COMPANIES[companyIndex(Number(a.tile))][0];
      sfx.notify(); toast(`<b style="color:${colorOf(a.player)}">${esc(nameOf(a.player))}</b> landed on your ${tk}: +${amt(a.toOwner)} ${tk} for you, free`, '#B8F09E');
    } else if (e.eventName === 'TakenOver' && same(a.previousOwner, account)) {
      sfx.bad(); toast(`<b style="color:${colorOf(a.player)}">${esc(nameOf(a.player))}</b> took over your ${tileName(Number(a.tile))}! You keep your stock and got ${usd(a.toOwner)}.`, '#FF9E9E');
    } else if (e.eventName === 'TileHandedOver' && same(a.owner, account)) {
      sfx.good(); toast(`<b>${esc(nameOf(a.player))}</b> couldn't pay and handed you ${tileName(Number(a.tile))}!`, '#B8F09E');
    } else if ((e.eventName === 'Rolled' || e.eventName === 'Moved') && !same(a.player, account)) {
      othersQueue.push(e);
    }
  }
  runOthers();
}

// ------------------------------------------------------------------ data
async function refresh(force = false) {
  if (!DEP) { draw(); return; }
  if (st.busy && !force) return;
  const [board, players, g, block] = await Promise.all([readBoard(), readPlayers(), readGlobals(), pub.getBlockNumber()]);
  st.board = board; st.players = players; st.g = g;
  const names = await readNames(players.map(p => p.addr)).catch(() => [] as string[]);
  players.forEach((p, i) => { if (names[i]) st.names.set(p.addr.toLowerCase(), names[i]); });
  st.me = account ? players.find(x => same(x.addr, account))?.p ?? null : null;
  if (account) {
    st.w = await readWallet(account);
    if (force || Date.now() - st.stocksAt > 8000) { st.stocksAt = Date.now(); st.stocks = await readStockBalances(account).catch(() => st.stocks); }
    if (session) st.sessionGas = await sessionGasLeft();
  }
  const initial = st.lastBlock === 0n;
  const from = st.lastBlock ? st.lastBlock + 1n : (block > 4000n ? block - 4000n : 0n);
  const start = BigInt(DEP.deployBlock) > from ? BigInt(DEP.deployBlock) : from;
  if (block >= start) {
    const evs = ((await recentEvents(start).catch(() => [])) as Ev[]).filter(e => {
      const k = `${e.transactionHash}:${e.logIndex}`;
      if (st.seen.has(k)) return false;
      st.seen.add(k);
      return true;
    });
    st.events.push(...evs);
    st.events = st.events.slice(-60);
    onNewEvents(evs, initial);
  }
  st.lastBlock = block;
  if (!st.busy || force) draw();
}

// ------------------------------------------------------------------ US gate + boot
async function gate(): Promise<boolean> {
  let country = '';
  try { country = (await (await fetch('/api/geo')).json()).country ?? ''; } catch { /* local dev */ }
  const block = (msg: string) => {
    $('modal').classList.add('on');
    $('modal').innerHTML = `<div class="mbox" style="--c:#FF9E9E"><div class="cb"></div><div class="ci"><div class="ptitle">Not available</div><p class="big">${msg}</p></div></div>`;
  };
  if (country === 'US') { block('StocksOver is not available to people in the United States.'); return false; }
  if (localStorage.getItem('so.notUS') === '1') return true;
  const r = await modal(`<div class="rtitle">BEFORE YOU PLAY</div>
    <p class="big">StocksOver is a testnet game on ${CHAIN.name}. It is not available to US persons or people located in the United States.</p>
    <div class="btns center">${mbtn('yes', "I'm not a US person", '#B8F09E')}${mbtn('no', 'I am in the US', '#FF9E9E')}</div>`, CH, true);
  if (r !== 'yes') { block('Sorry! StocksOver is not available in the United States.'); return false; }
  localStorage.setItem('so.notUS', '1');
  return true;
}

function fit() {
  const el = $('stage');
  const hdr = (document.querySelector('.top') as HTMLElement)?.offsetHeight ?? 54;
  // Tall/narrow screens (phones, portrait tablets): board on top, players below, sized to the width.
  const portrait = innerWidth < 900 || innerHeight > innerWidth * 1.15;
  el.classList.toggle('portrait', portrait);
  document.body.classList.toggle('narrow', innerWidth < 760);
  const W = portrait ? 920 : 1320, H = portrait ? 1560 : 960;
  const sc = portrait ? Math.min(1, (innerWidth - 8) / W) : Math.max(0.3, Math.min(1, (innerWidth - 16) / W, (innerHeight - hdr - 12) / H));
  el.style.transform = `scale(${sc})`;
  el.style.marginBottom = `${H * sc - H + 8}px`;
  el.style.marginLeft = `${Math.max(0, (innerWidth - W * sc) / 2)}px`;
  (document.getElementById('toasts') as HTMLElement).style.top = `${hdr + 8}px`;
}
addEventListener('resize', fit);

async function boot() {
  buildStage();
  fit();
  draw();
  if (!(await gate())) return;
  unlock();
  if (localStorage.getItem('so.connected') === '1') {
    await sleep(300);
    try {
      const p = wallets[0]?.provider ?? (window as any).ethereum;
      const accs = p ? await p.request({ method: 'eth_accounts' }) : [];
      if (accs.length) { await connect(p); await loadSession().catch(() => null); }
    } catch { /* stay signed out */ }
  }
  await refresh(true).catch(e => setStatus(errText(e)));
  maybeDecide();
  setInterval(() => refresh().then(() => maybeDecide()).catch(() => {}), 2500);
}
boot();
if (import.meta.env.DEV) (window as any).__so = { cardModal, wheelModal, modal, startDice, setDice, toast, sfx };
