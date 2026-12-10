// Ensures an anvil on :8545, resets it, and seeds fresh PayeeSure demo data for the web app.
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const RPC = 'http://127.0.0.1:8545';
const rpc = (method, params = []) => fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then((r) => r.json());

export default async function () {
  let up = false;
  try { up = (await rpc('eth_chainId')).result === '0x7a69'; } catch {}
  if (!up) {
    const p = spawn(process.env.ANVIL_BIN ?? `${process.env.HOME}/.foundry/bin/anvil`, ['--port', '8545', '--silent'], { stdio: 'ignore', detached: true });
    p.unref();
    writeFileSync('/tmp/payeesure-web-anvil.pid', String(p.pid));
    for (let i = 0; i < 50 && !up; i++) { await new Promise((r) => setTimeout(r, 200)); try { up = (await rpc('eth_chainId')).result === '0x7a69'; } catch {} }
  } else {
    await rpc('anvil_reset');
  }
  execFileSync('node', ['scripts/seed.mjs', '--network', 'local'], { stdio: 'inherit' });
}
