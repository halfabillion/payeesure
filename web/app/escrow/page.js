'use client';
import Link from 'next/link';
import { Card, Chip, Addr, Progress, NotDeployed } from '@/components/ui.js';
import { useWeb3, useChainData, ABI } from '@/lib/web3.js';
import { loadInvoices, loadEscrowParams } from '@/lib/reads.js';
import { usd8, duration, STATUS } from '@/lib/format.js';

export default function Escrow() {
  const w = useWeb3();
  const data = useChainData(async (pc, dep) => {
    const [invoices, params] = await Promise.all([loadInvoices(pc, dep), loadEscrowParams(pc, dep)]);
    return { invoices, params };
  });
  const invoices = data.data?.invoices ?? [];
  const cool = data.data?.params.coolingOff ?? 0n;
  const held = invoices.filter((i) => i.status === 2);
  const history = invoices.filter((i) => i.status >= 3);
  const me = w.account?.address.toLowerCase();

  const recall = (i) => w.runTx(`Recall invoice #${i.id}`, { address: w.dep.escrow, abi: ABI.escrow, functionName: 'recall', args: [i.id] });
  const release = (i) => w.runTx(`Release invoice #${i.id}`, { address: w.dep.escrow, abi: ABI.escrow, functionName: 'release', args: [i.id] });

  return (
    <>
      <div><h1>Cooling-off &amp; recall</h1><p className="muted">Paid invoices are held for {duration(cool)} before release. During that window the payer can pull the money back — the on-chain answer to authorised push payment scams. After it, anyone can release funds, but only to the payout address snapshotted on the invoice.</p></div>
      <NotDeployed />
      {w.dep?.deployed && (
        <Card title="Held in escrow" subtitle={`${held.length} payment${held.length === 1 ? '' : 's'} in cooling-off`} testId="held">
          {held.length === 0 && <div className="empty">Nothing held right now. <Link href="/pay?invoice=1">Pay an invoice →</Link></div>}
          <div className="grid">
            {held.map((i) => {
              const releasableAt = i.paidAt + cool;
              const left = releasableAt > w.chainNow ? releasableAt - w.chainNow : 0n;
              const elapsed = cool - left;
              const mine = i.payer.toLowerCase() === me;
              return (
                <div className="card" key={String(i.id)} data-testid={`held-${i.id}`}>
                  <div className="card-head">
                    <div><h2>#{String(i.id)} {i.meta?.ref ?? ''}</h2><p className="muted">{usd8(i.amount)} tUSD8 · payee #{String(i.payeeId)}</p></div>
                    <Chip tone={left > 0n ? 'warn' : 'good'}>{left > 0n ? 'Recallable' : 'Releasable'}</Chip>
                  </div>
                  <div className="countdown" data-testid="countdown">{left > 0n ? duration(Number(left)) : 'Window closed'}</div>
                  <Progress value={elapsed} max={cool || 1n} tone={left > 0n ? 'warn' : 'good'} />
                  <dl className="kv" style={{ marginTop: 12 }}>
                    <dt>Paid by</dt><dd><Addr value={i.payer} /> {mine && <Chip tone="brand">you</Chip>}</dd>
                    <dt>Releases to</dt><dd><Addr value={i.payout} /></dd>
                  </dl>
                  <div className="actions">
                    <button className="btn btn-danger" data-testid={`recall-${i.id}`} disabled={!mine || left === 0n} onClick={() => recall(i)}>Recall payment</button>
                    <button className="btn btn-good" data-testid={`release-${i.id}`} disabled={left > 0n || !w.account} onClick={() => release(i)}>Release to payee</button>
                  </div>
                  {!mine && left > 0n && <p className="muted">Only the payer can recall. Switch to the payer role to try it.</p>}
                </div>
              );
            })}
          </div>
        </Card>
      )}
      {w.dep?.deployed && (
        <Card title="Settled" subtitle="Released, recalled and cancelled invoices" testId="history">
          {history.length === 0 ? <p className="muted">No settled invoices yet.</p> : (
            <table>
              <thead><tr><th>#</th><th>Reference</th><th>Amount</th><th>Payer</th><th>Outcome</th></tr></thead>
              <tbody>{history.map((i) => (
                <tr key={String(i.id)}><td>{String(i.id)}</td><td>{i.meta?.ref ?? '—'}</td><td>{usd8(i.amount)} tUSD8</td><td><Addr value={i.payer} /></td>
                  <td><Chip tone={i.status === 3 ? 'good' : 'muted'}>{STATUS[i.status]}</Chip></td></tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      )}
    </>
  );
}
