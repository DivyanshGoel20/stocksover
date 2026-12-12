// Bot players that keep the shared board busy (local testing and the demo video).
//   Local:   CHAIN_ID=31337 node scripts/bots.mjs
//   Sepolia: CHAIN_ID=84532 BOT_KEYS=0xkey1,0xkey2 RPC_URL=... node scripts/bots.mjs   (each bot needs a little ETH)
// Options: ROUNDS (default: forever), PACE (avg seconds between turns), BOTS (how many anvil dev keys to use locally, default 3)
import fs from 'node:fs';
import { createPublicClient, createWalletClient, http, parseEventLogs } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia, foundry } from 'viem/chains';

const CHAIN_ID = Number(process.env.CHAIN_ID ?? 31337);
const chain = CHAIN_ID === 31337 ? foundry : baseSepolia;
const RPC = process.env.RPC_URL || (CHAIN_ID === 31337 ? 'http://127.0.0.1:8545' : 'https://sepolia.base.org');
const dep = JSON.parse(fs.readFileSync(new URL(`../../contracts/deployments/${CHAIN_ID}.json`, import.meta.url)));
const abi = n => JSON.parse(fs.readFileSync(new URL(`../../contracts/out/${n}.sol/${n}.json`, import.meta.url))).abi;
const GAME = abi('StocksOver'), ERC20 = abi('MockERC20'), FAUCET = abi('TestUSDCFaucet');

// anvil dev keys #2..#9 (public, well-known test keys; never hold real funds)
const ANVIL = [
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
  '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6',
  '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a',
  '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba',
  '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e',
];
const keys = process.env.BOT_KEYS ? process.env.BOT_KEYS.split(',') : ANVIL.slice(0, Number(process.env.BOTS ?? 3));
const pub = createPublicClient({ chain, transport: http(RPC) });
const ROUNDS = Number(process.env.ROUNDS ?? Infinity);
const PACE = Number(process.env.PACE ?? 0); // average seconds between a bot's turns (0 = fast)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isCompany = i => i % 8 !== 0 && i % 8 !== 4;

async function bot(key, n) {
  const account = privateKeyToAccount(key);
  const w = createWalletClient({ account, chain, transport: http(RPC) });
  const tag = `bot${n} ${account.address.slice(0, 6)}`;
  const send = async (address, a, functionName, args = []) => {
    const { request } = await pub.simulateContract({ address, abi: a, functionName, args, account, blockTag: 'pending' });
    const hash = await w.writeContract({ ...request, gas: 1_500_000n });
    const r = await pub.waitForTransactionReceipt({ hash });
    return parseEventLogs({ abi: GAME, logs: r.logs });
  };
  const read = (f, args = []) => pub.readContract({ address: dep.game, abi: GAME, functionName: f, args });
  for (let round = 0; round < ROUNDS; round++) {
    try {
      const p = await read('getPlayer', [account.address]);
      if (!p.joined || p.out) {
        const bal = await pub.readContract({ address: dep.usdc, abi: ERC20, functionName: 'balanceOf', args: [account.address] });
        if (bal < 30_000_000n) await send(dep.faucet, FAUCET, 'claim');
        await send(dep.usdc, ERC20, 'approve', [dep.game, 2n ** 255n]);
        await send(dep.game, GAME, 'deposit', [30_000_000n]);
        const NAMES = ['chalkqueen', 'bullrunner', 'memelord', 'diamondhands', 'tendies', 'bagholder', 'stonkwizard', 'rentlord'];
        await send(dep.game, GAME, 'setName', [NAMES[(n - 1) % NAMES.length]]).catch(() => {});
        console.log(tag, 'deposited $30');
        continue;
      }
      const tile = p.pending ? await read('getTile', [p.pendingTile]) : null;
      if (p.pending === 1) {
        if (p.balance >= tile.price && Math.random() < 0.75) { await send(dep.game, GAME, 'buy'); console.log(tag, 'bought', p.pendingTile); }
        else await send(dep.game, GAME, 'pass');
      } else if (p.pending === 2) {
        if (p.balance >= (tile.price * 12n) / 10n && Math.random() < 0.35) { await send(dep.game, GAME, 'takeover'); console.log(tag, 'took over', p.pendingTile); }
        else await send(dep.game, GAME, 'pass');
      } else if (p.pending === 3) {
        if (Math.random() < 0.6) { let t; do t = Math.floor(Math.random() * 32); while (!isCompany(t)); await send(dep.game, GAME, 'fly', [t]); console.log(tag, 'flew to', t); }
        else await send(dep.game, GAME, 'pass');
      } else if (p.pending === 4 || p.pending === 5) {
        const board = await read('getBoard');
        const mine = board.map((t, i) => [t, i]).filter(([t]) => t.owner.toLowerCase() === account.address.toLowerCase());
        if (!mine.length) await send(dep.game, GAME, 'settleWithoutTiles');
        else await send(dep.game, GAME, p.pending === 4 ? 'settleRentWithTile' : 'settleBankDebtWithTile', [mine[0][1]]);
        console.log(tag, 'settled a debt');
      } else {
        const cd = Number(await read('rollCooldown'));
        const now = Number((await pub.getBlock({ blockTag: 'latest' })).timestamp);
        const wait = Number(p.lastRoll) + cd - now;
        if (wait > 0 && !p.bonusRoll) { await sleep(wait * 1000 + 300); continue; }
        if (!p.rollBlock) {
          if (!p.bonusRoll && Number(await read('rollsLeft', [account.address])) === 0) { console.log(tag, 'out of rolls today'); await sleep(60_000); continue; }
          await send(dep.game, GAME, 'roll');
        }
        let logs;
        for (;;) { try { logs = await send(dep.game, GAME, 'reveal', [account.address]); break; } catch (e) { if (!/wait a block/.test(e.shortMessage || e.message)) throw e; await sleep(800); } }
        const r = logs.find(l => l.eventName === 'Rolled');
        if (!r) { console.log(tag, 'roll forfeited'); continue; }
        const extra = logs.filter(l => ['CardDrawn', 'WheelSpun', 'RentPaid', 'Busted'].includes(l.eventName)).map(l => l.eventName).join(',');
        console.log(tag, `rolled ${r.args.d1}+${r.args.d2} -> ${r.args.to}`, extra);
      }
    } catch (e) {
      console.log(tag, 'error:', (e.shortMessage || e.message).split('\n')[0]);
      await sleep(2000);
    }
    await sleep(PACE ? PACE * 1000 * (0.5 + Math.random()) : 1500 + Math.random() * 3500);
  }
}

console.log(`${keys.length} bots on chain ${CHAIN_ID}, game ${dep.game}`);
await Promise.all(keys.map((k, i) => sleep(i * 900).then(() => bot(k.trim(), i + 1))));
