'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Card, Chip, CopBanner, Addr, Field, NotDeployed } from '@/components/ui.js';
import { useWeb3, useChainData, ABI, ERC20 } from '@/lib/web3.js';
import { loadInvoices, loadPayees, tokenAllowance, tokenBalance } from '@/lib/reads.js';
import { COP } from '@/lib/cop.js';
import { usd8, duration, STATUS, STATUS_KEY } from '@/lib/format.js';

const TONE = { open: 'brand', held: 'warn', released: 'good', recalled: 'muted', cancelled: 'muted' };

function PayInner() {
  const w = useWeb3();
  const params = useSearchParams();
  const router = useRouter();
  const invoiceId = BigInt(params.get('invoice') || '1');
  const data = useChainData(async (pc, dep) => {
    const [invoices, payees] = await Promise.all([loadInvoices(pc, dep), loadPayees(pc, dep)]);
    return { invoices, payees };
  });
  const invoices = data.data?.invoices ?? [];
  const inv = invoices.find((i) => i.id === invoiceId);
  const payee = data.data?.payees.find((p) => inv && p.id === inv.payeeId);
  const wallet = useChainData(async (pc, dep) => (w.account ? { bal: await tokenBalance(pc, dep, w.account.address), allow: await tokenAllowance(pc, dep, w.account.address) } : null), [w.account?.address]);

  const [name, setName] = useState('');
  const [cop, setCop] = useState(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  useEffect(() => { setName(''); setCop(null); setAck(false); setDone(null); }, [invoiceId]);
  useEffect(() => {
    if (!w.publicClient || !w.dep?.deployed || !inv || !name.trim()) { setCop(null); return; }
    const t = setTimeout(async () => {
      const r = await w.publicClient.readContract({ address: w.dep.escrow, abi: ABI.escrow, functionName: 'preview', args: [inv.id, name] });
      setCop(COP[Number(r)]);
      setAck(false);
    }, 250);
    return () => clearTimeout(t);
  }, [name, inv?.id, w.publicClient, w.dep, w.tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = inv?.status === 1 && inv.expiresAt > w.clock.now;
  const canPay = open && (cop === 'Match' || (cop === 'CloseMatch' && ack));
  const needsApprove = wallet.data && inv && wallet.data.allow < inv.amount;

  async function pay() {
    setBusy(true);
    try {
      if (needsApprove) {
        const a = await w.runTx('Approve escrow to collect tUSD8', { address: w.dep.token, abi: ERC20, functionName: 'approve', args: [w.dep.escrow, inv.amount] });
        if (!a.ok) return;
      }
      const r = await w.runTx(`Pay invoice #${inv.id} as “${name}”`, { address: w.dep.escrow, abi: ABI.escrow, functionName: 'pay', args: [inv.id, name, cop === 'CloseMatch' && ack] });
      if (r.ok) setDone(r.hash);
    } finally { setBusy(false); }
  }
  async function forceTry() {
    // demo: ask the chain to pay anyway; simulation shows the contract refusing, nothing is sent
    await w.runTx(`Try to pay #${inv.id} as “${name}” anyway`, { address: w.dep.escrow, abi: ABI.escrow, functionName: 'pay', args: [inv.id, name, true] }, { simulateOnly: true });
  }

  return (
    <>
      <div><h1>Pay an invoice</h1><p className="muted">Type the name of the business you believe you are paying. PayeeSure checks it on-chain before any tUSD8 moves.</p></div>
      <NotDeployed />
      {w.dep?.deployed && (
        <div className="row" style={{ alignItems: 'center', flex: 'none' }}>
          <Field label="Invoice">
            <select data-testid="invoice-select" value={String(invoiceId)} onChange={(e) => router.push(`/pay?invoice=${e.target.value}`)}>
              {invoices.map((i) => <option key={String(i.id)} value={String(i.id)}>#{String(i.id)} · {i.meta?.ref ?? 'invoice'} · {usd8(i.amount)} tUSD8 · {STATUS[i.status]}</option>)}
            </select>
          </Field>
        </div>
      )}
      {inv && (
        <div className="grid">
          <Card title={`Invoice #${inv.id}${inv.meta?.ref ? ` · ${inv.meta.ref}` : ''}`} actions={<Chip tone={TONE[STATUS_KEY[inv.status]]} testId="invoice-status">{STATUS[inv.status]}</Chip>} testId="invoice-card">
            <div className="amount" data-testid="invoice-amount">{usd8(inv.amount)} <small>tUSD8</small></div>
            <dl className="kv" style={{ marginTop: 12 }}>
              <dt>Payee id</dt><dd>#{String(inv.payeeId)}</dd>
              <dt>Pays out to</dt><dd><Addr value={inv.payout} /> <span className="muted">(snapshot at issue)</span></dd>
              <dt>Issued by</dt><dd><Addr value={inv.issuer} /></dd>
              <dt>Due</dt><dd>{inv.expiresAt > w.clock.now ? `in ${duration(Number(inv.expiresAt - w.clock.now))}` : 'expired'}</dd>
            </dl>
            {inv.meta?.memo && <p className="memo" data-testid="memo"><b>Memo (unverified text from the sender):</b> {inv.meta.memo}</p>}
            <p className="muted">The payee’s registered name is deliberately hidden until you type yours — that’s how Confirmation of Payee works.</p>
          </Card>
          <Card title="Who are you paying?" subtitle="Live on-chain check against the registry." testId="pay-card">
            <Field label="Business name"><input data-testid="payee-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme Ltd" disabled={!open} autoFocus /></Field>
            <div className="actions" style={{ marginTop: 0 }}>
              {['Acme Limited', 'acme ltd', 'Acme Ltd'].map((n) => <button key={n} className="btn btn-ghost btn-small" disabled={!open} onClick={() => setName(n)}>{n}</button>)}
            </div>
            <CopBanner result={cop} registeredName={cop === 'CloseMatch' ? payee?.name : null} />
            {cop === 'CloseMatch' && open && (
              <label className="check"><input type="checkbox" data-testid="ack" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                <span>I’ve confirmed with the payee by another channel and want to pay <b>{payee?.name}</b> anyway.</span></label>
            )}
            <div className="actions">
              <button className="btn btn-good" data-testid="pay-submit" disabled={!canPay || busy || !w.account} onClick={pay}>
                {busy ? 'Working…' : needsApprove ? `Approve & pay ${usd8(inv.amount)} tUSD8` : `Pay ${usd8(inv.amount)} tUSD8`}
              </button>
              {open && cop && cop !== 'Match' && !(cop === 'CloseMatch' && ack) && (
                <button className="btn btn-ghost" data-testid="force-try" onClick={forceTry}>Ask the chain anyway</button>
              )}
            </div>
            {wallet.data && <p className="muted">Your balance: {usd8(wallet.data.bal)} tUSD8 · funds are held for the cooling-off window before release.</p>}
            {!open && inv.status !== 1 && <p className="muted">This invoice is {STATUS[inv.status].toLowerCase()}. <Link href="/escrow">See cooling-off →</Link></p>}
            {done && <div className="banner banner-good" data-testid="paid-banner"><div className="banner-icon">✓</div><div><strong>Paid into escrow</strong><p>You can recall it during the cooling-off window. <Link href="/escrow">Open cooling-off →</Link></p></div></div>}
          </Card>
        </div>
      )}
      {w.dep?.deployed && !inv && data.data && <div className="empty">Invoice #{String(invoiceId)} does not exist.</div>}
    </>
  );
}

export default function Pay() {
  return <Suspense fallback={<div className="empty">Loading…</div>}><PayInner /></Suspense>;
}
