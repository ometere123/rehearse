import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { resolveInside } from '../sandbox/paths.ts';

export function faultPoint(runDir: string, tool: string, env: NodeJS.ProcessEnv = process.env): void {
  const fault = env.REHEARSE_FAULT;
  if (fault !== `after-effect:${tool}` && fault !== `pause-after-effect:${tool}`) return;
  mkdirSync(runDir, { recursive: true });
  const marker = resolveInside(runDir, 'fault-fired');
  if (existsSync(marker)) return;
  const descriptor = openSync(marker, 'wx', 0o600);
  try { writeSync(descriptor, `${tool}\n`); fsyncSync(descriptor); }
  finally { closeSync(descriptor); }
  if (fault.startsWith('pause-after-effect:')) {
    for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);
  }
  process.kill(process.pid, 'SIGKILL');
}
