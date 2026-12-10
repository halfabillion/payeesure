export const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—');
export function usd8(units) {
  if (units === undefined || units === null) return '—';
  const v = BigInt(units);
  const whole = v / 1_000_000n;
  const frac = (v % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${whole.toLocaleString('en-GB')}${frac ? `.${frac.slice(0, 2).padEnd(2, '0')}` : ''}`;
}
export function parseUsd8(text) {
  const t = String(text ?? '').trim();
  if (!/^\d+(\.\d{0,6})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  return BigInt(w) * 1_000_000n + BigInt(f.padEnd(6, '0'));
}
export function duration(sec) {
  let s = Math.max(0, Number(sec));
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(Math.floor(s)).padStart(2, '0')}`;
}
export const STATUS = ['None', 'Open', 'Held in escrow', 'Released', 'Cancelled', 'Recalled'];
export const STATUS_KEY = ['none', 'open', 'held', 'released', 'cancelled', 'recalled'];
