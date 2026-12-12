// Wallet + contract access. Testnet only: Base Sepolia (84532) or a local anvil chain (31337).
import {
  createPublicClient, createWalletClient, custom, http, parseEventLogs, type Address, type Hash, type EIP1193Provider,
} from 'viem';
import { baseSepolia, foundry } from 'viem/chains';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { parseEther, type Hex } from 'viem';
import { ABIS } from './generated/abis';
import { DEPLOYMENTS } from './generated/deployments';

export const CHAIN_ID = Number(import.meta.env.VITE_CHAIN_ID ?? 84532);
export const CHAIN = CHAIN_ID === 31337 ? foundry : baseSepolia;
const RPC = import.meta.env.VITE_RPC_URL || (CHAIN_ID === 31337 ? 'http://127.0.0.1:8545' : 'https://sepolia.base.org');
export const DEP = DEPLOYMENTS[String(CHAIN_ID)];
export const EXPLORER = CHAIN_ID === 31337 ? '' : 'https://sepolia.basescan.org';

export const pub = createPublicClient({ chain: CHAIN, transport: http(RPC), pollingInterval: 1000 });

export type Tile = { stock: Address; basePrice: bigint; price: bigint; owner: Address; stockAmount: bigint };
export type Player = {
  joined: boolean; out: boolean; bonusRoll: boolean; pos: number; pending: number; pendingTile: number;
  lastRoll: number; tilesOwned: number; balance: bigint; debt: bigint; creditor: Address;
  rollBlock: bigint; rollDay: number; rollsToday: number; netIn: bigint; stockValue: bigint;
};
export const DAILY_ROLLS = 30;
/** Rolls left today (the contract refills them every UTC day). */
export const rollsLeft = (p: Player | null | undefined) =>
  !p ? DAILY_ROLLS : p.rollDay !== Math.floor(Date.now() / 86_400_000) ? DAILY_ROLLS : DAILY_ROLLS - p.rollsToday;
export const PENDING = { None: 0, Buy: 1, Takeover: 2, Fly: 3, RentDebt: 4, BankDebt: 5 } as const;
export const ZERO = '0x0000000000000000000000000000000000000000';

// ------------------------------------------------------------------ wallet discovery (EIP-6963)
type Info = { uuid: string; name: string; icon: string; rdns: string };
export const wallets: { info: Info; provider: EIP1193Provider }[] = [];
window.addEventListener('eip6963:announceProvider', (e: any) => {
  if (!wallets.find(w => w.info.uuid === e.detail.info.uuid)) wallets.push(e.detail);
});
window.dispatchEvent(new Event('eip6963:requestProvider'));

let provider: EIP1193Provider | null = null;
export let account: Address | null = null;
let wallet: ReturnType<typeof createWalletClient> | null = null;

export async function connect(p?: EIP1193Provider): Promise<Address> {
  provider = p ?? wallets[0]?.provider ?? (window as any).ethereum ?? null;
  if (!provider) throw new Error('No wallet found. Install Coinbase Wallet or MetaMask.');
  const accs = (await provider.request({ method: 'eth_requestAccounts' })) as Address[];
  account = accs[0];
  wallet = createWalletClient({ account, chain: CHAIN, transport: custom(provider) });
  await ensureChain();
  // Local test chain only: give the connected wallet free test ETH for gas.
  if (CHAIN_ID === 31337) await pub.request({ method: 'anvil_setBalance' as any, params: [account, '0x56BC75E2D63100000'] as any }).catch(() => {});
  provider.on?.('accountsChanged', (a: any) => { account = a[0] ?? null; location.reload(); });
  provider.on?.('chainChanged', () => location.reload());
  localStorage.setItem('so.connected', '1');
  return account;
}

async function ensureChain() {
  const id = Number(await provider!.request({ method: 'eth_chainId' }));
  if (id === CHAIN.id) return;
  const hex = ('0x' + CHAIN.id.toString(16)) as `0x${string}`;
  try {
    await provider!.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
  } catch (e: any) {
    if (e?.code !== 4902 && e?.cause?.code !== 4902) throw e;
    await provider!.request({
      method: 'wallet_addEthereumChain',
      params: [{ chainId: hex, chainName: CHAIN.name, rpcUrls: [RPC], nativeCurrency: CHAIN.nativeCurrency, blockExplorerUrls: EXPLORER ? [EXPLORER] : undefined }],
    });
  }
}

export function disconnect() {
  localStorage.removeItem('so.connected');
  account = null;
  wallet = null;
  session = null;
  sessionWallet = null;
}

// ------------------------------------------------------------------ reads
const game = { address: DEP?.game, abi: ABIS.game } as const;

export async function readBoard(): Promise<Tile[]> {
  return (await pub.readContract({ ...game, functionName: 'getBoard' })) as unknown as Tile[];
}

export async function readPlayers(): Promise<{ addr: Address; p: Player }[]> {
  const [addrs, ps] = (await pub.readContract({ ...game, functionName: 'getPlayers', args: [0n, 200n] })) as unknown as [Address[], Player[]];
  return addrs.map((a, i) => ({ addr: a, p: ps[i] }));
}

