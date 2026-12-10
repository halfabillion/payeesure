'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { keccak256, toHex, isAddress } from 'viem';
import { Card, Chip, CopBanner, Addr, Field, NotDeployed } from '@/components/ui.js';
import { useWeb3, useChainData, ABI } from '@/lib/web3.js';
import { loadPayees } from '@/lib/reads.js';
import { COP } from '@/lib/cop.js';
import { parseUsd8, duration } from '@/lib/format.js';

export default function Payees() {
  const w = useWeb3();
  const payees = useChainData(loadPayees);
  const list = payees.data ?? [];

  // ---- CoP check
  const [name, setName] = useState('Acme Ltd');
  const [addr, setAddr] = useState('');
  const [check, setCheck] = useState(null);
  const acme = list.find((p) => p.name === 'Acme Ltd');
  useEffect(() => { if (!addr && acme) setAddr(acme.payout); }, [acme, addr]);
  async function runCheck() {
    // 1) If the expected name (after normalisation) belongs to a payee, check against that payee:
    //    Match / CloseMatch, or AddressMismatch if the invoice address isn't theirs.
    // 2) Otherwise, like UK CoP, the address identifies the account holder and the name is compared (NoMatch).
    const target = isAddress(addr) ? addr : '0x0000000000000000000000000000000000000000';
    const byName = await w.publicClient.readContract({ address: w.dep.registry, abi: ABI.registry, functionName: 'lookup', args: [name] });
    const byAddr = list.find((p) => p.active && p.payout.toLowerCase() === target.toLowerCase());
    const id = byName > 0n ? byName : (byAddr ? byAddr.id : 0n);
    const r = await w.publicClient.readContract({ address: w.dep.registry, abi: ABI.registry, functionName: 'check', args: [id, name, target] });
    setCheck({ id, result: COP[Number(r)], registered: list.find((p) => p.id === id)?.name });
  }

  // ---- register
  const [regName, setRegName] = useState('');
  const [regSite, setRegSite] = useState('');
  async function register() {
    await w.runTx(`Register payee “${regName}”`, { address: w.dep.registry, abi: ABI.registry, functionName: 'register', args: [regName, w.account.address, regSite] });
  }

  // ---- invoice
  const mine = list.filter((p) => p.active && w.account && p.owner.toLowerCase() === w.account.address.toLowerCase());
  const [invPayee, setInvPayee] = useState('');
  const [amount, setAmount] = useState('25');
  const [ref, setRef] = useState('INV-2001');
  const [days, setDays] = useState('7');
  const [lastInvoice, setLastInvoice] = useState(null);
  async function issue() {
    const pid = BigInt(invPayee || mine[0]?.id || 0);
    const amt = parseUsd8(amount);
    const r = await w.runTx(`Issue ${ref} for ${amount} tUSD8`, { address: w.dep.escrow, abi: ABI.escrow, functionName: 'createInvoice',
      args: [pid, amt ?? 0n, w.clock.now + BigInt(Math.round(Number(days) * 86400)), keccak256(toHex(ref))] });
    if (r.ok) setLastInvoice(r.result);
  }

  return (
    <>
      <div><h1>Payees</h1><p className="muted">A registry of merchant names and payout addresses. Names are unique after ignoring case, spaces and punctuation, so lookalikes can’t register.</p></div>
      <NotDeployed />
      {w.dep?.deployed && (
        <div className="grid">
          <Card title="Confirmation of Payee check" subtitle="Enter the name you expect and the address you were given." testId="cop-check">
            <Field label="Payee name you expect"><input data-testid="cop-name" value={name} onChange={(e) => { setName(e.target.value); setCheck(null); }} /></Field>
            <Field label="Payout address on the invoice"><input data-testid="cop-address" className="mono" value={addr} onChange={(e) => { setAddr(e.target.value); setCheck(null); }} /></Field>
            <div className="actions">
              <button className="btn" data-testid="cop-run" onClick={runCheck}>Check payee</button>
              {['Acme Ltd', 'acme ltd', 'Acme Limited'].map((n) => <button key={n} className="btn btn-ghost btn-small" onClick={() => { setName(n); setCheck(null); }}>{n}</button>)}
              {list.find((p) => p.name === 'Acme Payments Ltd') && <button className="btn btn-ghost btn-small" onClick={() => { setName('Acme Ltd'); setAddr(list.find((p) => p.name === 'Acme Payments Ltd').payout); setCheck(null); }}>Wrong address</button>}
            </div>
            {check && <CopBanner result={check.result} registeredName={check.registered} />}
            {check && check.id > 0n && <p className="muted">Lookup ignores case and punctuation → payee #{String(check.id)}. <Link href={`/identity?payee=${check.id}`}>Identity card</Link></p>}
          </Card>
          <Card title="Register as a payee" subtitle="Merchant side. The payout is the connected wallet; changes are time-locked.">
            <Field label="Display name" hint="Try “ACME  Ltd.” to see the lookalike guard."><input data-testid="reg-name" value={regName} onChange={(e) => setRegName(e.target.value)} placeholder="Bravo Supplies Ltd" /></Field>
            <Field label="Website (optional)"><input value={regSite} onChange={(e) => setRegSite(e.target.value)} placeholder="https://…" /></Field>
            <button className="btn" data-testid="reg-submit" disabled={!regName || !w.account} onClick={register}>Register</button>
          </Card>
          <Card title="Issue an invoice" subtitle="Only the payee owner can invoice. The payout address is snapshotted.">
            {mine.length === 0 ? <p className="muted">This wallet owns no payees. Switch to <b>Merchant (Acme Ltd)</b> or register one.</p> : (
              <>
                <Field label="Payee"><select value={invPayee} onChange={(e) => setInvPayee(e.target.value)}>{mine.map((p) => <option key={String(p.id)} value={String(p.id)}>#{String(p.id)} {p.name}</option>)}</select></Field>
                <div className="row">
                  <Field label="Amount (tUSD8)"><input data-testid="inv-amount" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
                  <Field label="Due in (days)"><input value={days} onChange={(e) => setDays(e.target.value)} /></Field>
                </div>
                <Field label="Reference"><input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
                <button className="btn" data-testid="inv-submit" disabled={parseUsd8(amount) === null} onClick={issue}>Issue invoice</button>
                {lastInvoice && <p data-testid="inv-link">Share: <Link href={`/pay?invoice=${lastInvoice}`}>/pay?invoice={String(lastInvoice)}</Link></p>}
              </>
            )}
          </Card>
        </div>
      )}
      {w.dep?.deployed && (
        <Card title="Directory" subtitle={`${list.length} payees`} testId="directory">
          <table>
            <thead><tr><th>#</th><th>Name</th><th>Payout</th><th>Owner</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {list.map((p) => {
                const pending = p.pendingPayout !== '0x0000000000000000000000000000000000000000';
                return (
                  <tr key={String(p.id)}>
                    <td>{String(p.id)}</td><td><b>{p.name}</b></td><td><Addr value={p.payout} /></td><td><Addr value={p.owner} /></td>
                    <td>{!p.active ? <Chip>Deactivated</Chip> : pending ? <Chip tone="warn">Payout change in {duration(Number(p.pendingEffectiveAt - w.clock.now))}</Chip> : <Chip tone="good">Active</Chip>}</td>
                    <td><Link href={`/identity?payee=${p.id}`}>Identity →</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
