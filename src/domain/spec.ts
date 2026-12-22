import { digestJson } from './canonical.ts';

export type Operation = 'validate_backup' | 'restore_snapshot' | 'start_service' | 'order_flow' | 'apply_recipe' | 'cleanup';

export interface RecoverySpec {
  specVersion: 1;
  serviceId: 'reference-orders';
  scenarioId: string;
  fixtureType: string;
  snapshotId: string;
  backupDigest: string;
  schemaVersion: 1 | 2;
  serviceVersion: string;
  referenceClock: string;
  expected: { orders: number; lines: number; items: number; dataDigest: string; latestOrderId: string };
  objectives: { rtoLimitMs: number; rpoLimitSeconds: number };
  allowedOperations: Operation[];
  deadlineMs: number;
  maxAttempts: number;
  policyHash: string;
}

export class SpecError extends Error {
  readonly code: string;
  readonly field: string;

  constructor(code: string, field: string) {
    super(`Invalid recovery spec: ${field} (${code})`);
    this.name = 'SpecError';
    this.code = code;
    this.field = field;
  }
}

const OPERATIONS = new Set<Operation>([
  'validate_backup', 'restore_snapshot', 'start_service', 'order_flow', 'apply_recipe', 'cleanup',
]);
const TOP_KEYS = [
  'specVersion', 'serviceId', 'scenarioId', 'fixtureType', 'snapshotId', 'backupDigest', 'schemaVersion',
  'serviceVersion', 'referenceClock', 'expected', 'objectives', 'allowedOperations', 'deadlineMs', 'maxAttempts', 'policyHash',
];

function object(value: unknown, field: string, keys: string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new SpecError('type', field);
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !keys.includes(key)) || keys.some((key) => !(key in record))) {
    throw new SpecError('keys', field);
  }
  return record;
}

function text(value: unknown, field: string, pattern?: RegExp): string {
  if (typeof value !== 'string' || value.length === 0 || /[/\\]/.test(value) || value === '.' || value === '..') {
    throw new SpecError('type', field);
  }
  if (pattern && !pattern.test(value)) throw new SpecError('format', field);
  return value;
}

function integer(value: unknown, field: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new SpecError('range', field);
  }
  return value;
}

export function validateSpec(value: unknown): RecoverySpec {
  const raw = object(value, 'spec', TOP_KEYS);
  if (raw.specVersion !== 1) throw new SpecError('version', 'specVersion');
  if (raw.serviceId !== 'reference-orders') throw new SpecError('value', 'serviceId');
  const scenarioId = text(raw.scenarioId, 'scenarioId', /^[A-Za-z0-9_-]{1,64}$/);
  const fixtureType = text(raw.fixtureType, 'fixtureType', /^[A-Za-z0-9_-]{1,64}$/);
  const snapshotId = text(raw.snapshotId, 'snapshotId', /^snap-[a-f0-9]{8,32}$/);
  const backupDigest = text(raw.backupDigest, 'backupDigest', /^sha256:[a-f0-9]{64}$/);
  if (raw.schemaVersion !== 1 && raw.schemaVersion !== 2) throw new SpecError('value', 'schemaVersion');
  const serviceVersion = text(raw.serviceVersion, 'serviceVersion');
  const referenceClock = text(raw.referenceClock, 'referenceClock');
  if (Number.isNaN(Date.parse(referenceClock))) throw new SpecError('format', 'referenceClock');
  const expectedRaw = object(raw.expected, 'expected', ['orders', 'lines', 'items', 'dataDigest', 'latestOrderId']);
  const expected = {
    orders: integer(expectedRaw.orders, 'expected.orders', 0, Number.MAX_SAFE_INTEGER),
    lines: integer(expectedRaw.lines, 'expected.lines', 0, Number.MAX_SAFE_INTEGER),
    items: integer(expectedRaw.items, 'expected.items', 0, Number.MAX_SAFE_INTEGER),
    dataDigest: text(expectedRaw.dataDigest, 'expected.dataDigest', /^sha256:[a-f0-9]{64}$/),
    latestOrderId: text(expectedRaw.latestOrderId, 'expected.latestOrderId'),
  };
  const objectivesRaw = object(raw.objectives, 'objectives', ['rtoLimitMs', 'rpoLimitSeconds']);
  const objectives = {
    rtoLimitMs: integer(objectivesRaw.rtoLimitMs, 'objectives.rtoLimitMs', 0, Number.MAX_SAFE_INTEGER),
    rpoLimitSeconds: integer(objectivesRaw.rpoLimitSeconds, 'objectives.rpoLimitSeconds', 0, Number.MAX_SAFE_INTEGER),
  };
  if (!Array.isArray(raw.allowedOperations) || raw.allowedOperations.some((entry) => typeof entry !== 'string' || !OPERATIONS.has(entry as Operation)) ||
    new Set(raw.allowedOperations).size !== raw.allowedOperations.length) throw new SpecError('value', 'allowedOperations');
  const allowedOperations = raw.allowedOperations as Operation[];
  const deadlineMs = integer(raw.deadlineMs, 'deadlineMs', 1000, 600000);
  const maxAttempts = integer(raw.maxAttempts, 'maxAttempts', 1, 5);
  const policyHash = text(raw.policyHash, 'policyHash', /^sha256:[a-f0-9]{64}$/);
  const policy = { allowedOperations, objectives, deadlineMs, maxAttempts };
  if (digestJson(policy) !== policyHash) throw new SpecError('policy_hash', 'policyHash');
  return {
    specVersion: 1, serviceId: 'reference-orders', scenarioId, fixtureType, snapshotId, backupDigest,
    schemaVersion: raw.schemaVersion, serviceVersion, referenceClock, expected, objectives,
    allowedOperations, deadlineMs, maxAttempts, policyHash,
  };
}

export function specHash(spec: RecoverySpec): string {
  return digestJson(spec);
}
