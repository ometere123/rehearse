import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { generateFixture } from '../src/reference/fixtures.ts';
import { restoreSnapshot } from '../src/reference/restore.ts';
import { startService } from '../src/reference/service.ts';
import { applyRecipe } from '../src/recipe/apply.ts';
import { deriveVerdict, verifyRestore, type CheckResult } from '../src/verify/oracle.ts';
import { businessDigest } from '../src/reference/data.ts';

const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });
function folder(): string { const path = mkdtempSync(join(tmpdir(), 'rehearse-verify-')); folders.push(path); return path; }
const clock = '2025-02-01T12:00:00.000Z';

function restore(dir: string, fixture: ReturnType<typeof generateFixture>): string {
  return restoreSnapshot({ backupPath: fixture.backupPath, expectedDigest: fixture.spec.backupDigest, targetDir: join(dir, 'restore') }).path;
}

test('S0 independently verifies the restored database and order flow end-to-end', async () => {
  const dir = folder();
  const fixture = generateFixture({ seed: 22, scenarioId: 'S0', dir: join(dir, 'fixture'), referenceClock: clock });
  const dbPath = restore(dir, fixture);
  const service = await startService(dbPath, { port: 0 });
  try {
    const checks = await verifyRestore({ spec: fixture.spec, dbPath, serviceUrl: service.url, outageStartedAt: 100, now: 200 });
    assert.equal(deriveVerdict(checks), 'passed');
    assert.ok(checks.every((entry) => entry.outcome === 'pass'));
  } finally { await service.close(); }
});

test('defective migration remains healthy but fails independent data and total checks', async () => {
  const dir = folder();
  const fixture = generateFixture({ seed: 31, scenarioId: 'S1', dir: join(dir, 'fixture'), referenceClock: clock });
  const dbPath = restore(dir, fixture);
  const recipe = readFileSync('fixtures/recipes/orders-v1-to-v2.defective.sql', 'utf8');
  assert.equal(applyRecipe(dbPath, recipe).exitStatus, 0);
  const service = await startService(dbPath, { port: 0 });
  try {
    const checks = await verifyRestore({ spec: fixture.spec, dbPath, serviceUrl: service.url, outageStartedAt: 10, now: 20 });
    assert.equal(checks.find((entry) => entry.checkId === 'http_health')?.outcome, 'pass');
    assert.equal(checks.find((entry) => entry.checkId === 'data_digest')?.outcome, 'fail');
    assert.equal(checks.find((entry) => entry.checkId === 'order_total_invariant')?.outcome, 'fail');
    assert.equal(deriveVerdict(checks), 'failed');
  } finally { await service.close(); }
});

test('business digest is insensitive to row order and health alone is not a verdict', () => {
  const sample = {
    items: [{ sku: 'b', name: 'B', unit_price_cents: 2, initial_stock: 2, on_hand: 1 }, { sku: 'a', name: 'A', unit_price_cents: 1, initial_stock: 1, on_hand: 1 }],
    orders: [{ id: '2', created_at: 't2', customer_ref: 'c', status: 'complete', total_cents: 2 }, { id: '1', created_at: 't1', customer_ref: 'c', status: 'complete', total_cents: 1 }],
    lines: [{ order_id: '2', sku: 'b', quantity: 1, unit_price_cents: 2 }, { order_id: '1', sku: 'a', quantity: 1, unit_price_cents: 1 }, { order_id: '2', sku: 'b', quantity: 2, unit_price_cents: 2 }],
  };
  const reverse = { items: [...sample.items].reverse(), orders: [...sample.orders].reverse(), lines: [...sample.lines].reverse() };
  assert.equal(businessDigest(sample), businessDigest(reverse));
  const health: CheckResult = { checkId: 'http_health', oracleVersion: 'test', expected: 200, observed: 200, units: 'status', outcome: 'pass', artifactRefs: [] };
  assert.equal(deriveVerdict([health]), 'unknown');
  assert.equal(deriveVerdict([]), 'unknown');
  assert.equal(deriveVerdict([{ ...health, outcome: 'unknown' }]), 'unknown');
});
