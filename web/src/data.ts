// Board data and chalk art, ported from the chosen design (stock-board-designs/board.html).
export const NOISE = (o: number, f: number) =>`url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='${f}' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${o} 0'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23n)'/%3E%3C/svg%3E")`;
export const IC: Record<string, string> = {
popcorn:'<path d="M12 17l3 19h10l3-19z M16 17l1 19 M20 17v19 M24 17l-1 19"/><circle cx="14" cy="14" r="3.2"/><circle cx="20" cy="12" r="3.8"/><circle cx="26" cy="14" r="3.2"/><circle cx="17" cy="8.5" r="2.6"/><circle cx="23.5" cy="8.5" r="2.6"/>',
plane:'<path d="M5 23l13-2 7-12h3l-2 12 7-1 3-4h2l-1 6 1 6h-2l-3-4-7-1 2 12h-3l-7-12-13-2z"/>',
bank:'<path d="M6 34h28 M8 31h24 M10 18v13 M16 18v13 M24 18v13 M30 18v13 M6 18h28L20 7z"/><circle cx="20" cy="13.5" r="1.6"/>',
tv:'<path d="M4 14h21v15H4z M9 14l5-5 5 5 M10 29v4 M19 29v4"/><path d="M29 15h6v19h-6z M29 19h6 M30 15v-2h4v2"/>',
rocket:'<path d="M20 4c6 5 7 14 5 22h-10c-2-8-1-17 5-22z M15 24l-5 7h6 M25 24l5 7h-6 M18 29l2 7 2-7"/><circle cx="20" cy="15" r="3"/>',
box:'<path d="M6 16l14-7 14 7v18H6z M6 16h28 M13 34V23h14v11 M13 27h14 M13 31h14"/>',
phone:'<path d="M13 5h14a2 2 0 0 1 2 2v26a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M17 8h6 M18.5 31.5h3"/>',
tower:'<path d="M14 35V10l6-5 6 5v25 M8 35V19h6 M26 23h6v12 M4 35h32 M17 14h2M21 14h2M17 19h2M21 19h2M17 24h2M21 24h2M17 29h2M21 29h2 M10 23h2M10 27h2M28 27h2M28 31h2"/>',
bell:'<path d="M20 5v4 M12 28c0-11 3-18 8-18s8 7 8 18z M8 28h24 M17.5 31a2.5 2.5 0 0 0 5 0"/>',
halt:'<path d="M5 15h30v9H5z M11 15l5 9 M20 15l5 9 M29 15l5 9 M8 24v11 M32 24v11 M5 35h8 M27 35h8"/>',
moon:'<path d="M25 7a12 12 0 1 0 9 18A10 10 0 0 1 25 7z M10 7l1.2 2.6 2.6 1.2-2.6 1.2L10 14.6l-1.2-2.6-2.6-1.2 2.6-1.2z M15 27l.8 1.6 1.6.8-1.6.8-.8 1.6-.8-1.6-1.6-.8 1.6-.8z"/>',
siren:'<path d="M12 28a8 8 0 0 1 16 0z M8 28h24v5H8z M20 10v5 M9 14l3.5 3.5 M31 14l-3.5 3.5 M5 23h4 M31 23h4"/>',
rumor:'<path d="M5 8h30v18H19l-8 7v-7H5z M11 14h18 M11 19h11"/>',
coins:'<ellipse cx="20" cy="28" rx="10" ry="4"/><path d="M10 28v4a10 4 0 0 0 20 0v-4"/><ellipse cx="20" cy="17" rx="8" ry="3.2"/><path d="M12 17v4a8 3.2 0 0 0 16 0v-4"/><path d="M20 6v6 M17.5 8.5h5"/>',
wheel:'<circle cx="20" cy="20" r="14"/><path d="M20 6v28 M6 20h28 M10 10l20 20 M30 10L10 30"/><circle cx="20" cy="20" r="3"/><path d="M20 1l-3 4h6z"/>',
jackpot:'<path d="M7 18h26l-3 16H10z M7 18c0-4 4-6 13-6s13 2 13 6"/><ellipse cx="14" cy="10" rx="4" ry="1.8"/><ellipse cx="22" cy="7" rx="4" ry="1.8"/><ellipse cx="28" cy="11" rx="3.5" ry="1.6"/><path d="M17 25h6 M20 22v6"/>',
fly:'<path d="M4 19L36 6 27 34 19 24z M19 24l17-18 M19 24v9l4-5"/>',
audit:'<circle cx="17" cy="17" r="9"/><path d="M23.5 23.5L34 34 M13 17h8 M17 13v8"/>'};
export const CH = '#F3F0E6';
export const BOARD_BG = `radial-gradient(ellipse at 30% 30%,#ffffff12,transparent 40%),radial-gradient(ellipse at 75% 70%,#ffffff0d,transparent 35%),${NOISE(0.25, 0.7)},#26352D`;
export const COLS = ['#F7A8C8', '#FFC48C', '#FFF07A', '#B8F09E', '#8FE3D6', '#A3CCFF', '#D2B8FF', '#FF9E9E'];
/** Sectors: own all 3 companies of a sector and your cut of every toll there doubles (20% -> 40%). */
export const GROUPS = ['Meme', 'Travel', 'Fintech', 'Entertainment', 'Frontier Tech', 'Everyday Giants', 'Hardware', 'Blue Chips'];
export const GROUP_ICON = ['popcorn', 'plane', 'bank', 'tv', 'rocket', 'box', 'phone', 'tower'];
/** ticker, company, USD price of one share on Base (2026-12-09) */
export const COMPANIES: [string, string, number][] = [['AMC','AMC Entertainment',3.28],['HIMS','Hims & Hers',14.09],['GME','GameStop',23.94],['AAL','American Airlines',11.58],['RIVN','Rivian',11.92],['UBER','Uber',61.30],['SOFI','SoFi',13.09],['PYPL','PayPal',57.29],['HOOD','Robinhood',70.68],['SONY','Sony',26.37],['NFLX','Netflix',59.15],['KO','Coca-Cola',97.35],['ANT','Anthropic',115.23],['NVDA','NVIDIA',131.21],['SPCX','SpaceX',133.58],['AMZN','Amazon',258.49],['GOOGL','Alphabet',283.43],['MCD',"McDonald's",284.57],['AAPL','Apple',353.08],['TSLA','Tesla',357.59],['AMD','AMD',413.24],['MSFT','Microsoft',464.32],['META','Meta',657.02],['LLY','Eli Lilly',1422.63]];
export const SPECIAL: Record<number, {t: string; sub: string; ic: string; rule: string}> = {
  0: { t: 'START', sub: 'collect $0.50', ic: 'bell', rule: 'Everyone starts here. Collect $0.50 from the bank every time you pass or land on it.' },
  8: { t: 'MARKET WHEEL', sub: 'spin: +$1 to −$1', ic: 'wheel', rule: 'Spin the Market Wheel: +$1, +$0.50, +$0.25, $0, −$0.25, −$0.50 or −$1, paid instantly between you and the bank.' },
  16: { t: 'SAFE / REST', sub: 'nothing happens', ic: 'moon', rule: 'A safe square. Nothing happens, nothing to pay.' },
  24: { t: 'FLY ANYWHERE', sub: 'pay $0.25 or stay', ic: 'fly', rule: 'Pay $0.25 and fly to any company tile, or stay and do nothing. No flying to corners or Rumor squares.' },
};
for (const r of [4, 12, 20, 28]) SPECIAL[r] = { t: 'RUMOR', sub: 'draw a card', ic: 'rumor', rule: 'Draw a Rumor card: Hot Tip, SEC Fine, Surprise Dividend, Upkeep Bill, Opening Bell, Bull Market, Bear Market or Double Down.' };

