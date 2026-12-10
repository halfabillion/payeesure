#!/usr/bin/env node
// payeesure-agent: CLI for the PayeeSure AP agent.
//
//   payeesure-agent status  [--config agent.config.json]
//   payeesure-agent run     [--config ...]            one pass over open invoices
//   payeesure-agent watch   [--config ...] [--interval 15]
//   payeesure-agent preview <invoiceId> <expectedName> [--config ...]
//
// Config (JSON file or flags/env): rpcUrl, chainId, escrow, sessionId, agentKeyFile, book, ledger, log.
import { readFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { makeClients, loadAccount, assertChain } from './chain.js';
import { artifacts } from './contracts.js';
import { createAgent } from './agent.js';
import { Ledger } from './ledger.js';
import { COP, STATUS, formatUsd8 } from './policy.js';
import { sleep } from './retry.js';

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: 'string' }, rpc: { type: 'string' }, 'chain-id': { type: 'string' }, escrow: { type: 'string' },
    session: { type: 'string' }, 'key-file': { type: 'string' }, book: { type: 'string' }, ledger: { type: 'string' },
    log: { type: 'string' }, interval: { type: 'string', default: '15' }, 'unsafe-skip-policy': { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
  },
});

function loadConfig() {
  const file = flags.config ?? process.env.PAYEESURE_AGENT_CONFIG;
  const base = file ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const rel = (p) => (p && file && !p.startsWith('/') ? resolve(dirname(file), p) : p);
  const c = {
    rpcUrl: flags.rpc ?? process.env.RPC_URL ?? base.rpcUrl ?? 'https://rpc-test.qday.info',
    chainId: Number(flags['chain-id'] ?? process.env.CHAIN_ID ?? base.chainId ?? 44005),
    escrow: flags.escrow ?? process.env.ESCROW ?? base.escrow,
    sessionId: BigInt(flags.session ?? process.env.SESSION_ID ?? base.sessionId ?? 0),
    agentKeyFile: flags['key-file'] ?? process.env.AGENT_KEY_FILE ?? rel(base.agentKeyFile),
    book: flags.book ?? rel(base.book),
    ledger: flags.ledger ?? rel(base.ledger) ?? 'agent-ledger.json',
    log: flags.log ?? rel(base.log) ?? 'agent-decisions.jsonl',
  };
  if (!c.escrow) throw new Error('missing escrow address (--escrow / ESCROW / config.escrow)');
  return c;
}

function makeLogger(path) {
  return (event) => {
    const line = JSON.stringify({ ts: new Date().toISOString(), ...event }, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
    if (path) {
      mkdirSync(dirname(resolve(path)), { recursive: true });
      appendFileSync(path, line + '\n');
    }
    console.log(line);
  };
}

async function main() {
  const [cmd, ...rest] = positionals;
  if (!cmd || cmd === 'help') {
    console.log('usage: payeesure-agent <status|run|watch|preview> [--config file] (see src/cli.js header)');
    return;
  }
  const c = loadConfig();
  const { publicClient, wallet } = makeClients({ rpcUrl: c.rpcUrl, chainId: c.chainId });
  await assertChain(publicClient, c.chainId);
  const escrowAbi = artifacts.PayeeSureEscrow.abi;
  const read = (fn, args = []) => publicClient.readContract({ address: c.escrow, abi: escrowAbi, functionName: fn, args });

  if (cmd === 'preview') {
    const [id, name] = rest;
    const cop = await read('preview', [BigInt(id), name]);
    console.log(JSON.stringify({ invoiceId: id, expectedName: name, cop: COP[Number(cop)] }));
    return;
  }

  if (!c.agentKeyFile) throw new Error('missing agent key file (--key-file / AGENT_KEY_FILE)');
  const account = loadAccount(c.agentKeyFile); // never printed
  const book = c.book ? JSON.parse(readFileSync(c.book, 'utf8')) : { payees: [] };
  const log = makeLogger(c.log);
  const agent = createAgent({
    publicClient, walletClient: wallet(account), escrow: c.escrow, sessionId: c.sessionId, book,
    ledger: new Ledger(c.ledger, `${c.chainId}:${c.escrow}`), log, unsafeSkipPolicy: flags['unsafe-skip-policy'],
  });

  if (cmd === 'status') {
    const { session, count, now } = await agent.snapshot();
    const remaining = await read('sessionRemaining', [c.sessionId]);
    console.log(JSON.stringify({
      agent: account.address, sessionId: String(c.sessionId), owner: session.owner,
      sessionPayeeId: String(session.payeeId), budget: formatUsd8(session.budget), spent: formatUsd8(session.spent),
      remaining: formatUsd8(remaining), perPaymentMax: formatUsd8(session.perPaymentMax),
      expiresInSec: Number(session.expiresAt - now), revoked: session.revoked, invoices: String(count),
      approvedPayees: book.payees.map((p) => `${p.payeeId}:${p.name}`),
    }, null, 2));
    for (let id = 1n; id <= count; id++) {
      const inv = await read('getInvoice', [id]);
      if (STATUS[inv.status] === 'Open') console.log(`  open invoice ${id}: payee ${inv.payeeId}, ${formatUsd8(inv.amount)} tUSD8`);
    }
    return;
  }
  if (cmd === 'run') {
    const r = await agent.runOnce();
    if (flags.json) console.log(JSON.stringify(r, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
    return;
  }
  if (cmd === 'watch') {
    const ms = Number(flags.interval) * 1000;
    let stop = false;
    process.on('SIGINT', () => { stop = true; });
    while (!stop) {
      try { await agent.runOnce(); } catch (e) { log({ type: 'error', error: e.shortMessage ?? e.message }); }
      await sleep(ms);
    }
    return;
  }
  throw new Error(`unknown command ${cmd}`);
}

main().catch((e) => {
  console.error(`error: ${e.shortMessage ?? e.message}`);
  process.exit(1);
});
