import { ABI, ERC20 } from './web3.js';

export async function loadPayees(pc, dep) {
  const n = await pc.readContract({ address: dep.registry, abi: ABI.registry, functionName: 'payeeCount' });
  const ids = Array.from({ length: Number(n) }, (_, i) => BigInt(i + 1));
  const ps = await Promise.all(ids.map((id) => pc.readContract({ address: dep.registry, abi: ABI.registry, functionName: 'getPayee', args: [id] })));
  return ps.map((p, i) => ({ id: ids[i], ...p }));
}

export async function loadInvoices(pc, dep) {
  const n = await pc.readContract({ address: dep.escrow, abi: ABI.escrow, functionName: 'invoiceCount' });
  const ids = Array.from({ length: Number(n) }, (_, i) => BigInt(i + 1));
  const inv = await Promise.all(ids.map((id) => pc.readContract({ address: dep.escrow, abi: ABI.escrow, functionName: 'getInvoice', args: [id] })));
  return inv.map((x, i) => ({ id: ids[i], ...x, status: Number(x.status), meta: dep.invoices?.[String(ids[i])] }));
}

export async function loadSessions(pc, dep) {
  const n = await pc.readContract({ address: dep.escrow, abi: ABI.escrow, functionName: 'sessionCount' });
  const ids = Array.from({ length: Number(n) }, (_, i) => BigInt(i + 1));
  const ss = await Promise.all(ids.map((id) => pc.readContract({ address: dep.escrow, abi: ABI.escrow, functionName: 'getSession', args: [id] })));
  return ss.map((s, i) => ({ id: ids[i], ...s }));
}

export async function loadEscrowParams(pc, dep) {
  const [coolingOff, payoutDelay] = await Promise.all([
    pc.readContract({ address: dep.escrow, abi: ABI.escrow, functionName: 'coolingOff' }),
    pc.readContract({ address: dep.registry, abi: ABI.registry, functionName: 'payoutChangeDelay' }),
  ]);
  return { coolingOff, payoutDelay };
}

export const tokenBalance = (pc, dep, who) => pc.readContract({ address: dep.token, abi: ERC20, functionName: 'balanceOf', args: [who] });
export const tokenAllowance = (pc, dep, who) => pc.readContract({ address: dep.token, abi: ERC20, functionName: 'allowance', args: [who, dep.escrow] });
