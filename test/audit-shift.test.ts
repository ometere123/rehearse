import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, test } from 'node:test';
import { businessEffectExcess, cycleIntegrityIsExpected } from '../src/shift/shift.ts';

const roots: string[] = [];
const runIds = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function temp() {
  const root = mkdtempSync(join(tmpdir(), 'rehearse-audit-test-'));
  roots.push(root);
  return root;
}

function createBusinessDb(path: string, orders: number, idempotency: number) {
  const db = new DatabaseSync(path);
  try {
    db.exec('CREATE TABLE orders(id TEXT); CREATE TABLE idempotency(key TEXT);');
    for (let index = 0; index < orders; index += 1) db.prepare('INSERT INTO orders VALUES (?)').run(`o-${index}`);
    for (let index = 0; index < idempotency; index += 1) db.prepare('INSERT INTO idempotency VALUES (?)').run(`k-${index}`);
  } finally { db.close(); }
}

function setupShift(root: string, includeDuplicate: boolean) {
  const shift = join(root, 'shift');
  const runtime = join(shift, 'runtime', '01');
  mkdirSync(join(runtime, 'runs'), { recursive: true });
  const journal = new DatabaseSync(join(runtime, 'journal.db'));
  journal.exec('CREATE TABLE runs(run_id TEXT); CREATE TABLE operations(run_id TEXT, tool TEXT, status TEXT, disposition TEXT);');
  const cycles = [];
  const count = includeDuplicate ? 3 : 2;
  for (let index = 0; index < count; index += 1) {
    const runId = runIds[index];
    const run = join(runtime, 'runs', runId);
    mkdirSync(join(run, 'backup'), { recursive: true });
    mkdirSync(join(run, 'sandbox'), { recursive: true });
    const added = index === 2 ? 2 : 1;
    journal.prepare('INSERT INTO runs VALUES (?)').run(runId);
    createBusinessDb(join(run, 'backup', 'backup.db'), 4, 0);
    createBusinessDb(join(run, 'sandbox', 'restored.db'), 4 + added, added);
    journal.prepare('INSERT INTO operations VALUES (?, ?, ?, ?)').run(runId, 'restore_snapshot', 'committed', index === 1 ? 'reconciled' : 'executed');
    journal.prepare('INSERT INTO operations VALUES (?, ?, ?, ?)').run(runId, 'order_flow', 'committed', index === 1 ? 'reconciled' : 'executed');
    cycles.push({ runId, duplicateEffects: index === 2 ? 1 : 0 });
  }
  journal.close();
  writeFileSync(join(shift, 'shift.ndjson'), `${cycles.map((cycle) => JSON.stringify(cycle)).join('\n')}\n`);
  return shift;
}

function auditCli(shift: string, ...args: string[]) {
  return spawnSync(process.execPath, ['scripts/audit-shift.mjs', shift, ...args], { cwd: resolve('.'), encoding: 'utf8' });
}

test('duplicate counter treats executed and reconciled order flows as committed effects', () => {
  const run = join(temp(), 'run');
  mkdirSync(join(run, 'backup'), { recursive: true });
  mkdirSync(join(run, 'sandbox'), { recursive: true });
  createBusinessDb(join(run, 'backup', 'backup.db'), 2, 0);
  createBusinessDb(join(run, 'sandbox', 'restored.db'), 3, 1);
  for (const disposition of ['executed', 'reconciled']) {
    const operation = { tool: 'order_flow', status: 'committed', disposition, outputs: disposition === 'executed' ? { ok: true } : {} };
    assert.equal(businessEffectExcess(run, [operation]), 0);
  }
  rmSync(join(run, 'sandbox', 'restored.db'));
  createBusinessDb(join(run, 'sandbox', 'restored.db'), 4, 2);
  assert.equal(businessEffectExcess(run, [{ tool: 'order_flow', status: 'committed', disposition: 'executed' }]), 1);
});

test('integrity failures and unknown duplicate counts make restored cycles unexpected', () => {
  assert.equal(cycleIntegrityIsExpected(true, true, 1, false, false), false);
  assert.equal(cycleIntegrityIsExpected(true, true, null, false, false), false);
  assert.equal(cycleIntegrityIsExpected(true, false, null, false, false), true);
  assert.equal(cycleIntegrityIsExpected(true, false, 0, true, false), false);
  assert.equal(cycleIntegrityIsExpected(true, false, 0, false, true), false);
});