export const CARDS = [
  { t: 'Hot Tip', d: (v: string) => `The bank pays you ${v}.` },
  { t: 'SEC Fine', d: (v: string) => `You pay the bank ${v}.` },
  { t: 'Surprise Dividend', d: (v: string) => `The bank pays you $0.10 for every tile you own: ${v}.` },
  { t: 'Upkeep Bill', d: (v: string) => `You pay the bank $0.10 for every tile you own: ${v}.` },
  { t: 'Opening Bell', d: () => 'Go straight to START and collect $0.50.' },
  { t: 'Bull Market', d: (v: string) => `Move forward ${v} squares.` },
  { t: 'Bear Market', d: (v: string) => `Move back ${v} squares.` },
  { t: 'Double Down', d: () => 'Roll again right now, no waiting.' },
];
export const WHEEL = [1, 0.5, 0.25, 0, -0.25, -0.5, -1];

/** grid [row, col] of square i on the 9x9 ring; 0 = bottom-right, clockwise */
export const rc = (i: number): [number, number] => i === 0 ? [9, 9] : i < 8 ? [9, 9 - i] : i === 8 ? [9, 1] : i < 16 ? [9 - (i - 8), 1] : i === 16 ? [1, 1] : i < 24 ? [1, 1 + (i - 16)] : i === 24 ? [1, 9] : [1 + (i - 24), 9];
export const isCompany = (i: number) => i % 8 !== 0 && i % 8 !== 4;
/** company index 0..23 for a company square */
export const companyIndex = (i: number) => { let k = 0; for (let j = 0; j < i; j++) if (isCompany(j)) k++; return k; };

export const icon = (name: string, col: string, sz: number, sw: number, extra = '') =>
  `<svg viewBox="0 0 40 40" width="${sz}" height="${sz}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="${extra}">${IC[name]}</svg>`;