export async function readGlobals() {
  const [bank, cooldown, seasonEnd, season] = await Promise.all(
    (['bank', 'rollCooldown', 'seasonEnd', 'season'] as const).map(f => pub.readContract({ ...game, functionName: f }) as Promise<bigint>),
  );
  return { bank, cooldown: Number(cooldown), seasonEnd: Number(seasonEnd), season: Number(season) };
}

export async function readWallet(a: Address) {
  const [usdc, allowance, eth, lastClaim] = await Promise.all([
    pub.readContract({ address: DEP.usdc, abi: ABIS.erc20, functionName: 'balanceOf', args: [a] }) as Promise<bigint>,
    pub.readContract({ address: DEP.usdc, abi: ABIS.erc20, functionName: 'allowance', args: [a, DEP.game] }) as Promise<bigint>,
    pub.getBalance({ address: a }),
    pub.readContract({ address: DEP.faucet, abi: ABIS.faucet, functionName: 'lastClaim', args: [a] }) as Promise<bigint>,
  ]);
  return { usdc, allowance, eth, lastClaim: Number(lastClaim) };
}

/** balanceOf for a test stock token held directly in the wallet (after a Monday reset) */
export async function readStockBalances(a: Address): Promise<bigint[]> {
  return Promise.all(DEP.stocks.map(s => pub.readContract({ address: s, abi: ABIS.erc20, functionName: 'balanceOf', args: [a] }) as Promise<bigint>));
}

export async function readNames(addrs: Address[]): Promise<string[]> {
  if (!addrs.length) return [];
  return (await pub.readContract({ ...game, functionName: 'getNames', args: [addrs] })) as string[];
}

// ------------------------------------------------------------------ quick play (session key)
// A throwaway key kept in this browser. The contract lets it play moves for you, never withdraw.
export let session: null | { account: ReturnType<typeof privateKeyToAccount>; expiry: number } = null;
let sessionWallet: ReturnType<typeof createWalletClient> | null = null;
const skey = () => `so.sk.${CHAIN_ID}.${account!.toLowerCase()}`;
export const SESSION_GAS = CHAIN_ID === 31337 ? 0n : parseEther('0.00015');

export async function loadSession() {
  session = null; sessionWallet = null;
  if (!account || !DEP) return null;
  const k = localStorage.getItem(skey()) as Hex | null;
  if (!k) return null;
  const acc = privateKeyToAccount(k);
  const [player, expiry] = (await pub.readContract({ ...game, functionName: 'sessions', args: [acc.address] })) as [Address, bigint];
  if (player.toLowerCase() !== account.toLowerCase() || Number(expiry) < Date.now() / 1000 + 60) return null;
  session = { account: acc, expiry: Number(expiry) };
  sessionWallet = createWalletClient({ account: acc, chain: CHAIN, transport: http(RPC) });
  return session;
}

export async function startSession(name: string, hours = 24) {
  let k = localStorage.getItem(skey()) as Hex | null;
  if (!k) { k = generatePrivateKey(); localStorage.setItem(skey(), k); }
  const acc = privateKeyToAccount(k);
  const expiry = BigInt(Math.floor(Date.now() / 1000) + hours * 3600);
  await send(DEP.game, ABIS.game, 'startSession', [acc.address, expiry, name.slice(0, 20)], SESSION_GAS, false);
  if (CHAIN_ID === 31337) await pub.request({ method: 'anvil_setBalance' as any, params: [acc.address, '0x56BC75E2D63100000'] as any }).catch(() => {});
  return loadSession();
}

export async function endSession() {
  await send(DEP.game, ABIS.game, 'endSession', [], 0n, false);
  session = null; sessionWallet = null;
}

export async function sessionGasLeft(): Promise<bigint> {
  return session ? pub.getBalance({ address: session.account.address }) : 0n;
}

// ------------------------------------------------------------------ writes
/** New players have no test ETH for gas: ask the hosted drip for a tiny top-up (testnet only). */
async function ensureGas(value: bigint) {
  if (CHAIN_ID === 31337 || !account) return;
  const need = value + parseEther('0.00003');
  if ((await pub.getBalance({ address: account })) >= need) return;
  const r = await fetch('/api/drip', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: account }) })
    .then(r => r.json()).catch(() => ({ error: 'gas helper unreachable' }));
  if (r?.error) throw new Error(`No ETH for gas (${r.error}). Please try again in a minute.`);
  for (let i = 0; i < 10 && (await pub.getBalance({ address: account })) < need; i++) await new Promise(res => setTimeout(res, 1000));
}

