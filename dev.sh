#!/usr/bin/env bash
# One command to play StocksOver locally: local chain + contracts + app + 3 bot players.
#   ./dev.sh          then open http://localhost:5173
# The chain is saved in .anvil-state.json, so restarting keeps the board (delete it for a fresh board).
set -euo pipefail
cd "$(dirname "$0")"
KEY0=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80   # anvil's public dev key
RPC=http://127.0.0.1:8545
pids=()
cleanup() { kill "${pids[@]}" 2>/dev/null || true; }
trap cleanup EXIT

[ -d contracts/lib/forge-std ] || (cd contracts && forge install foundry-rs/forge-std --no-git)
[ -d web/node_modules ] || (cd web && npm install)

anvil --host 0.0.0.0 --port 8545 --state .anvil-state.json --silent &
pids+=($!)
for i in $(seq 1 40); do cast block-number --rpc-url $RPC >/dev/null 2>&1 && break; sleep 0.25; done

GAME=$(python3 -c "import json;print(json.load(open('contracts/deployments/31337.json'))['game'])" 2>/dev/null || true)
if [ -z "$GAME" ] || [ "$(cast code "$GAME" --rpc-url $RPC 2>/dev/null)" = "0x" ]; then
  echo "Deploying contracts to the local chain…"
  (cd contracts && forge build -q && ROLL_COOLDOWN=3 forge script script/Deploy.s.sol --rpc-url $RPC --private-key $KEY0 --broadcast >/dev/null)
fi
(cd web && node scripts/sync.mjs)

(cd web && CHAIN_ID=31337 node scripts/bots.mjs > ../.bots.log 2>&1) &
pids+=($!)

echo
echo "  StocksOver is running:  http://localhost:5173"
echo "  Wallet network: RPC http://127.0.0.1:8545, chain id 31337 (the app adds it for you)"
echo "  Bot log: .bots.log      Stop: Ctrl+C"
echo
cd web && VITE_CHAIN_ID=31337 npx vite --host 0.0.0.0 --port 5173 --strictPort
