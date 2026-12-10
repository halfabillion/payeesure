# PayeeSure architecture

## Problem

Stablecoin invoices are paid to an address, not a name. Invoice-redirection fraud ("our bank details
have changed"), lookalike merchants and prompt-injected payment agents all exploit that gap. Banks
closed it with *Confirmation of Payee* (CoP). PayeeSure puts the same check **on-chain**, in front of
the money, for tUSD8 on QDay Aevum Testnet (chain 44005).

## Components

```mermaid
flowchart LR
  subgraph Browser
    W[Next.js web app<br/>viem + injected wallet / burner roles]
  end
  subgraph Node
    A[AP agent CLI<br/>policy, retries, idempotent ledger]
  end
  subgraph Chain[Aevum Testnet 44005 / local anvil]
    R[PayeeRegistry<br/>names + payout addresses]
    E[PayeeSureEscrow<br/>invoices, CoP-gated pay,<br/>cooling-off, sessions]
    I[PayeeIdentityView<br/>ERC-8004-style identity + reputation]
    T[(tUSD8, 6 decimals)]
  end
  W -->|reads / txs| E
  W -->|reads| R
  W -->|reads| I
  A -->|payAsAgent| E
  E -->|check name + payout| R
  E -->|transferFrom / transfer| T
  I -->|reads| R
  I -->|reads stats| E
```

| Layer | Path | Tech |
| --- | --- | --- |
| Contracts | `src/` | Solidity, Foundry (unit + fuzz + Aevum-fork tests) |
| AP agent | `agent/` | Node.js 20+, viem, `node --test` (incl. anvil end-to-end, crash recovery, flaky-RPC proxy) |
| Web app | `web/` | Next.js 15 (app router), React, viem, Playwright smoke tests |
| Demo stack | `docker-compose.yml`, `docker/` | anvil (Foundry image) + Node app image |

## Core workflows

1. **Register**: a merchant registers `Acme Ltd` with a payout address. Names are unique after
   normalisation, so a lookalike (`ACME  Ltd.`) is refused (`NameTaken`).
2. **Invoice**: the merchant issues an invoice; the payout address is snapshotted into it.
3. **Pay**: the payer types the name they expect. `PayeeRegistry.check` returns `Match`, `CloseMatch`,
   `NoMatch`, `AddressMismatch` or `Unregistered`. Only `Match` pays; `CloseMatch` needs an explicit
   acknowledgement from a human; everything else reverts with nothing moved.
4. **Cooling-off**: paid tUSD8 is held in escrow for `coolingOff` seconds. The payer can `recall`;
   anyone can `release` afterwards (funds only ever go to the registered payout).
5. **Agent session**: the owner grants a session (agent, payee allow-list, total budget, per-payment cap,
   expiry). The agent pays from the owner's allowance through `payAsAgent`, exact-match only. The owner
   can `revokeSession` instantly and still recall inside the window.
6. **Identity**: `PayeeIdentityView` exposes each payee as a locked ERC-721 (ERC-5192) with an on-chain
   ERC-8004 `registration-v1` file and settlement-based reputation (paid / released / recalled / volume).
7. **Payout change defence**: payout changes are time-locked and public; invoices issued earlier become
   un-payable (`AddressMismatch`) instead of being redirected.

## How it uses Aevum Testnet (chain 44005)

- Network: RPC `https://rpc-test.qday.info`, explorer `https://explorer-test.qday.info`, chain ID 44005.
- Token: the official tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483` (6 decimals). PayeeSure never
  deploys its own USD token on Aevum.
- Gas: tQDAY from the official faucet.
- The full flow already runs on an **anvil fork of Aevum** with the real tUSD8 (`AEVUM_FORK=1 forge test`,
  `agent/scripts/demo.js --fork`, `npm run seed:fork`).
- Identity: implements the ERC-8004 registration-file shape for payees, because the official ERC-8004
  registry is not live on Aevum yet.
- `scripts/deploy-aevum.sh` refuses any chain other than 44005. The web app reads
  `web/public/deployments/aevum.json` at runtime, so going live needs no rebuild (`npm run sync`).

> **Testnet deploy pending.** The Aevum deployment has not been made yet: the deployer
> `0x0BCcb73dA653e40807023E3586C4C93F90613100` has a 0 tQDAY balance until the faucet claim is made.
> Until then every demo here runs on local anvil or an Aevum fork. Deployed addresses and explorer links
> will replace this note in the README as soon as the deploy lands.

## Safety model

| Threat | Control |
| --- | --- |
| Wrong or fake payee | on-chain CoP on every payment |
| Invoice redirection | payout snapshot per invoice + time-locked, public payout changes |
| Lookalike merchant | normalised-name uniqueness in the registry |
| Honest mistake | cooling-off window and payer recall |
| Prompt-injected / compromised agent | payee allow-list, per-payment cap, budget, expiry, exact-match-only, instant revoke, owner recall; expected names come from a human-approved book, never from invoice text |
| Re-entrancy / token quirks | checks-effects-interactions, reentrancy lock, checked token transfers |

CoP here is a registry match, not legal identity verification (KYC).
