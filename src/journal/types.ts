export type RunStatus =
  | 'created' | 'validated' | 'running' | 'diagnosing' | 'patch_draft' | 'quality_pending'
  | 'verifying' | 'interrupted' | 'resuming' | 'passed' | 'failed' | 'blocked' | 'unknown';

export interface RunRecord {
  runId: string;
  specHash: string;
  graphVersion: string;
  mode: string;
  scenarioId: string;
  timeBudgetMs: number;
  revision: string;
  status: RunStatus;
  verdict: string | null;
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
}

export interface Lease {
  runId: string;
  holder: string;
  epoch: number;
  expiresAt: string;
}

export interface EventRecord {
  seq: number;
  runId: string;
  ts: string;
  kind: string;
  data: object;
}

export interface OperationRecord {
  operationId: string;
  runId: string;
  logicalStepId: string;
  actor: string;
  tool: string;
  target: string;
  intentDigest: string;
  attempt: number;
  status: 'intent' | 'committed' | 'failed';
  disposition: 'executed' | 'reconciled' | null;
  outputs: object | null;
  error: string | null;
  leaseEpoch: number;
  createdAt: string;
  updatedAt: string;
}

export interface CheckpointRecord {
  runId: string;
  checkpointId: string;
  seq: number;
  graphVersion: string;
  hash: string;
  data: unknown;
  createdAt: string;
}

export class LeaseHeldError extends Error {
  constructor(message = 'An unexpired lease is already held') {
    super(message);
    this.name = 'LeaseHeldError';
  }
}

export class StaleLeaseError extends Error {
  constructor(message = 'Lease is stale, expired, or no longer owned by this holder') {
    super(message);
    this.name = 'StaleLeaseError';
  }
}

export class JournalConflictError extends Error {
  constructor(message = 'Journal state conflicts with the requested operation') {
    super(message);
    this.name = 'JournalConflictError';
  }
}