async function send(address: Address, abi: any, functionName: string, args: any[] = [], value = 0n, quick = true) {
  if (!wallet || !account) throw new Error('Connect your wallet first.');
  // Game moves go through the Quick Play key when it is on: no wallet pop-up.
  const useSession = quick && session && sessionWallet && session.expiry > Date.now() / 1000 + 10;
  const from: any = useSession ? session!.account : account;
  const client: any = useSession ? sessionWallet : wallet;
  if (!useSession) { await ensureChain(); await ensureGas(value); }
  // Simulate against the pending block (the latest block's clock can lag behind the roll cooldown).
  const { request } = await pub.simulateContract({ address, abi, functionName, args, account: from, value, blockTag: 'pending' } as any);
  // Dice and cards are random per block, so the real path can cost more gas than the estimate: add headroom.
  const est = await pub.estimateGas({ ...(request as any), account: from, blockTag: 'pending' } as any).catch(() => 300_000n);
  const gas = (est * 3n) / 2n + 250_000n;
  const hash: Hash = await client.writeContract({ ...(request as any), gas });
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error('Transaction failed');
  return { hash, logs: parseEventLogs({ abi: ABIS.game, logs: receipt.logs }) as any[] };
}

export const tx = {
  /** Fair dice: commit, then reveal from the next block (the result depends on a block hash nobody knew). */
  roll: async () => {
    const c = await send(DEP.game, ABIS.game, 'roll');
    return { hash: c.hash, logs: [...c.logs, ...(await tx.reveal()).logs] };
  },
  reveal: async () => {
    const startBlock = await pub.getBlockNumber();
    for (let i = 0; i < 6; i++) {
      try { return await send(DEP.game, ABIS.game, 'reveal', [account]); }
      catch (e: any) { if (!/wait a block/.test(e?.cause?.reason || e?.shortMessage || e?.message || '')) throw e; }
      while ((await pub.getBlockNumber()) <= startBlock) await new Promise(r => setTimeout(r, 400));
    }
    return send(DEP.game, ABIS.game, 'reveal', [account]);
  },
  buy: () => send(DEP.game, ABIS.game, 'buy'),
  takeover: () => send(DEP.game, ABIS.game, 'takeover'),
  pass: () => send(DEP.game, ABIS.game, 'pass'),
  fly: (sq: number) => send(DEP.game, ABIS.game, 'fly', [sq]),
  settleRent: (sq: number) => send(DEP.game, ABIS.game, 'settleRentWithTile', [sq]),
  settleBank: (sq: number) => send(DEP.game, ABIS.game, 'settleBankDebtWithTile', [sq]),
  settleNoTiles: () => send(DEP.game, ABIS.game, 'settleWithoutTiles'),
  payDebt: () => send(DEP.game, ABIS.game, 'payDebt'),
  deposit: (amt: bigint) => send(DEP.game, ABIS.game, 'deposit', [amt], 0n, false),
  withdraw: (amt: bigint) => send(DEP.game, ABIS.game, 'withdraw', [amt], 0n, false),
  approve: (amt: bigint) => send(DEP.usdc, ABIS.erc20, 'approve', [DEP.game, amt], 0n, false),
  faucet: () => send(DEP.faucet, ABIS.faucet, 'claimAndDeposit', [DEP.game], 0n, false),
  faucetToWallet: () => send(DEP.faucet, ABIS.faucet, 'claim', [], 0n, false),
  setName: (n: string) => send(DEP.game, ABIS.game, 'setName', [n.slice(0, 20)]),
  resetSeason: () => send(DEP.game, ABIS.game, 'resetSeason'),
};

// ------------------------------------------------------------------ activity feed
/** Game events from `fromBlock` to `toBlock`. Public RPCs cap eth_getLogs at 200 blocks, so ask in chunks. */
export async function recentEvents(fromBlock: bigint, toBlock: bigint) {
  const STEP = CHAIN_ID === 31337 ? 100_000n : 199n;
  const ranges: [bigint, bigint][] = [];
  for (let a = fromBlock; a <= toBlock; a += STEP + 1n) ranges.push([a, a + STEP < toBlock ? a + STEP : toBlock]);
  const out: any[] = [];
  for (let i = 0; i < ranges.length; i += 4) {
    const parts = await Promise.all(ranges.slice(i, i + 4).map(([a, b]) => pub.getContractEvents({ ...game, fromBlock: a, toBlock: b })));
    for (const p of parts) out.push(...p);
  }
  return out;
}

/** Friendly message from a viem error */
export function errText(e: any): string {
  const m = e?.shortMessage || e?.message || String(e);
  const reason = e?.cause?.reason || e?.cause?.data?.args?.[0];
  if (/User rejected|denied/i.test(m)) return 'You cancelled it in your wallet.';
  if (reason === 'owner changed') return 'Someone else took that tile first.';
  if (/insufficient funds|exceeds the balance/i.test(m)) return 'Out of gas money. Add a little ETH (or restart Quick Play).';
  if (reason === 'cooldown') return 'Wait a moment before rolling again.';
  if (reason === 'no rolls left today') return 'No rolls left today. They refill at midnight UTC.';
  if (reason === 'roll in progress') return 'Finish your roll first.';
  if (reason) return reason;
  return m.split('\n')[0].slice(0, 160);
}
