#!/usr/bin/env bash
# Docker-free equivalent of `docker compose up`: anvil + seed + built web app on :3000.
# Needs Foundry (anvil) and Node 20+. Ctrl-C stops everything.
set -euo pipefail
cd "$(dirname "$0")/../web"
ANVIL="${ANVIL_BIN:-$(command -v anvil || echo "$HOME/.foundry/bin/anvil")}"
[ -d node_modules ] || npm ci --no-audit --no-fund
( cd ../agent && [ -d node_modules ] || npm ci --no-audit --no-fund )
"$ANVIL" --port 8545 --silent & ANVIL_PID=$!
trap 'kill $ANVIL_PID 2>/dev/null || true' EXIT
for _ in $(seq 1 50); do curl -s -o /dev/null -X POST -H 'content-type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' http://127.0.0.1:8545 && break; sleep 0.2; done
node scripts/seed.mjs --network local
[ -d .next ] || npm run build
echo "open http://localhost:3000/?network=local"
npx next start -p 3000
