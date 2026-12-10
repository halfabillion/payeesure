#!/usr/bin/env bash
# Deploy PayeeSure to QDay Aevum Testnet (44005).
# Reads the testnet deployer key from a file (never from argv or the repo) and does not echo it.
# Usage: DEPLOYER_KEY_FILE=/path/to/key ./scripts/deploy-aevum.sh [--verify]
set -euo pipefail
: "${DEPLOYER_KEY_FILE:?set DEPLOYER_KEY_FILE to a 600-permission file holding a TESTNET-ONLY key}"
cd "$(dirname "$0")/.."
RPC_URL="${RPC_URL:-https://rpc-test.qday.info}"   # override only for a local fork rehearsal
chain=$(cast chain-id --rpc-url "$RPC_URL")
[ "$chain" = "44005" ] || { echo "RPC is not Aevum Testnet (got $chain)"; exit 1; }
extra=()
if [ "${1:-}" = "--verify" ]; then
  extra=(--verify --verifier blockscout --verifier-url https://explorer-test.qday.info/api)
fi
# Key goes in via the environment of the forge process only (not argv, so it is not visible in ps).
PRIVATE_KEY="0x$(tr -d '[:space:]' < "$DEPLOYER_KEY_FILE" | sed 's/^0x//')" \
  forge script script/Deploy.s.sol --rpc-url "$RPC_URL" --broadcast "${extra[@]}"
