import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { resolveInside } from '../sandbox/paths.ts';

export function faultPoint(runDir: string, tool: string, env: NodeJS.ProcessEnv = process.env): void {
  if (env.REHEARSE_FAULT !== `after-effect:${tool}`) return;
  mkdirSync(runDir, { recursive: true });
  const marker = resolveInside(runDir, 'fault-fired');
  if (existsSync(marker)) return;
  const descriptor = openSync(marker, 'wx', 0o600);
  try { writeSync(descriptor, `${tool}\n`); fsyncSync(descriptor); }
  finally { closeSync(descriptor); }
  process.kill(process.pid, 'SIGKILL');
}
