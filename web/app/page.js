'use client';
import Link from 'next/link';
import { formatEther } from 'viem';
import { Card, Chip, Addr, NotDeployed } from '@/components/ui.js';
import { useWeb3, useChainData, NETWORKS } from '@/lib/web3.js';
import { loadPayees, loadInvoices, loadSessions, loadEscrowParams, tokenBalance } from '@/lib/reads.js';
import { usd8, duration } from '@/lib/format.js';

export default function Overview() {
  const w = useWeb3();
  const stats = useChainData(async (pc, dep) => {
    const [payees, invoices, sessions, params] = await Promise.all([loadPayees(pc, dep), loadInvoices(pc, dep), loadSessions(pc, dep), loadEscrowParams(pc, dep)]);
    return { payees, invoices, sessions, params };
  });
  const me = useChainData(async (pc, dep) => {
    if (!w.account) return null;
    const [eth, usd] = await Promise.all([pc.getBalance({ address: w.account.address }), tokenBalance(pc, dep, w.account.address)]);
    return { eth, usd };
  }, [w.account?.address]);
  const d = stats.data;
  const held = d?.invoices.filter((i) => i.status === 2) ?? [];
  return (
    <>
      <div className="hero" data-testid="hero">
        <h1>Invoices that won’t silently pay the wrong person.</h1>
        <p>PayeeSure brings UK-style Confirmation of Payee to tUSD8 on QDay Aevum: every payment is name-checked on-chain, held in a short cooling-off window you can recall from, and AI bookkeepers only pay inside a budget you can revoke in one click.</p>
        <div className="chips">
          <span className="chip">On-chain name check</span><span className="chip">Cooling-off + recall</span>
          <span className="chip">Time-locked payout changes</span><span className="chip">Scoped agent sessions</span><span className="chip">ERC-8004-style identity</span>
        </div>
      </div>
      <NotDeployed />
      {d && (
        <div className="grid-3" data-testid="stats">
          <div className="stat"><div className="v">{d.payees.length}</div><div className="k">Registered payees</div></div>
          <div className="stat"><div className="v">{d.invoices.filter((i) => i.status === 1).length}</div><div className="k">Open invoices</div></div>
          <div className="stat"><div className="v">{held.length}</div><div className="k">Held in cooling-off</div></div>
          <div className="stat"><div className="v">{d.sessions.filter((s) => !s.revoked && s.expiresAt > w.clock.now).length}</div><div className="k">Active agent sessions</div></div>
        </div>
      )}
      <div className="grid">
        <Card title="Try the flow" subtitle="Each step is a real transaction on the selected chain.">
          <ol className="steps">
            <li><div><Link href="/payees">Check a payee</Link> — see Match, Close match, No match and Address mismatch.</div></li>
            <li><div><Link href="/pay?invoice=1">Pay invoice #1</Link> as the payer; try a wrong name first.</div></li>
            <li><div><Link href="/escrow">Watch the cooling-off</Link> — recall a payment or release it.</div></li>
            <li><div><Link href="/agent">Give an AI bookkeeper a budget</Link>, watch it spend, then revoke.</div></li>
            <li><div><Link href="/identity">Open the payee’s identity card</Link> and its settlement reputation.</div></li>
          </ol>
        </Card>
        <Card title="Network" subtitle={w.networkKey ? NETWORKS[w.networkKey].label : ''} actions={<Chip tone={w.clock.ok ? 'good' : 'bad'}>{w.clock.ok ? 'Connected' : 'Offline'}</Chip>}>
          <dl className="kv">
            <dt>Chain id</dt><dd>{w.dep?.chainId ?? '—'}</dd>
            <dt>Block</dt><dd>{String(w.clock.block)}</dd>
            <dt>Registry</dt><dd><Addr value={w.dep?.registry} /></dd>
            <dt>Escrow</dt><dd><Addr value={w.dep?.escrow} /></dd>
            <dt>Identity view</dt><dd><Addr value={w.dep?.identity} /></dd>
            <dt>tUSD8</dt><dd><Addr value={w.dep?.token} /> <span className="muted">(6 decimals)</span></dd>
            <dt>Cooling-off</dt><dd>{d ? duration(d.params.coolingOff) : '—'}</dd>
            <dt>Payout time lock</dt><dd>{d ? duration(d.params.payoutDelay) : '—'}</dd>
          </dl>
        </Card>
        <Card title="Your wallet" subtitle={w.mode === 'burner' ? 'Burner key (local chains only)' : 'Browser wallet'}>
          <dl className="kv">
            <dt>Address</dt><dd><Addr value={w.account?.address} testId="my-address" /></dd>
            <dt>tUSD8</dt><dd data-testid="my-usd8">{me.data ? usd8(me.data.usd) : '—'}</dd>
            <dt>tQDAY (gas)</dt><dd>{me.data ? Number(formatEther(me.data.eth)).toFixed(4) : '—'}</dd>
          </dl>
          {w.dep?.burner && <p className="muted">Switch role (payer, merchant, agent, attacker) from the top bar to play each side of the demo.</p>}
        </Card>
      </div>
    </>
  );
}
