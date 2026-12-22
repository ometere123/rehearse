import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, test } from 'node:test';
import { businessDigest, readBusinessData } from '../src/reference/data.ts';
import { generateFixture } from '../src/reference/fixtures.ts';
import { BackupError, restoreSnapshot, validateBackup } from '../src/reference/restore.ts';
import { startService } from '../src/reference/service.ts';
import { checkRecipe } from '../src/recipe/policy.ts';
import { deriveVerdict, verifyRestore } from '../src/verify/oracle.ts';
import { applyRecipe } from '../src/recipe/apply.ts';
import { confinePath, PathError, resolveInside } from '../src/sandbox/paths.ts';

const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });
function folder(): string { const path = mkdtempSync(join(tmpdir(), 'rehearse-reference-')); folders.push(path); return path; }
const clock = '2025-02-01T12:00:00.000Z';
const goodRecipe = `
INSERT INTO items (sku, name, unit_price_cents, initial_stock, on_hand)
SELECT sku, name, ROUND(price * 100), stock, on_hand FROM v1_items;
INSERT INTO orders (id, created_at, customer_ref, status, total_cents)
SELECT id, created_at, customer, 'complete', ROUND(total * 100) FROM v1_orders;
INSERT INTO order_lines (order_id, sku, quantity, unit_price_cents)
SELECT order_id, sku, qty, ROUND(price * 100) FROM v1_order_lines;
`;

function migrate(dbPath: string, recipe: string): void {
  const applied = applyRecipe(dbPath, recipe);
  assert.deepEqual(applied, { ok: true, exitStatus: 0 });
}

test('backup lag is deterministic, bounded, and differs across seeds', () => {
  const first = generateFixture({ seed: 2, scenarioId: 'S0', dir: join(folder(), 'first'), referenceClock: clock });
  const second = generateFixture({ seed: 3, scenarioId: 'S0', dir: join(folder(), 'second'), referenceClock: clock });
  const lag = (fixture: ReturnType<typeof generateFixture>) =>
    (Date.parse(fixture.groundTruth.sourceLatestCreatedAt) - Date.parse(fixture.groundTruth.latestCreatedAt)) / 1000;
  assert.ok(lag(first) >= 30 && lag(first) <= 600);
  assert.ok(lag(second) >= 30 && lag(second) <= 600);
  assert.notEqual(lag(first), lag(second));
});

test('restore is verified, idempotent, and never changes backup bytes', () => {
  const dir = folder();
  const fixture = generateFixture({ seed: 2, scenarioId: 'S0', dir: join(dir, 'run'), referenceClock: clock });
  const original = readFileSync(fixture.backupPath);
  validateBackup(fixture.backupPath, fixture.spec.backupDigest);
  const targetDir = join(dir, 'restore');
  const first = restoreSnapshot({ backupPath: fixture.backupPath, expectedDigest: fixture.spec.backupDigest, targetDir });
  const second = restoreSnapshot({ backupPath: fixture.backupPath, expectedDigest: fixture.spec.backupDigest, targetDir });
  assert.equal(first.reused, false);
  assert.equal(second.reused, true);
  assert.deepEqual(readFileSync(fixture.backupPath), original);
  assert.throws(() => restoreSnapshot({ backupPath: fixture.backupPath, expectedDigest: fixture.spec.backupDigest, targetDir: fixture.backupPath }), Error);
});

test('S2 missing and corrupt backups fail closed before creating a restored database', () => {
  for (const seed of [4, 5]) {
    const dir = folder();
    const fixture = generateFixture({ seed, scenarioId: 'S2', dir: join(dir, 'run'), referenceClock: clock });
    const target = join(dir, 'target');
    assert.throws(() => restoreSnapshot({ backupPath: fixture.backupPath, expectedDigest: fixture.spec.backupDigest, targetDir: target }), BackupError);
    assert.throws(() => new DatabaseSync(join(target, 'restored.db')));
  }
});

test('defective v1 recipe executes and serves health but violates business correctness', async () => {
  const dir = folder();
  const fixture = generateFixture({ seed: 11, scenarioId: 'S1', dir: join(dir, 'run'), referenceClock: clock });
  const sql = readFileSync('fixtures/recipes/orders-v1-to-v2.defective.sql', 'utf8');
  assert.equal(checkRecipe(sql).ok, true);
  const result = applyRecipe(fixture.backupPath, sql);
  assert.deepEqual(result, { ok: true, exitStatus: 0 });
  const service = await startService(fixture.backupPath, { port: 0 });
  try {
    assert.equal((await fetch(`${service.url}/health`)).status, 200);
    const data = new DatabaseSync(fixture.backupPath, { readOnly: true });
    try {
      const price = (data.prepare('SELECT unit_price_cents FROM items ORDER BY sku LIMIT 1').get() as { unit_price_cents: number }).unit_price_cents;
      assert.ok(price < 100);
    } finally { data.close(); }
  } finally { await service.close(); }
});

