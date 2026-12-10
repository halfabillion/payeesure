# PayeeSure — Confirmation of Payee for tUSD8 invoices on QDay Aevum

> Invoices that will not silently pay the wrong person.

PayeeSure brings the UK's **Confirmation of Payee** idea to stablecoin invoices on
**QDay Aevum Testnet (chain 44005)** using the official **tUSD8** (6 decimals). Before any
tUSD8 moves, the contract checks that the name the payer expects matches the merchant's
registered name *and* payout address. Paid funds sit in a short cooling-off window the payer can
recall from, and payers can delegate bill-paying to an agent (for example an AI accounts-payable
assistant) through a tightly scoped, revocable session.

Built for Aevum Builder Challenge #1 (tracks: Confirmation of Payee, Invoice Payments,
Native AI Assistants).

## Status

- Milestone 1 (contracts + tests) — done.
- Milestone 2 (ERC-8004-style identity view, settlement reputation, AP agent CLI with retries and
  idempotency, scripted demo runner) — done and rehearsed on a local chain and on a fork of Aevum
  Testnet with the real tUSD8.
- Docker Compose one-command demo + docs + demo video — done.
- Testnet deployment (M1b) — **pending**: see the note below.
- Milestone 3 (web app, `web/`) — done on local anvil and the Aevum fork, with Playwright smoke tests.
  Goes live on Aevum as soon as the contracts are deployed (`npm run sync` picks up the deploy record).

> ### ⚠ Testnet deploy pending
> The contracts are **not yet deployed on Aevum Testnet (44005)**: the deployer
> `0x0BCcb73dA653e40807023E3586C4C93F90613100` has a 0 tQDAY balance until the faucet claim at
> https://faucet.qday.info/en is made. Everything below runs on a local chain or an anvil **fork of
> Aevum** (real tUSD8). The deployed addresses will be added to "Deployed addresses" below.

## Quick start (Docker, 1 command)

