#!/usr/bin/env bash
# Deploys StocksOver + test tokens to Base Sepolia, then copies addresses into the web app.
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "Create contracts/.env from .env.example first"; exit 1; }
set -a; source .env; set +a
[ -d lib/forge-std ] || forge install foundry-rs/forge-std --no-git
VERIFY=()
[ -n "${BASESCAN_API_KEY:-}" ] && VERIFY=(--verify --etherscan-api-key "$BASESCAN_API_KEY")
forge script script/Deploy.s.sol --rpc-url "$RPC_URL" --private-key "$PRIVATE_KEY" --broadcast --slow "${VERIFY[@]}"
node ../web/scripts/sync.mjs
echo "Done. Addresses are in contracts/deployments/84532.json"