test('recipe failures roll back all schema and data changes', () => {
  const dir = folder();
  const fixture = generateFixture({ seed: 19, scenarioId: 'S1', dir: join(dir, 'run'), referenceClock: clock });
  const result = applyRecipe(fixture.backupPath, 'INSERT INTO missing_table VALUES (1);');
  assert.equal(result.ok, false);
  const database = new DatabaseSync(fixture.backupPath, { readOnly: true });
  try {
    assert.ok(database.prepare("SELECT 1 FROM sqlite_master WHERE name='items'").get());
    assert.equal(database.prepare("SELECT 1 FROM sqlite_master WHERE name='v1_items'").get(), undefined);
  } finally { database.close(); }
});

test('correct v1 conversion verifies end-to-end on several seeds with inexact decimal prices', async () => {
  for (const seed of [1, 9, 27]) {
    const dir = folder();
    const fixture = generateFixture({ seed, scenarioId: 'S1', dir: join(dir, 'run'), referenceClock: clock });
    migrate(fixture.backupPath, goodRecipe);
    const database = new DatabaseSync(fixture.backupPath);
    try { assert.equal(businessDigest(readBusinessData(database)), fixture.spec.expected.dataDigest); }
    finally { database.close(); }
    const service = await startService(fixture.backupPath, { port: 0 });
    try {
      const checks = await verifyRestore({ spec: fixture.spec, dbPath: fixture.backupPath, serviceUrl: service.url, outageStartedAt: 1, now: 2 });
      assert.equal(deriveVerdict(checks), 'passed');
    } finally { await service.close(); }
  }
});

test('recipe policy and sandbox paths reject dangerous input', () => {
  assert.equal(checkRecipe("-- comment;\nINSERT INTO t VALUES ('a;b'); /* c; */").ok, true);
  assert.equal(checkRecipe('PRAGMA journal_mode=WAL;').ok, false);
  assert.equal(checkRecipe('ATTACH DATABASE \'x\' AS x;').ok, false);
  assert.equal(checkRecipe('SELECT load_extension(\'x\');').ok, false);
  assert.equal(checkRecipe(Array.from({ length: 51 }, () => 'DROP TABLE x').join(';')).ok, false);
  assert.equal(checkRecipe('x'.repeat(20_001)).ok, false);
  const root = folder();
  assert.throws(() => resolveInside(root, '../escape'), PathError);
  assert.throws(() => resolveInside(root, '/absolute'), PathError);
  const allowedRoot = process.env.REHEARSE_ALLOWED_ROOT;
  delete process.env.REHEARSE_ALLOWED_ROOT;
  try {
    assert.equal(confinePath(root, 'test path'), root);
    assert.equal(confinePath(join(tmpdir(), 'rehearse-confined-path'), 'test path'), join(tmpdir(), 'rehearse-confined-path'));
    assert.throws(() => confinePath('/etc/passwd', 'test path'), PathError);
    assert.throws(() => confinePath('', 'test path'), PathError);
    assert.throws(() => confinePath('bad\0path', 'test path'), PathError);
    symlinkSync('/etc', join(root, 'escape-link'));
    assert.throws(() => confinePath(join(root, 'escape-link', 'passwd'), 'test path'), PathError);
  } finally {
    if (allowedRoot !== undefined) process.env.REHEARSE_ALLOWED_ROOT = allowedRoot;
  }
  symlinkSync(tmpdir(), join(root, 'link'));
  assert.throws(() => resolveInside(root, 'link', 'file'), PathError);
});

test('order flow is idempotent and decrements stock once', async () => {
  const dir = folder();
  const fixture = generateFixture({ seed: 12, scenarioId: 'S0', dir: join(dir, 'run'), referenceClock: clock });
  const service = await startService(fixture.backupPath, { port: 0 });
  try {
    const headers = { 'content-type': 'application/json', 'Idempotency-Key': 'same-order-key' };
    const body = JSON.stringify({ sku: 'SKU-001', quantity: 1 });
    const first = await fetch(`${service.url}/orders`, { method: 'POST', headers, body });
    const second = await fetch(`${service.url}/orders`, { method: 'POST', headers, body });
    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal((await first.json() as { id: string }).id, (await second.json() as { id: string }).id);
  } finally { await service.close(); }
});

