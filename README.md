# StocksOver

**Buy it, rent it, take it over.** One shared chalkboard board on Base where every company square is backed by a real stock token. Everyone rolls on the same board, whenever they like.

Built for Base's *Stocks Maxxing* builder quest (Meme & Community Economies track). Live on Base Sepolia; tokenized stocks (Coinbase B20) exist only on Base mainnet today, so the board uses stand-in stock tokens priced at real Base prices until the mainnet launch.

**Play it:** https://stocksover.vercel.app (Base Sepolia). New wallets get a few cents of ETH for gas automatically, then one click puts $100 of USDC on the table. Turn on Quick Play once and every move after that is signature-free for 24 hours. Works on phones and laptops.

| Contract (Base Sepolia) | Address |
|---|---|
| StocksOver game | [0x7907b7a27cBbe9f0fF186ee489CCCE02AD8F20eC](https://sepolia.basescan.org/address/0x7907b7a27cBbe9f0fF186ee489CCCE02AD8F20eC) |
| Test USDC faucet | [0x43507e26A8b21ADaEDbbeCB3d5931f43cAB1495F](https://sepolia.basescan.org/address/0x43507e26A8b21ADaEDbbeCB3d5931f43cAB1495F) |
| Test stock exchange | [0x93dAEb35c356c768660d1a5b78b91f8A9aB2232A](https://sepolia.basescan.org/address/0x93dAEb35c356c768660d1a5b78b91f8A9aB2232A) |

All addresses: `contracts/deployments/84532.json`.

## How it plays

- Deposit USDC to the table, roll two dice, move around 32 squares.
- **Company tile, nobody owns it:** buy it for the tile price. That money buys the company's stock, held inside the tile.
- **Someone owns it:** you pay rent of 20% of the tile price: 10% to the owner, 10% to the house. Then you may **take it over** for 120% of the price: the house keeps 10%, the previous owner walks away with the stock they bought plus 10% in cash, and the remaining 100% buys fresh stock for you inside the tile.
- **The tile price always equals the stock inside it**, so a takeover never makes you pay $80 for $16 of stock: every dollar of the price is a dollar of real stock that ends up in your wallet.
- **Where the stock lives:** while you own a tile, its stock is held by the game contract (so it can't be sold out from under the board). You receive it in your wallet the moment someone takes the tile over, or at the Monday reset.
- **Fair dice:** a roll is sent first and shown one block later, using the hash of the block the roll landed in. Nobody can know the result when rolling, so bots can't cancel bad rolls. Unshown rolls expire after 256 blocks.
- **30 rolls a day** per player (Double Down rolls are free), refilled at midnight UTC. **Passing or landing on START pays $0.50** from the bank.
- **RUMOR:** draw one of 8 cards: Hot Tip (+$0.50), SEC Fine (−$0.50), Surprise Dividend (+$0.10 per tile), Upkeep Bill (−$0.10 per tile), Opening Bell (go to START), Bull Market (forward 1–6), Bear Market (back 1–6), Double Down (roll again).
- **MARKET WHEEL:** +$1, +$0.50, +$0.25, $0, −$0.25, −$0.50 or −$1, settled with the bank.
- **FLY ANYWHERE:** pay $0.25 and fly to any company tile, or stay for free.
- **SAFE / REST** and **START:** nothing happens.
- **Can't pay rent?** Hand one of your tiles to the owner. **Can't pay a fine or wheel loss?** Sell one of your tiles to the bank; it becomes free for anyone. No tiles left: you pay what you have and are out until you deposit again. You can always deposit and pay in cash instead.
- **Every Monday 00:00 UTC** the board resets: tiles go back to starting prices and every owner receives the stock that was inside their tiles.
- Not available to US persons.

| Sector | Stocks | Starting tile price |
|---|---|---|
| Meme | AMC, HIMS, GME | $2 |
| Travel | AAL, RIVN, UBER | $3 |
| Fintech | SOFI, PYPL, HOOD | $4 |
| Entertainment | SONY, NFLX, KO | $5 |
| Frontier Tech | ANT, NVDA, SPCX | $8 |
| Everyday Giants | AMZN, GOOGL, MCD | $10 |
| Hardware | AAPL, TSLA, AMD | $12 |
| Blue Chips | MSFT, META, LLY | $15 |

## Repo

- `contracts/`: Solidity contracts.
  - `src/StocksOver.sol`: the whole game.
  - `src/IStockExchange.sol`: what the game needs from a stock exchange.
  - `src/mocks/`: test USDC, test stock tokens, a fixed-price exchange (real Base prices from 2026-12-09) and a USDC faucet.
- `web/`: Vite + TypeScript + viem app in the chalkboard style.
  - `api/geo.ts` is a Vercel function used to block US visitors.
  - `scripts/bots.mjs` runs bot players.
  - `e2e/play.cjs` is a headless browser play-through.

## Run locally

```bash
# 1. contracts
cd contracts
forge install foundry-rs/forge-std --no-git   # first time only
forge test
anvil &                                        # local chain
ROLL_COOLDOWN=2 forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 --broadcast
# 2. app
cd ../web && npm install && npm run sync
VITE_CHAIN_ID=31337 npm run dev                # http://localhost:5173
CHAIN_ID=31337 npm run bots                    # optional: 3 bot players
```

For a local browser wallet, import an anvil dev key into MetaMask and add the network `http://127.0.0.1:8545` (chain id 31337).

## Deploy to Base Sepolia

1. `cp contracts/.env.example contracts/.env` and put in a **testnet-only** private key that holds a little Base Sepolia ETH.
2. `contracts/deploy-sepolia.sh`. This deploys everything, seeds the bank with $500 of test USDC, and writes `contracts/deployments/84532.json` plus `web/src/generated/deployments.ts`.
3. Build the app: `cd web && npm run build` (default chain is Base Sepolia), then host `web/` on Vercel.
4. Bots on Sepolia (optional): `CHAIN_ID=84532 BOT_KEYS=0xk1,0xk2 npm run bots` (each bot wallet needs a little ETH).

## Moving to mainnet later

The game only talks to the stock market through `IStockExchange` (`buy(stock, usdcIn)` and `sell(stock, stockIn)`). For mainnet:
- write an adapter that swaps USDC for the real Coinbase tokenized stocks on Base (e.g. via the 0x Swap API or DEX pools);
- pass the real USDC and the 24 real stock token addresses to the constructor;
- replace `block.prevrandao` dice with a VRF.
