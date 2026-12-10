'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { NETWORKS, useWeb3 } from '@/lib/web3.js';
import { BURNERS, BURNER_ROLES } from '@/lib/burners.js';
import { short } from '@/lib/format.js';
import { TxLink } from './ui.js';

const NAV = [
  ['/', 'Overview'], ['/payees', 'Payees'], ['/pay', 'Pay'], ['/escrow', 'Cooling-off'], ['/agent', 'Agent sessions'], ['/identity', 'Identity'],
];

export default function Shell({ children }) {
  const path = usePathname();
  const w = useWeb3();
  const [err, setErr] = useState(null);
  return (
    <div className="app">
      <header className="topbar">
        <Link href="/" className="brand"><span className="logo">✓</span> PayeeSure</Link>
        <nav className="nav">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} className={path === href ? 'active' : ''} data-testid={`nav-${label.split(' ')[0].toLowerCase()}`}>{label}</Link>
          ))}
        </nav>
        <div className="wallet">
          <select aria-label="Network" data-testid="network-select" value={w.networkKey ?? ''} onChange={(e) => w.setNetworkKey(e.target.value)}>
            {Object.entries(NETWORKS).map(([k, n]) => <option key={k} value={k}>{n.label}</option>)}
          </select>
          {w.dep?.burner ? (
            <select aria-label="Wallet" data-testid="role-select" value={w.mode === 'burner' ? w.role : 'injected'}
              onChange={(e) => { if (e.target.value === 'injected') w.connectInjected().catch((x) => setErr(x.message)); else { w.setMode('burner'); w.setRole(e.target.value); } }}>
              {BURNER_ROLES.map((r) => <option key={r} value={r}>Burner · {BURNERS[r].label}</option>)}
              <option value="injected">Browser wallet…</option>
            </select>
          ) : (
            <button className="btn btn-small" onClick={() => w.connectInjected().catch((x) => setErr(x.message))} data-testid="connect">
              {w.account ? short(w.account.address) : 'Connect wallet'}
            </button>
          )}
          <span className={`dot ${w.clock.ok ? 'dot-ok' : 'dot-bad'}`} title={w.clock.ok ? `block ${w.clock.block}` : 'RPC unreachable'} />
        </div>
      </header>
      {err && <div className="toast" onClick={() => setErr(null)}>{err}</div>}
      <main className="main">{children}</main>
      <aside className="activity" data-testid="activity">
        <h3>Activity</h3>
        {w.activity.length === 0 && <p className="muted">Transactions and refusals appear here.</p>}
        <ul>
          {w.activity.map((a) => (
            <li key={a.id} className={`act act-${a.state}`} data-testid="activity-item" data-state={a.state} data-error={a.error ?? ''}>
              <div className="act-top"><span>{a.label}</span><span className="muted">{a.at}</span></div>
              {a.note && <div className="act-note">{a.note}</div>}
              {a.hash && <TxLink hash={a.hash} />}
            </li>
          ))}
        </ul>
      </aside>
      <footer className="footer">
        <span>{w.dep?.chainId ? `${NETWORKS[w.networkKey]?.label} · chain ${w.dep.chainId} · block ${w.clock.block}` : '…'}</span>
        <span>{w.account ? `${w.mode === 'burner' ? 'Burner' : 'Wallet'} ${short(w.account.address)}` : 'No wallet'}</span>
      </footer>
    </div>
  );
}
