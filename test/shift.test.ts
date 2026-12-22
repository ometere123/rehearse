import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { afterEach, test } from 'node:test';
import { countModelCalls, runShift } from '../src/shift/shift.ts';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function temp(): string { const root = mkdtempSync(join(tmpdir(), 'rehearse-shift-test-')); roots.push(root); return root; }

test('model calls count every non-Tirion spend source', () => {
  assert.equal(countModelCalls([{ source: 'live', count: 3 }, { source: 'tirion', count: 2 }]), 3);
});

test('compressed local shift includes a resumed S3 cycle and writes auditable summary', async () => {
  const out = join(temp(), 'shift');
  const summary = await runShift({ hours: 0.004, intervalMin: 0.05, out, mode: 'local', id: 'compressed-test', budgetUsd: 1 });
  const state = JSON.parse(readFileSync(join(out, 'state.json'), 'utf8')) as { cycles: { scenario: string; resumed: boolean; signal?: string; asExpected: boolean; duplicateEffects: number | null; modelCalls: number; tirionSessions: number; falsePass: boolean; unverifiedPass: boolean; candidate?: string; sonar?: { state: string; revision: string | null } }[] };
  assert.ok(state.cycles.length >= 3);
  assert.ok(state.cycles.some((cycle) => cycle.scenario === 'S3' && cycle.resumed));
  assert.equal(state.cycles.find((cycle) => cycle.scenario === 'S3')?.signal, 'SIGKILL');
  assert.equal(summary.cyclesByStatus.passed, 2);
  const plainPass = state.cycles.find((cycle) => cycle.scenario === 'S0');
  const candidatePass = state.cycles.find((cycle) => cycle.scenario === 'S1');
  assert.equal(plainPass?.falsePass, false);
  assert.equal(plainPass?.unverifiedPass, false);
  assert.equal(plainPass?.modelCalls, 0);
  assert.equal(plainPass?.tirionSessions, 0);
  assert.equal(plainPass?.duplicateEffects, 0);
  assert.ok(candidatePass?.asExpected);
  assert.equal(candidatePass?.candidate, 'none');
  assert.equal(candidatePass?.sonar?.state, 'not_run');
  assert.match(readFileSync(join(out, 'shift.log'), 'utf8'), /verdict=(?:passed|failed) restoreChecks=\d+\/\d+/);
  assert.match(readFileSync(join(out, 'shift.log'), 'utf8'), /asExpected=true candidate=none/);
  assert.doesNotMatch(readFileSync(join(out, 'shift.log'), 'utf8'), / checks=/);
  assert.ok(state.cycles.every((cycle) => cycle.duplicateEffects === 0 || cycle.duplicateEffects === null));
  const effectCounts = state.cycles.map((cycle) => cycle.duplicateEffects);
  assert.equal(summary.duplicateCommittedEffects, effectCounts.includes(null) ? null : effectCounts.reduce<number>((sum, count) => sum + (count ?? 0), 0));
  assert.equal(existsSync(join(out, 'morning-report.md')), true);
  assert.equal(existsSync(join(out, 'shift-summary.json')), true);
});

test('SIGTERM is persisted as a stopped shift', async () => {
  const root = temp();
  const out = join(root, 'stopped');
  const child = spawn(process.execPath, ['src/cli.ts', 'shift', '--hours', '1.5', '--interval-min', '0.05', '--out', out, '--mode', 'local', '--id', 'term-test'], {
    cwd: resolve('.'), env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = ''; let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (part: string) => { stdout += part; });
  child.stderr.setEncoding('utf8').on('data', (part: string) => { stderr += part; });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const logPath = join(out, 'shift.log');
    if (existsSync(logPath) && readFileSync(logPath, 'utf8').includes('cycle=1')) break;
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
  child.kill('SIGTERM');
  const code = await new Promise<number>((resolveExit, reject) => {
    const watchdog = setTimeout(() => child.kill('SIGKILL'), 45_000);
    child.once('error', (error) => { clearTimeout(watchdog); reject(error); });
    child.once('close', (status) => { clearTimeout(watchdog); resolveExit(status ?? 1); });
  });
  assert.equal(code, 0, stderr || stdout);
  const report = JSON.parse(readFileSync(join(out, 'shift-summary.json'), 'utf8')) as { stopped: string };
  assert.equal(report.stopped, 'SIGTERM');
});