Requires Docker with Compose v2. No wallet, keys or network access are needed (the demo chain is a local
anvil with a mock 6-decimal tUSD8 and anvil's public dev keys).

```bash
git clone <repo-url> payeesure && cd payeesure
docker compose up --build
# open http://localhost:3000/?network=local
```

`chain` (anvil, :8545) starts first; `app` then deploys the three contracts, seeds two payees (the real
"Acme Ltd" and a lookalike "Acme Payments Ltd"), five invoices (one with a prompt-injection memo) and
serves the web app on :3000. Pick a role (payer / merchant / attacker / agent) in the top bar and follow the
"Try the flow" list on the overview page.

```bash
docker compose --profile demo run --rm demo   # replay the scripted judging walkthrough as real txs
                                              # (report in demo-output/compose/)
docker compose down                           # stop and discard the chain
```

| Compose env (service `app`) | Default | Meaning |
| --- | --- | --- |
| `CHAIN_RPC` | `http://chain:8545` | RPC the container uses |
| `PUBLIC_RPC` | `http://localhost:8545` | RPC the browser uses |
| `COOLING_OFF` | `120` | seconds a paid invoice can be recalled |
| `PAYOUT_DELAY` | `300` | seconds before a payout change can be finalised |

No Docker? `./scripts/run-local.sh` does the same with Foundry's anvil and Node 20+.
Architecture, workflows and the safety model: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## How it works

```
 Merchant                     PayeeRegistry                 PayeeSureEscrow                 Payer / Agent
    | register("Acme Ltd", payout) |                              |                              |
    |----------------------------->| name key = "acmeltd" unique  |                              |
    | createInvoice(payeeId, 50 tUSD8, expiry, ref) ------------->| snapshot payout              |
    |                              |                              |<--- pay(id, "Acme Ltd") -----|
    |                              |<-- check(name, snapshot) ----|                              |
    |                              |--- Match / CloseMatch / -----|                              |
    |                              |    NoMatch / AddressMismatch |  NoMatch => revert, nothing  |
    |                              |    / Unregistered            |  moves; CloseMatch needs ack |
    |                              |                              |  tUSD8 held for coolingOff   |
    |                              |                              |<--- recall(id) (payer, in window)
    |<------------------------ release(id) after window (anyone) -|                              |
```

### Contracts

| Contract | Purpose |
| --- | --- |
| `PayeeRegistry` | Merchant names + payout addresses. Names are unique after normalisation (case, spaces and punctuation ignored), so `ACME  Ltd.` cannot be registered next to `Acme Ltd`. Payout changes are time-locked (`requestPayoutChange` → wait `payoutChangeDelay` → `finalizePayoutChange`) and can be cancelled. `check()` returns a CoP outcome. |
| `PayeeSureEscrow` | Invoices, CoP-gated payment, cooling-off escrow, recall, release, agent sessions, and per-payee settlement stats (paid / released / recalled / volume). |
| `PayeeIdentityView` | Read-only, ERC-8004-style identity view: each payee is a non-transferable ERC-721 identity (agentId = payeeId, ERC-5192 locked) whose `agentURI` is a fully on-chain ERC-8004 `registration-v1` file. `getMetadata(agentId, key)` serves `agentWallet`, `payeeName`, `nameKey`, `pendingPayout`, `metadataURI`, `active` and `reputation` (settlement history). |

### CoP outcomes

| Outcome | Meaning | Human payer | Agent |
| --- | --- | --- | --- |
| `Match` | exact name, registered payout | pays | pays (within session) |
| `CloseMatch` | name matches only after normalisation | pays only with explicit acknowledgement | refused |
| `NoMatch` | different name | refused | refused |
| `AddressMismatch` | payout differs from the registered one (e.g. changed after the invoice was issued) | refused | refused |
| `Unregistered` | unknown or deactivated payee | refused | refused |

### Safety controls

- **On-chain CoP** on every payment — not just a UI warning.
- **Payout snapshot**: an invoice records the payout at issue time; a later payout change makes it
  un-payable instead of redirecting money (invoice-redirection fraud).
- **Time-locked payout changes** with events, so a stolen merchant key cannot instantly redirect funds.
- **Cooling-off + recall**: the payer can pull funds back within `coolingOff` seconds.
- **Agent sessions**: total budget, per-payment cap, expiry, optional single-payee allow-list,
  exact-match-only CoP, instant `revokeSession`. Agent payments are made *from the owner's* allowance
  and the owner keeps the recall right — a prompt-injected agent can at worst pay an exact-match,
  registered, in-budget invoice that the owner can still recall.
- Checks-effects-interactions, a reentrancy lock, and return-value-checked token transfers.
- Events for every step: `PayeeRegistered`, `PayoutChange*`, `InvoiceCreated`, `InvoicePaid` (with the
  CoP outcome and session id), `InvoiceReleased`, `InvoiceRecalled`, `SessionGranted`, `SessionRevoked`.

What CoP here does *not* prove: it is a registry match, not legal identity verification (KYC).

## Network

| | |
| --- | --- |
| Network | QDay Aevum Testnet |
| Chain ID | 44005 (`0xABE5`) |
| RPC | https://rpc-test.qday.info |
| Explorer | https://explorer-test.qday.info |
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` (6 decimals) |
| Faucet | https://faucet.qday.info/en (tQDAY gas + tUSD8) |

Deployed addresses: _pending first testnet deployment._

## Run it

Requires [Foundry](https://getfoundry.sh).

```bash
forge build
forge test                      # unit + fuzz tests with a 6-decimal mock token
AEVUM_FORK=1 forge test -vv     # also runs the full flow on a fork of Aevum with the real tUSD8
```

Deploy (testnet only; the script refuses any chain other than 44005):

```bash
# fund a TESTNET-ONLY key from the faucet first
DEPLOYER_KEY_FILE=/path/to/testnet.key ./scripts/deploy-aevum.sh --verify
```

| Env var | Default | Meaning |
| --- | --- | --- |
| `TUSD8` | official tUSD8 | token address |
| `PAYOUT_DELAY` | 600 | seconds before a payout change can be finalised |
| `COOLING_OFF` | 300 | seconds a paid invoice can be recalled before release |

Short defaults keep a live demo watchable; production values would be hours to days.

## AP agent (`agent/`)

A Node.js CLI (viem) for an accounts-payable agent that pays invoices on the owner's behalf:

- Uses only a **human-approved payee book** (`{"payees":[{"payeeId":1,"name":"Acme Ltd"}]}`) for the
  expected name — never text from the invoice, so prompt-injected invoice memos have nothing to grab.
- Pays only on an exact CoP `Match`, inside the session's payee, per-payment cap, budget and expiry
  (checked off-chain *and* enforced on-chain by `payAsAgent`).
- **Retries** transient RPC failures with exponential backoff + jitter; never retries a revert.
- **Idempotent**: a ledger records `submitting → pending → paid` per invoice; after a crash or a
  retry it reconciles against the chain before sending again, so an invoice is never paid twice.
- Waits for async confirmations with a timeout and retries the wait.
- Every decision is appended to a JSONL audit log.

```bash
cd agent && npm install
node src/cli.js status  --config ../demo-output/44005/agent.config.json
node src/cli.js run     --config ...          # one pass
node src/cli.js watch   --config ... --interval 15
node src/cli.js preview <invoiceId> "<expected name>" --config ...
```

## Scripted demo (`agent/scripts/demo.js`)

Runs the whole judging walkthrough as real transactions and writes a JSON + Markdown report with
tx hashes and explorer links (`demo-output/<chainId>/`): register, lookalike refused, CoP
NoMatch / CloseMatch / Match, pay, recall, agent session (pays one, skips over-cap and an injected
attacker invoice, contract refuses a "compromised" agent), revoke, cooling-off release, ERC-8004
registration file + reputation, and the payout-redirect defence.

```bash
cd agent
node scripts/demo.js --local --rpc http://127.0.0.1:8545     # against `anvil`
node scripts/demo.js --fork  --rpc http://127.0.0.1:8545     # against `anvil --fork-url https://rpc-test.qday.info`
node scripts/demo.js --aevum --onchain-reverts [--full]      # live testnet, after scripts/deploy-aevum.sh
```

Role keys (merchant, payer, agent, attacker) are generated into the secrets directory with mode 600
and funded by the deployer; keys are never printed. `--onchain-reverts` also broadcasts the refused
actions so the reverts are visible on the explorer; `--full` waits out the payout-change delay on
the live chain (about 10 extra minutes).

Tests: `cd agent && npm test` (unit + anvil end-to-end incl. crash recovery and a flaky-RPC proxy);
`AEVUM_FORK=1 npm test` adds the full demo on an Aevum fork.

## Web app (`web/`)

Next.js 15 (app router) + viem. Screens:

- **Payees**: Confirmation of Payee check with all outcomes (Match / Close match / No match /
  Address mismatch / Unregistered), register a payee (lookalike names are refused), issue an invoice link.
- **Pay**: pick an invoice, type the business you think you are paying; a live on-chain check decides
  whether the Pay button is enabled. A close match needs an explicit acknowledgement. "Try anyway"
  simulates the call so the contract's refusal is shown without spending anything.
- **Cooling-off**: held payments with a countdown, recall (payer) and release (anyone, after the window).
- **Agent sessions**: grant a session (agent, payee, budget, per-payment cap, expiry), run an in-browser
  AP agent pass with the same policy as the Node agent, simulate a compromised agent, watch spend live, revoke.
- **Identity**: the payee's non-transferable ERC-8004 identity, its on-chain registration file and
  settlement-based reputation.

Networks are runtime config in `web/public/deployments/<network>.json`, so switching needs no rebuild:

| Network | Wallet | How the file is made |
|---|---|---|
| `local` (anvil :8545) | burner roles (anvil's public dev keys) | `npm run seed:local` |
| `fork` (anvil fork of Aevum :8546, real tUSD8) | burner roles | `npm run seed:fork` |
| `aevum` (chain 44005) | injected wallet only (adds/switches the chain) | `npm run sync` after the deploy |

```bash
cd web && npm install
anvil &                       # or the fork: anvil --port 8546 --fork-url https://rpc-test.qday.info
npm run seed:local            # deploys + seeds demo data
npm run build && npm start    # http://localhost:3000/?network=local

npx playwright test                       # smoke tests; resets and reseeds local anvil
PAYEESURE_FORK=1 npx playwright test      # also runs the fork test (needs a seeded fork on :8546)
```

Burner keys are anvil's well-known development keys and are only offered on local and fork networks.

## Roadmap

1. Contracts + tests (done).
2. ERC-8004-style identity view, reputation, AP agent CLI, scripted demo (done).
3. Testnet deployment and Blockscout verification; demo transactions recorded here.
4. Web app (Next.js + viem): CoP check, pay with close-match acknowledgement, cooling-off / recall, agent sessions, identity card (done locally; live after step 3).
5. Docker Compose one-command demo; demo video (done).
6. If QDay ships ERC-4337 session keys, ERC-8004 identity or a tUSD8 paymaster on Aevum, map sessions and the registry onto them.

## Development note

Built with AI-assisted development tools; all code is reviewed and tested in this repository.

## Licence

MIT
