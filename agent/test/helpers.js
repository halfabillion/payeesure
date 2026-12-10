import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const anvilBin = process.env.ANVIL_BIN ?? `${process.env.HOME}/.foundry/bin/anvil`;

export async function startAnvil(extra = []) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const proc = spawn(anvilBin, ['--port', String(port), '--silent', ...extra], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }) });
      if (r.ok) return { url, stop: () => proc.kill() };
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill();
  throw new Error('anvil did not start');
}

/** JSON-RPC proxy that answers every `failEvery`-th request with HTTP 503 (flaky RPC). */
export async function startFlakyProxy(target, failEvery = 3) {
  let n = 0;
  const stats = { failed: 0, passed: 0 };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (++n % failEvery === 0) {
      stats.failed++;
      res.writeHead(503).end('service unavailable');
      return;
    }
    stats.passed++;
    const r = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: Buffer.concat(chunks) });
    res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text());
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, stats, stop: () => server.close() };
}

export const tmp = (p) => mkdtempSync(join(tmpdir(), p));