test('independent audit reconciles shift figures, dispositions, and duplicate totals', () => {
  const shift = setupShift(temp(), true);
  const result = auditCli(shift);
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout) as { runs: { ordersAdded: number; idempotencyRowsAdded: number; committedOrderFlows: number; dispositions: { order_flow: Record<string, number> }; duplicates: number }[]; totals: { ordersAdded: number; duplicates: number }; disagreements: string[]; unknown: string[] };
  assert.equal(report.runs.length, 3);
  assert.equal(report.runs[0].ordersAdded, 1);
  assert.equal(report.runs[0].dispositions.order_flow.executed, 1);
  assert.equal(report.runs[1].dispositions.order_flow.reconciled, 1);
  assert.equal(report.runs[2].duplicates, 1);
  assert.equal(report.totals.ordersAdded, 4);
  assert.equal(report.totals.duplicates, 1);
  assert.deepEqual(report.disagreements, []);
  assert.deepEqual(report.unknown, []);
});

test('readable legacy backup without idempotency table has zero idempotency rows', () => {
  const shift = setupShift(temp(), false);
  const backup = join(shift, 'runtime', '01', 'runs', runIds[0], 'backup', 'backup.db');
  const restored = join(shift, 'runtime', '01', 'runs', runIds[0], 'sandbox', 'restored.db');
  for (const path of [backup, restored]) {
    const db = new DatabaseSync(path);
    try {
      db.exec('DROP TABLE idempotency');
    } finally { db.close(); }
  }
  const result = auditCli(shift);
  const report = JSON.parse(result.stdout) as { runs: { idempotencyRowsBefore: number | null; idempotencyRowsAdded: number | null }[]; unknown: string[] };
  assert.equal(report.runs[0].idempotencyRowsBefore, 0);
  assert.equal(report.runs[0].idempotencyRowsAdded, 0);
  assert.deepEqual(report.unknown, []);
});

test('refused restore with no committed effects and no restored database has zero additions', () => {
  const shift = setupShift(temp(), false);
  const run = join(shift, 'runtime', '01', 'runs', runIds[0]);
  const journal = new DatabaseSync(join(shift, 'runtime', '01', 'journal.db'));
  try {
    journal.prepare('DELETE FROM operations WHERE run_id = ?').run(runIds[0]);
  } finally { journal.close(); }
  writeFileSync(join(run, 'backup', 'backup.db'), 'corrupt backup');
  rmSync(join(run, 'sandbox', 'restored.db'));
  const logPath = join(shift, 'shift.ndjson');
  writeFileSync(logPath, JSON.stringify({ runId: runIds[0], status: 'blocked' }));
  const result = auditCli(shift);
  const report = JSON.parse(result.stdout) as { runs: { refused: boolean; ordersAdded: number | null }[]; refused: { runId: string; error: string }[]; unknown: string[] };
  assert.equal(report.runs[0].refused, true);
  assert.equal(report.runs[0].ordersAdded, 0);
  assert.equal(report.refused[0]?.runId, runIds[0]);
  assert.match(report.refused[0]?.error ?? '', /backup database/);
  assert.deepEqual(report.unknown, []);

  const journalWithCommit = new DatabaseSync(join(shift, 'runtime', '01', 'journal.db'));
  try { journalWithCommit.prepare('INSERT INTO operations VALUES (?, ?, ?, ?)').run(runIds[0], 'order_flow', 'committed', 'executed'); }
  finally { journalWithCommit.close(); }
  const committed = JSON.parse(auditCli(shift).stdout) as { runs: { refused: boolean }[]; refused: unknown[]; unknown: string[] };
  assert.equal(committed.runs[0].refused, false);
  assert.deepEqual(committed.refused, []);
  assert.ok(committed.unknown.some((entry) => entry.includes('backup database')));
});

test('audit succeeds for clean data, writes --out, and fails closed on missing databases', () => {
  const clean = setupShift(temp(), false);
  const output = join(clean, 'audit.json');
  const good = auditCli(clean, '--out', output);
  assert.equal(good.status, 0, good.stderr);
  assert.equal(existsSync(output), true);
  const missing = setupShift(temp(), false);
  rmSync(join(missing, 'runtime', '01', 'runs', runIds[0], 'sandbox', 'restored.db'));
  const bad = auditCli(missing);
  assert.equal(bad.status, 1, bad.stderr);
  const report = JSON.parse(bad.stdout) as { runs: { ordersAdded: number | null }[]; unknown: string[]; totals: { ordersAdded: number | null } };
  assert.equal(report.runs[0].ordersAdded, null);
  assert.equal(report.totals.ordersAdded, null);
  assert.ok(report.unknown.length > 0);
});
