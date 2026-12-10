'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { decodeAbiParameters } from 'viem';
import { Card, Chip, Addr, Field, NotDeployed } from '@/components/ui.js';
import { useWeb3, useChainData, ABI } from '@/lib/web3.js';
import { loadPayees } from '@/lib/reads.js';
import { usd8, duration } from '@/lib/format.js';

function IdentityInner() {
  const w = useWeb3();
  const router = useRouter();
  const params = useSearchParams();
  const payeeId = BigInt(params.get('payee') || '1');
  const payees = useChainData(loadPayees);
  const [showJson, setShowJson] = useState(false);
  const id = useChainData(async (pc, dep) => {
    if (!dep.identity) return null;
    const call = (functionName, args = []) => pc.readContract({ address: dep.identity, abi: ABI.identity, functionName, args });
    const [owner, json, uri, registryId, rep, locked] = await Promise.all([
      call('ownerOf', [payeeId]), call('registrationJson', [payeeId]), call('agentURI', [payeeId]), call('agentRegistry'),
      call('getMetadata', [payeeId, 'reputation']), call('locked', [payeeId]),
    ]);
    const [paid, released, recalled, volume] = decodeAbiParameters([{ type: 'uint64' }, { type: 'uint64' }, { type: 'uint64' }, { type: 'uint128' }], rep);
    return { owner, reg: JSON.parse(json), uri, registryId, paid, released, recalled, volume, locked };
  }, [String(payeeId)]);
  const p = payees.data?.find((x) => x.id === payeeId);
  const d = id.data;
  const settled = d ? d.released + d.recalled : 0n;
  const rate = d && settled > 0n ? Math.round(Number((d.released * 1000n) / settled) / 10) : null;
  const pending = p && p.pendingPayout !== '0x0000000000000000000000000000000000000000';

  return (
    <>
      <div><h1>Identity &amp; reputation</h1><p className="muted">Each payee is exposed as a non-transferable ERC-721 identity with a fully on-chain ERC-8004 registration file — so wallets, agents and explorers can discover who they are paying and how that payee has settled before.</p></div>
      <NotDeployed />
      {w.dep?.deployed && (
        <Field label="Payee">
          <select data-testid="identity-select" value={String(payeeId)} onChange={(e) => router.push(`/identity?payee=${e.target.value}`)} style={{ maxWidth: 360 }}>
            {(payees.data ?? []).map((x) => <option key={String(x.id)} value={String(x.id)}>#{String(x.id)} {x.name}</option>)}
          </select>
        </Field>
      )}
      {id.error && <div className="empty">No identity for payee #{String(payeeId)}.</div>}
      {d && p && (
        <div className="grid">
          <div className="idcard" data-testid="idcard">
            <p className="muted" style={{ margin: 0 }}>ERC-8004 agent #{String(payeeId)} · {d.locked ? 'non-transferable' : ''}</p>
            <h2 data-testid="id-name">{d.reg.name}</h2>
            <div style={{ display: 'flex', gap: 8, margin: '8px 0 14px', flexWrap: 'wrap', position: 'relative', zIndex: 1 }}>
              <Chip tone={d.reg.active ? 'good' : 'bad'}>{d.reg.active ? 'Active' : 'Deactivated'}</Chip>
              {pending ? <Chip tone="warn">Payout change pending · {duration(Number(p.pendingEffectiveAt - w.chainNow))}</Chip> : <Chip tone="brand">Payout stable</Chip>}
              <Chip tone="brand">supportedTrust: {d.reg.supportedTrust.join(', ')}</Chip>
            </div>
            <dl className="kv" style={{ position: 'relative', zIndex: 1 }}>
              <dt>agentWallet</dt><dd><Addr value={d.reg.payeesure.agentWallet} /></dd>
              <dt>Owner</dt><dd><Addr value={d.owner} /></dd>
              <dt>agentRegistry</dt><dd className="mono" data-testid="id-registry">{d.registryId}</dd>
              <dt>Web</dt><dd>{d.reg.services[0]?.endpoint ?? '—'}</dd>
            </dl>
            <div className="metrics" data-testid="metrics">
              <div className="metric"><div className="v" data-testid="m-paid">{String(d.paid)}</div><div className="k">Paid into escrow</div></div>
              <div className="metric"><div className="v" data-testid="m-released">{String(d.released)}</div><div className="k">Released</div></div>
              <div className="metric"><div className="v" data-testid="m-recalled">{String(d.recalled)}</div><div className="k">Recalled by payers</div></div>
              <div className="metric"><div className="v">{usd8(d.volume)}</div><div className="k">tUSD8 settled</div></div>
            </div>
          </div>
          <Card title="Reputation" subtitle="Derived from settlement history in the escrow — not self-reported.">
            <div className="amount">{rate === null ? '—' : `${rate}%`} <small>of settled payments kept (not recalled)</small></div>
            <p className="muted">A high recall rate is a warning sign: payers pulled money back during cooling-off. New payees start with no history.</p>
            <div className="actions">
              <button className="btn btn-ghost" onClick={() => setShowJson((s) => !s)} data-testid="toggle-json">{showJson ? 'Hide' : 'Show'} ERC-8004 registration file</button>
              <button className="btn btn-ghost" onClick={() => navigator.clipboard?.writeText(d.uri)}>Copy agentURI</button>
            </div>
            {showJson && <pre className="json" data-testid="reg-json">{JSON.stringify(d.reg, null, 2)}</pre>}
          </Card>
        </div>
      )}
    </>
  );
}

export default function Identity() {
  return <Suspense fallback={<div className="empty">Loading…</div>}><IdentityInner /></Suspense>;
}
