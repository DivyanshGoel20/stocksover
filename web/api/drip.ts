// Vercel function: sends a tiny amount of Base Sepolia test ETH to new players so they can pay gas.
// Uses a throwaway testnet-only wallet (DRIP_KEY). Only tops up wallets that are nearly empty.
import { createPublicClient, createWalletClient, http, isAddress, parseEther, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

const AMOUNT = parseEther('0.0003');
const LOW = parseEther('0.00005');

export async function POST(request: Request) {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  try {
    if ((request.headers.get('x-vercel-ip-country') ?? '') === 'US') return json({ error: 'not available in your region' }, 403);
    const key = process.env.DRIP_KEY as Hex | undefined;
    if (!key) return json({ error: 'drip not configured' }, 503);
    const { address } = (await request.json()) as { address?: string };
    if (!address || !isAddress(address)) return json({ error: 'bad address' }, 400);
    const transport = http(process.env.RPC_URL || 'https://sepolia.base.org');
    const pub = createPublicClient({ chain: baseSepolia, transport });
    const bal = await pub.getBalance({ address });
    if (bal >= LOW) return json({ ok: true, skipped: true });
    const wallet = createWalletClient({ account: privateKeyToAccount(key), chain: baseSepolia, transport });
    const hash = await wallet.sendTransaction({ to: address, value: AMOUNT });
    await pub.waitForTransactionReceipt({ hash });
    return json({ ok: true, hash });
  } catch (e: any) {
    return json({ error: String(e?.shortMessage || e?.message || e).slice(0, 200) }, 500);
  }
}
