import { readFileSync, existsSync, unlinkSync } from 'node:fs';
export default async function () {
  const f = '/tmp/payeesure-web-anvil.pid';
  if (existsSync(f)) { try { process.kill(Number(readFileSync(f, 'utf8'))); } catch {} unlinkSync(f); }
}
