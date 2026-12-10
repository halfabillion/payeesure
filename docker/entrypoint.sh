#!/bin/sh
# Waits for the local chain, deploys + seeds PayeeSure on it, then serves the web app.
set -e
RPC="${CHAIN_RPC:-http://chain:8545}"
PUBLIC_RPC="${PUBLIC_RPC:-http://localhost:8545}"
cd /app/web
echo "waiting for chain at $RPC ..."
i=0
until node -e "fetch('$RPC',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_chainId',params:[]})}).then(r=>r.json()).then(j=>process.exit(j.result==='0x7a69'?0:1)).catch(()=>process.exit(1))"; do
  i=$((i+1)); [ "$i" -gt 60 ] && { echo "chain did not come up"; exit 1; }
  sleep 1
done
node scripts/seed.mjs --network local --rpc "$RPC" --public-rpc "$PUBLIC_RPC" \
  --cooling-off "${COOLING_OFF:-120}" --payout-delay "${PAYOUT_DELAY:-300}"
echo "PayeeSure demo ready: open ${APP_URL:-http://localhost:3000}/?network=local"
exec npx next start -p 3000 -H 0.0.0.0
