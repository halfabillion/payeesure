'use client';
import { COP_INFO } from '@/lib/cop.js';
import { short } from '@/lib/format.js';
import { useWeb3 } from '@/lib/web3.js';

export function Card({ title, subtitle, children, actions, className = '', testId }) {
  return (
    <section className={`card ${className}`} data-testid={testId}>
      {(title || actions) && (
        <header className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p className="muted">{subtitle}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Chip({ tone = 'muted', children, testId }) {
  return <span className={`chip chip-${tone}`} data-testid={testId}>{children}</span>;
}

export function CopBanner({ result, registeredName, testId = 'cop-banner' }) {
  if (!result) return null;
  const info = COP_INFO[result];
  return (
    <div className={`banner banner-${info.tone}`} data-testid={testId} data-cop={result} role="status">
      <div className="banner-icon" aria-hidden>{info.tone === 'good' ? '✓' : info.tone === 'warn' ? '!' : info.tone === 'bad' ? '✕' : '?'}</div>
      <div>
        <strong>{info.title}</strong>
        <p>{info.body}</p>
        {result === 'CloseMatch' && registeredName && <p>The registered name is <b>“{registeredName}”</b>.</p>}
      </div>
    </div>
  );
}

export function Addr({ value, testId }) {
  const { explorerAddr } = useWeb3();
  if (!value) return <span className="mono">—</span>;
  const link = explorerAddr(value);
  return link
    ? <a className="mono" href={link} target="_blank" rel="noreferrer" title={value} data-testid={testId}>{short(value)}</a>
    : <span className="mono" title={value} data-testid={testId}>{short(value)}</span>;
}

export function TxLink({ hash }) {
  const { explorerTx } = useWeb3();
  if (!hash) return null;
  const link = explorerTx(hash);
  return link ? <a className="mono" href={link} target="_blank" rel="noreferrer">{hash.slice(0, 10)}…</a> : <span className="mono" title={hash}>{hash.slice(0, 10)}…</span>;
}

export function Progress({ value, max, tone = 'brand', testId }) {
  const pct = max > 0n ? Number((BigInt(value) * 10000n) / BigInt(max)) / 100 : 0;
  return (
    <div className="progress" data-testid={testId} aria-valuenow={pct} role="progressbar">
      <div className={`progress-bar progress-${tone}`} style={{ width: `${Math.min(100, pct)}%` }} />
    </div>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function NotDeployed() {
  const { dep, networkKey } = useWeb3();
  if (!dep) return <div className="empty">Loading network…</div>;
  if (dep.deployed) return null;
  return (
    <div className="empty" data-testid="not-deployed">
      <h3>PayeeSure is not deployed on this network yet</h3>
      {networkKey === 'aevum'
        ? <p>The Aevum Testnet deployment is pending faucet funding. Switch to <b>Local</b> or <b>Fork</b> to try the full flow.</p>
        : <p>Start anvil and run <code>npm run seed:{networkKey}</code> in <code>web/</code>, then reload.</p>}
    </div>
  );
}
