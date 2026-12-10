'use client';
import { useEffect, useMemo, useState } from 'react';
import { Card, Chip, Addr, Field, Progress, NotDeployed } from '@/components/ui.js';
import { useWeb3, useChainData, ABI } from '@/lib/web3.js';
import { loadInvoices, loadPayees, loadSessions } from '@/lib/reads.js';
import { decide } from '@/lib/policy.js';
import { COP } from '@/lib/cop.js';
import { usd8, parseUsd8, duration, short } from '@/lib/format.js';

export default function Agent() {
  const w = useWeb3();
  const agentBurner = w.burnerAccountFor?.('agent');
  const data = useChainData(async (pc, dep) => {
    const [sessions, payees, invoices] = await Promise.all([loadSessions(pc, dep), loadPayees(pc, dep), loadInvoices(pc, dep)]);
    return { sessions, payees, invoices };
  });
  const sessions = data.data?.sessions ?? [];
  const payees = data.data?.payees ?? [];
  const invoices = data.data?.invoices ?? [];
  const me = w.account?.address.toLowerCase();
  const mine = sessions.filter((s) => s.owner.toLowerCase() === me).reverse();

  // ---- create
  const [agentAddr, setAgentAddr] = useState('');
  const [payeeId, setPayeeId] = useState('1');
  const [budget, setBudget] = useState('100');
  const [cap, setCap] = useState('60');
  const [mins, setMins] = useState('60');
  useEffect(() => { if (!agentAddr && agentBurner) setAgentAddr(agentBurner.address); }, [agentBurner, agentAddr]);
  async function grant() {
    await w.runTx(`Grant agent session (${budget} budget, ${cap} cap)`, { address: w.dep.escrow, abi: ABI.escrow, functionName: 'grantSession',
      args: [agentAddr, BigInt(payeeId), parseUsd8(budget) ?? 0n, parseUsd8(cap) ?? 0n, w.chainNow + BigInt(Math.round(Number(mins) * 60))] });
  }
  const revoke = (s) => w.runTx(`Revoke session #${s.id}`, { address: w.dep.escrow, abi: ABI.escrow, functionName: 'revokeSession', args: [s.id] });

  // ---- in-browser agent pass (local chains, agent burner key)
  const agentSessions = sessions.filter((s) => agentBurner && s.agent.toLowerCase() === agentBurner.address.toLowerCase());
  const [sid, setSid] = useState('');
  const session = agentSessions.find((s) => String(s.id) === sid) ?? agentSessions[agentSessions.length - 1];
  const [book, setBook] = useState({});
  useEffect(() => {
    if (payees.length && Object.keys(book).length === 0) setBook(Object.fromEntries(payees.map((p) => [String(p.id), p.name === 'Acme Ltd'])));
  }, [payees]); // eslint-disable-line react-hooks/exhaustive-deps
  const [decisions, setDecisions] = useState([]);
  const [running, setRunning] = useState(false);

  async function runAgent() {
    if (!session) return;
    setRunning(true);
    const out = [];
    try {
      let spent = session.spent;
      const s = await w.publicClient.readContract({ address: w.dep.escrow, abi: ABI.escrow, functionName: 'getSession', args: [session.id] });
      for (const inv of invoices.filter((i) => i.status === 1)) {
        const p = payees.find((x) => x.id === inv.payeeId);
        const bookName = book[String(inv.payeeId)] ? p?.name : null; // the expected name comes from the approved book, never the invoice
        const cop = bookName ? Number(await w.publicClient.readContract({ address: w.dep.escrow, abi: ABI.escrow, functionName: 'preview', args: [inv.id, bookName] })) : undefined;
        const d = decide({ invoice: inv, session: { ...s, spent }, bookName, cop, now: w.chainNow });
        const row = { id: String(inv.id), ref: inv.meta?.ref ?? '', amount: usd8(inv.amount), payee: p?.name ?? `#${inv.payeeId}`, cop: cop === undefined ? '—' : COP[cop], reason: d.reason, action: d.pay ? 'pay' : 'skip' };
        if (d.pay) {
          const r = await w.runTx(`Agent pays #${inv.id} (${row.amount} tUSD8)`, { address: w.dep.escrow, abi: ABI.escrow, functionName: 'payAsAgent', args: [session.id, inv.id, bookName] }, { as: agentBurner });
          row.action = r.ok ? 'paid' : `refused: ${r.error?.name}`;
          if (r.ok) spent += inv.amount;
        }
        out.push(row);
        setDecisions([...out]);
      }
    } finally { setRunning(false); }
  }
  const refusedTarget = useMemo(() => {
    const row = decisions.find((r) => r.action === 'skip' && /book|cap|budget/.test(r.reason));
    return row && invoices.find((i) => String(i.id) === row.id);
  }, [decisions, invoices]);
  async function compromised() {
    const p = payees.find((x) => x.id === refusedTarget.payeeId);
    await w.runTx(`Compromised agent forces #${refusedTarget.id}`, { address: w.dep.escrow, abi: ABI.escrow, functionName: 'payAsAgent', args: [session.id, refusedTarget.id, p?.name ?? ''] }, { as: agentBurner, simulateOnly: true });
  }

  return (
    <>
      <div><h1>Agent sessions</h1><p className="muted">Let an AI bookkeeper pay invoices for you — but only inside an on-chain session: a total budget, a per-payment cap, an expiry, optionally one payee, exact name matches only, and a revoke button that works instantly.</p></div>
      <NotDeployed />
      {w.dep?.deployed && (
        <div className="grid">
          <Card title="Create a session" subtitle="Signed by the payer. The agent spends from your tUSD8 approval; you keep the recall right." testId="session-form">
            <Field label="Agent address" hint={agentBurner ? 'Prefilled with the local AP-agent burner.' : 'The agent’s wallet address.'}><input className="mono" data-testid="session-agent" value={agentAddr} onChange={(e) => setAgentAddr(e.target.value)} /></Field>
            <Field label="Allowed payee">
              <select data-testid="session-payee" value={payeeId} onChange={(e) => setPayeeId(e.target.value)}>
                <option value="0">Any registered payee</option>
                {payees.map((p) => <option key={String(p.id)} value={String(p.id)}>#{String(p.id)} {p.name}</option>)}
              </select>
            </Field>
            <div className="row">
              <Field label="Budget (tUSD8)"><input data-testid="session-budget" value={budget} onChange={(e) => setBudget(e.target.value)} /></Field>
              <Field label="Per payment cap"><input data-testid="session-cap" value={cap} onChange={(e) => setCap(e.target.value)} /></Field>
              <Field label="Expires in (min)"><input data-testid="session-mins" value={mins} onChange={(e) => setMins(e.target.value)} /></Field>
            </div>
            <button className="btn" data-testid="session-submit" disabled={!w.account || !agentAddr} onClick={grant}>Grant session</button>
          </Card>
          <Card title="AP agent" subtitle={agentBurner ? `Runs in this browser with the agent burner ${short(agentBurner.address)}` : 'Run the Node agent (agent/src/cli.js) against this chain'} testId="agent-runner">
            {!agentBurner ? <p className="muted">On Aevum Testnet the agent runs as the Node CLI with its own key: <code>node src/cli.js watch --config …</code></p> : (
              <>
                <Field label="Session">
                  <select value={session ? String(session.id) : ''} onChange={(e) => setSid(e.target.value)} data-testid="agent-session">
                    {agentSessions.length === 0 && <option value="">No session for this agent yet</option>}
                    {agentSessions.map((s) => <option key={String(s.id)} value={String(s.id)}>#{String(s.id)} · {usd8(s.budget - s.spent)} left{s.revoked ? ' · revoked' : ''}</option>)}
                  </select>
                </Field>
                <span className="field-label">Approved payee book</span>
                <div className="actions" style={{ marginTop: 6 }}>
                  {payees.map((p) => (
                    <label key={String(p.id)} className="chip" style={{ cursor: 'pointer' }}>
                      <input type="checkbox" checked={!!book[String(p.id)]} onChange={(e) => setBook({ ...book, [String(p.id)]: e.target.checked })} /> {p.name}
                    </label>
                  ))}
                </div>
                <p className="muted">The agent takes the expected name from this book only — never from invoice text — so a prompt-injected memo has nothing to steer.</p>
                <div className="actions">
                  <button className="btn" data-testid="agent-run" disabled={!session || running} onClick={runAgent}>{running ? 'Agent working…' : 'Run agent pass'}</button>
                  <button className="btn btn-ghost" data-testid="agent-compromised" disabled={!refusedTarget || !session} onClick={compromised} title="Skip the agent's own policy and ask the contract directly">Simulate compromised agent</button>
                </div>
              </>
            )}
          </Card>
        </div>
      )}
      {w.dep?.deployed && decisions.length > 0 && (
        <Card title="Agent decisions" subtitle="Every decision is logged; the contract re-checks the same limits." testId="decisions">
          <table className="log">
            <thead><tr><th>Invoice</th><th>Payee</th><th>Amount</th><th>Name check</th><th>Decision</th><th>Reason</th></tr></thead>
            <tbody>{decisions.map((d) => (
              <tr key={d.id} data-testid={`decision-${d.id}`} data-action={d.action}>
                <td>#{d.id} {d.ref}</td><td>{d.payee}</td><td>{d.amount}</td><td>{d.cop}</td>
                <td><Chip tone={d.action === 'paid' ? 'good' : d.action === 'skip' ? 'muted' : 'bad'}>{d.action}</Chip></td><td>{d.reason}</td>
              </tr>
            ))}</tbody>
          </table>
        </Card>
      )}
      {w.dep?.deployed && (
        <Card title="Your sessions" subtitle={mine.length ? 'Live spending updates every block.' : 'Sessions you grant appear here.'} testId="sessions">
          <div className="grid">
            {mine.map((s) => {
              const expired = s.expiresAt <= w.chainNow;
              const status = s.revoked ? ['Revoked', 'bad'] : expired ? ['Expired', 'muted'] : ['Active', 'good'];
              const pct = s.budget > 0n ? Number((s.spent * 100n) / s.budget) : 0;
              return (
                <div className="card" key={String(s.id)} data-testid={`session-${s.id}`} data-status={status[0]}>
                  <div className="card-head">
                    <div><h2>Session #{String(s.id)}</h2><p className="muted">Agent <Addr value={s.agent} /> · {s.payeeId === 0n ? 'any payee' : `payee #${s.payeeId} ${payees.find((p) => p.id === s.payeeId)?.name ?? ''}`}</p></div>
                    <Chip tone={status[1]}>{status[0]}</Chip>
                  </div>
                  <div className="row" style={{ alignItems: 'baseline' }}>
                    <div><div className="amount" data-testid="session-spent">{usd8(s.spent)} <small>of {usd8(s.budget)} tUSD8 spent</small></div></div>
                  </div>
                  <Progress value={s.spent} max={s.budget} tone={pct > 80 ? 'bad' : pct > 50 ? 'warn' : 'brand'} testId="session-progress" />
                  <dl className="kv" style={{ marginTop: 12 }}>
                    <dt>Remaining</dt><dd>{usd8(s.revoked || expired ? 0n : s.budget - s.spent)} tUSD8</dd>
                    <dt>Per payment cap</dt><dd>{usd8(s.perPaymentMax)} tUSD8</dd>
                    <dt>Expires</dt><dd>{expired ? 'expired' : `in ${duration(Number(s.expiresAt - w.chainNow))}`}</dd>
                  </dl>
                  <div className="actions">
                    <button className="btn btn-danger" data-testid={`revoke-${s.id}`} disabled={s.revoked || expired} onClick={() => revoke(s)}>Revoke now</button>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </>
  );
}
