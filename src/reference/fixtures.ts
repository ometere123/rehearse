import { mkdirSync, openSync, closeSync, writeSync, unlinkSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { digestJson, sha256 } from '../domain/canonical.ts';
import type { Operation, RecoverySpec } from '../domain/spec.ts';
import { confinePath, resolveInside } from '../sandbox/paths.ts';
import { businessDigest, readBusinessData } from './data.ts';
import { createSchemaV1, createSchemaV2 } from './schema.ts';

export interface FixtureInput { seed: number; scenarioId: 'S0' | 'S1' | 'S2' | 'S3'; dir: string; referenceClock: string }
export interface GroundTruth {
  dataDigest: string; orders: number; lines: number; items: number;
  latestOrderId: string; latestCreatedAt: string; sourceLatestCreatedAt: string;
}
export interface GeneratedFixture { spec: RecoverySpec; groundTruth: GroundTruth; backupPath: string; sourcePath: string }

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x1_0000_0000; };
}

function createDatabase(path: string, version: 1 | 2, clock: string, seed: number, orderCount: number): void {
  const database = new DatabaseSync(confinePath(path, 'fixture database path'));
  try {
    if (version === 1) createSchemaV1(database); else createSchemaV2(database);
    const prices = [1999, 29, 435, 115, 799, 1250];
    const randomValue = random(seed);
    for (let index = 0; index < 6; index += 1) {
      const sku = `SKU-${String(index + 1).padStart(3, '0')}`;
      const cents = prices[index] as number;
      const name = `Fictional item ${index + 1}`;
      if (version === 1) database.prepare('INSERT INTO items VALUES (?, ?, ?, ?, ?)').run(sku, name, cents / 100, 100, 100);
      else database.prepare('INSERT INTO items VALUES (?, ?, ?, ?, ?)').run(sku, name, cents, 100, 100);
    }
    for (let index = 0; index < orderCount; index += 1) {
      const itemIndex = Math.floor(randomValue() * 6);
      const sku = `SKU-${String(itemIndex + 1).padStart(3, '0')}`;
      const quantity = 1 + Math.floor(randomValue() * 3);
      const price = prices[itemIndex] as number;
      const id = `order-${String(index + 1).padStart(4, '0')}`;
      const created = new Date(Date.parse(clock) - (39 - index) * 60_000).toISOString();
      const cents = quantity * price;
      if (version === 1) {
        database.prepare('INSERT INTO orders VALUES (?, ?, ?, ?)').run(id, created, `customer-${index % 7}`, cents / 100);
        database.prepare('INSERT INTO order_lines VALUES (?, ?, ?, ?)').run(id, sku, quantity, price / 100);
        database.prepare('UPDATE items SET on_hand = on_hand - ? WHERE sku = ?').run(quantity, sku);
      } else {
        database.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?)').run(id, created, `customer-${index % 7}`, 'complete', cents);
        database.prepare('INSERT INTO order_lines VALUES (?, ?, ?, ?)').run(id, sku, quantity, price);
        database.prepare('UPDATE items SET on_hand = on_hand - ? WHERE sku = ?').run(quantity, sku);
      }
    }
    if (version === 2) database.prepare("INSERT INTO meta(key, value) VALUES ('service_version', '2.0.0')").run();
  } finally { database.close(); }
}

export function generateFixture(input: FixtureInput): GeneratedFixture {
  if (!Number.isSafeInteger(input.seed)) throw new RangeError('seed must be a safe integer');
  if (Number.isNaN(Date.parse(input.referenceClock))) throw new TypeError('referenceClock must be a valid date');
  input = { ...input, dir: confinePath(input.dir, 'fixture directory') };
  mkdirSync(input.dir, { recursive: true });
  const backupPath = resolveInside(input.dir, 'backup.db');
  const sourcePath = resolveInside(input.dir, 'source.db');
  const schemaVersion: 1 | 2 = input.scenarioId === 'S1' ? 1 : 2;
  const backedUpOrders = 36;
  const backupLagSeconds = 30 + (input.seed >>> 0) % 571;
  const sourceClock = new Date(Date.parse(input.referenceClock) + backupLagSeconds * 1000).toISOString();
  createDatabase(backupPath, schemaVersion, input.referenceClock, input.seed, backedUpOrders);
  createDatabase(sourcePath, 2, sourceClock, input.seed, 40);
  const backupDb = new DatabaseSync(backupPath);
  let data;
  try { data = readBusinessData(backupDb); } finally { backupDb.close(); }
  const dataDigest = businessDigest(data);
  const rawBackup = readFileSync(backupPath);
  const backupDigest = sha256(rawBackup);
  if (input.scenarioId === 'S2') {
    if (input.seed % 2 === 0) unlinkSync(backupPath);
    else {
      const descriptor = openSync(backupPath, 'r+');
      try { writeSync(descriptor, Buffer.from([rawBackup[0]! ^ 0xff]), 0, 1, 0); } finally { closeSync(descriptor); }
    }
  }
  const latest = data.orders.at(-1);
  if (!latest) throw new Error('Fixture must contain backed-up orders');
  const sourceDb = new DatabaseSync(sourcePath);
  let sourceLatest: string;
  try {
    sourceLatest = (sourceDb.prepare('SELECT created_at FROM orders ORDER BY created_at DESC LIMIT 1').get() as { created_at: string }).created_at;
  } finally { sourceDb.close(); }
  const policy = {
    allowedOperations: ['validate_backup', 'restore_snapshot', 'start_service', 'order_flow', 'apply_recipe', 'cleanup'] as Operation[],
    objectives: { rtoLimitMs: 60_000, rpoLimitSeconds: 600 }, deadlineMs: 600_000, maxAttempts: 3,
  };
  const spec: RecoverySpec = {
    specVersion: 1, serviceId: 'reference-orders', scenarioId: input.scenarioId, fixtureType: 'synthetic-orders',
    snapshotId: `snap-${digestJson({ seed: input.seed, scenario: input.scenarioId }).slice(7, 23)}`,
    backupDigest, schemaVersion, serviceVersion: '2.0.0', referenceClock: input.referenceClock,
    expected: { orders: data.orders.length, lines: data.lines.length, items: data.items.length, dataDigest, latestOrderId: latest.id },
    ...policy, policyHash: digestJson(policy),
  };
  const groundTruth: GroundTruth = {
    dataDigest, orders: data.orders.length, lines: data.lines.length, items: data.items.length,
    latestOrderId: latest.id, latestCreatedAt: latest.created_at, sourceLatestCreatedAt: sourceLatest,
  };
  return { spec, groundTruth, backupPath, sourcePath };
}

