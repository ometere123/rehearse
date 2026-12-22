import { DatabaseSync } from 'node:sqlite';
import { canonicalJson, digestJson } from '../domain/canonical.ts';
import {
  JournalConflictError, LeaseHeldError, StaleLeaseError,
  type CheckpointRecord, type EventRecord, type Lease, type OperationRecord, type RunRecord, type RunStatus,
} from './types.ts';
import { configureJournalDatabase } from './schema.ts';
import { confinePath } from '../sandbox/paths.ts';

interface RunInput {
  runId: string; specHash: string; graphVersion: string; mode: string;
  scenarioId: string; timeBudgetMs: number; revision: string;
}
interface IntentInput {
  operationId: string; logicalStepId: string; actor: string; tool: string; target: string; intentDigest: string;
}
interface RunRow {
  run_id: string; spec_hash: string; graph_version: string; mode: string; scenario_id: string;
  time_budget_ms: number; revision: string; status: RunStatus; verdict: string | null;
  created_at: string; updated_at: string; ended_at: string | null;
}
interface LeaseRow { run_id: string; holder: string; epoch: number; expires_at: string }
interface EventRow { run_id: string; seq: number; ts: string; kind: string; data: string }
interface OperationRow {
  operation_id: string; run_id: string; logical_step_id: string; actor: string; tool: string; target: string;
  intent_digest: string; attempt: number; status: OperationRecord['status']; disposition: OperationRecord['disposition'];
  outputs: string | null; error: string | null; lease_epoch: number; created_at: string; updated_at: string;
}
interface CheckpointRow {
  run_id: string; checkpoint_id: string; seq: number; graph_version: string; hash: string;
  data: string; created_at: string;
}
interface SpendInput {
  runId: string; source: string; model: string; inputTokens: number; outputTokens: number; costUsdMicros: number;
}

const TERMINAL_STATUSES = new Set<RunStatus>(['passed', 'failed', 'blocked', 'unknown']);
const RUN_COLUMNS = 'run_id, spec_hash, graph_version, mode, scenario_id, time_budget_ms, revision, status, verdict, created_at, updated_at, ended_at';

function asRun(row: RunRow): RunRecord {
  return {
    runId: row.run_id, specHash: row.spec_hash, graphVersion: row.graph_version, mode: row.mode,
    scenarioId: row.scenario_id, timeBudgetMs: row.time_budget_ms, revision: row.revision,
    status: row.status, verdict: row.verdict, createdAt: row.created_at, updatedAt: row.updated_at,
    endedAt: row.ended_at,
  };
}

function asEvent(row: EventRow): EventRecord {
  return { seq: row.seq, runId: row.run_id, ts: row.ts, kind: row.kind, data: JSON.parse(row.data) as object };
}

function asOperation(row: OperationRow): OperationRecord {
  return {
    operationId: row.operation_id, runId: row.run_id, logicalStepId: row.logical_step_id,
    actor: row.actor, tool: row.tool, target: row.target, intentDigest: row.intent_digest,
    attempt: row.attempt, status: row.status, disposition: row.disposition,
    outputs: row.outputs === null ? null : JSON.parse(row.outputs) as object,
    error: row.error, leaseEpoch: row.lease_epoch, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function asCheckpoint(row: CheckpointRow): CheckpointRecord {
  return {
    runId: row.run_id, checkpointId: row.checkpoint_id, seq: row.seq,
    graphVersion: row.graph_version, hash: row.hash, data: JSON.parse(row.data) as unknown,
    createdAt: row.created_at,
  };
}

function requiredInteger(value: number, name: string, allowZero: boolean): void {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new RangeError(`${name} must be a ${allowZero ? 'non-negative' : 'positive'} safe integer`);
  }
}

function ensureObject(value: object, name: string): string {
  if (value === null || Array.isArray(value)) throw new TypeError(`${name} must be an object`);
  return canonicalJson(value);
}

export interface Journal {
  createRun(input: RunInput): RunRecord;
  getRun(runId: string): RunRecord | undefined;
  listRuns(): RunRecord[];
  acquireLease(runId: string, holder: string, ttlMs: number): Lease;
  heartbeat(lease: Lease, ttlMs: number): Lease;
  releaseLease(lease: Lease): void;
  setRunStatus(lease: Lease, status: RunStatus, options?: { verdict?: string }): RunRecord;
  appendEvent(lease: Lease, kind: string, data?: object): EventRecord;
  eventsAfter(runId: string, afterSeq?: number, limit?: number): EventRecord[];
  beginOperation(lease: Lease, intent: IntentInput): { state: 'new' | 'pending' | 'committed' | 'failed'; record: OperationRecord };
  commitOperation(lease: Lease, operationId: string, outputs: object): OperationRecord;
  reconcileOperation(lease: Lease, operationId: string, outputs: object, note: string): OperationRecord;
  failOperation(lease: Lease, operationId: string, error: string): OperationRecord;
  listOperations(runId: string): OperationRecord[];
  saveCheckpoint(lease: Lease, input: { checkpointId: string; graphVersion: string; data: unknown }): CheckpointRecord;
  latestCheckpoint(runId: string): CheckpointRecord | undefined;
  listCheckpoints(runId: string): CheckpointRecord[];
  recordSpend(entry: SpendInput): void;
  totalSpendUsdMicros(filter?: { runId?: string }): number;
  close(): void;
}

export function operationId(parts: {
  runId: string; scenarioId: string; planVersion: string; logicalStep: string; target: string;
}): string {
  return digestJson({
    runId: parts.runId, scenarioId: parts.scenarioId, planVersion: parts.planVersion,
    logicalStep: parts.logicalStep, target: parts.target,
  });
}

export function openJournal(path: string, options: { now?: () => Date } = {}): Journal {
  const safePath = confinePath(path, 'journal database path');
  const database = new DatabaseSync(safePath, { timeout: 5000 });
  configureJournalDatabase(database);
  const now = options.now ?? (() => new Date());

  function timestamp(): string {
    return now().toISOString();
  }

  function transaction<T>(action: () => T): T {
    database.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      database.exec('COMMIT');
      return result;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  function assertLease(lease: Lease): void {
    const row = database.prepare('SELECT run_id, holder, epoch, expires_at FROM leases WHERE run_id = ?')
      .get(lease.runId) as unknown as LeaseRow | undefined;
    if (!row || row.holder !== lease.holder || row.epoch !== lease.epoch || Date.parse(row.expires_at) <= now().getTime()) {
      throw new StaleLeaseError();
    }
  }

  function requireRun(runId: string): RunRow {
    const row = database.prepare(`SELECT ${RUN_COLUMNS} FROM runs WHERE run_id = ?`)
      .get(runId) as unknown as RunRow | undefined;
    if (!row) throw new JournalConflictError(`Run ${runId} does not exist`);
    return row;
  }

  function getOperation(operationIdValue: string): OperationRow | undefined {
    return database.prepare('SELECT * FROM operations WHERE operation_id = ?')
      .get(operationIdValue) as unknown as OperationRow | undefined;
  }

  function finishOperation(
    lease: Lease, operationIdValue: string, outputs: object, disposition: 'executed' | 'reconciled', note?: string,
  ): OperationRecord {
    const serialized = ensureObject(outputs, 'outputs');
    return transaction(() => {
      assertLease(lease);
      const row = getOperation(operationIdValue);
      if (!row || row.run_id !== lease.runId) throw new JournalConflictError(`Operation ${operationIdValue} does not exist in this run`);
      if (row.status === 'committed') {
        if (row.disposition !== disposition || row.outputs !== serialized) {
          throw new JournalConflictError(`Operation ${operationIdValue} already has a different outcome`);
        }
        return asOperation(row);
      }
      if (row.status !== 'intent') throw new JournalConflictError(`Operation ${operationIdValue} is not pending`);
      const updatedAt = timestamp();
      database.prepare(`UPDATE operations SET status = 'committed', disposition = ?, outputs = ?, error = NULL,
        updated_at = ?, reconciliation_note = ? WHERE operation_id = ?`)
        .run(disposition, serialized, updatedAt, note ?? null, operationIdValue);
      return asOperation(getOperation(operationIdValue) as OperationRow);
    });
  }

  return {
    createRun(input): RunRecord {
      return transaction(() => {
        const existing = database.prepare(`SELECT ${RUN_COLUMNS} FROM runs WHERE run_id = ?`)
          .get(input.runId) as unknown as RunRow | undefined;
        if (existing) {
          if (existing.spec_hash !== input.specHash || existing.graph_version !== input.graphVersion || existing.scenario_id !== input.scenarioId) {
            throw new JournalConflictError(`Run ${input.runId} already exists with different identity`);
          }
          return asRun(existing);
        }
        const createdAt = timestamp();
        database.prepare(`INSERT INTO runs (${RUN_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, 'created', NULL, ?, ?, NULL)`)
          .run(input.runId, input.specHash, input.graphVersion, input.mode, input.scenarioId, input.timeBudgetMs,
            input.revision, createdAt, createdAt);
        return asRun(requireRun(input.runId));
      });
    },

    getRun(runId): RunRecord | undefined {
      const row = database.prepare(`SELECT ${RUN_COLUMNS} FROM runs WHERE run_id = ?`)
        .get(runId) as unknown as RunRow | undefined;
      return row ? asRun(row) : undefined;
    },

    listRuns(): RunRecord[] {
      const rows = database.prepare(`SELECT ${RUN_COLUMNS} FROM runs ORDER BY created_at DESC, rowid DESC`)
        .all() as unknown as RunRow[];
      return rows.map(asRun);
    },

    acquireLease(runId, holder, ttlMs): Lease {
      requiredInteger(ttlMs, 'ttlMs', false);
      return transaction(() => {
        requireRun(runId);
        const current = database.prepare('SELECT run_id, holder, epoch, expires_at FROM leases WHERE run_id = ?')
          .get(runId) as unknown as LeaseRow | undefined;
        const nowDate = now();
        const nowMs = nowDate.getTime();
        if (current && Date.parse(current.expires_at) > nowMs) throw new LeaseHeldError();
        const epoch = (current?.epoch ?? 0) + 1;
        const expiresAt = new Date(nowMs + ttlMs).toISOString();
        database.prepare(`INSERT INTO leases (run_id, holder, epoch, expires_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(run_id) DO UPDATE SET holder = excluded.holder, epoch = excluded.epoch, expires_at = excluded.expires_at`)
          .run(runId, holder, epoch, expiresAt);
        return { runId, holder, epoch, expiresAt };
      });
    },

    heartbeat(lease, ttlMs): Lease {
      requiredInteger(ttlMs, 'ttlMs', false);
      return transaction(() => {
        assertLease(lease);
        const expiresAt = new Date(now().getTime() + ttlMs).toISOString();
        database.prepare('UPDATE leases SET expires_at = ? WHERE run_id = ?').run(expiresAt, lease.runId);
        return { ...lease, expiresAt };
      });
    },

    releaseLease(lease): void {
      transaction(() => {
        assertLease(lease);
        database.prepare('UPDATE leases SET expires_at = ? WHERE run_id = ?').run(timestamp(), lease.runId);
      });
    },

    setRunStatus(lease, status, options = {}): RunRecord {
      return transaction(() => {
        assertLease(lease);
        const run = requireRun(lease.runId);
        if (TERMINAL_STATUSES.has(run.status)) throw new JournalConflictError(`Run ${lease.runId} is already terminal`);
        const updatedAt = timestamp();
        const endedAt = TERMINAL_STATUSES.has(status) ? updatedAt : null;
        database.prepare('UPDATE runs SET status = ?, verdict = ?, updated_at = ?, ended_at = ? WHERE run_id = ?')
          .run(status, options.verdict ?? null, updatedAt, endedAt, lease.runId);
        return asRun(requireRun(lease.runId));
      });
    },

    appendEvent(lease, kind, data = {}): EventRecord {
      const serialized = ensureObject(data, 'event data');
      return transaction(() => {
        assertLease(lease);
        requireRun(lease.runId);
        const last = database.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE run_id = ?')
          .get(lease.runId) as { seq: number };
        const seq = last.seq + 1;
        const ts = timestamp();
        database.prepare('INSERT INTO events (run_id, seq, ts, kind, data) VALUES (?, ?, ?, ?, ?)')
          .run(lease.runId, seq, ts, kind, serialized);
        return { seq, runId: lease.runId, ts, kind, data: JSON.parse(serialized) as object };
      });
    },

    eventsAfter(runId, afterSeq = 0, limit = Number.MAX_SAFE_INTEGER): EventRecord[] {
      requiredInteger(afterSeq, 'afterSeq', true);
      requiredInteger(limit, 'limit', true);
      const rows = database.prepare('SELECT run_id, seq, ts, kind, data FROM events WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ?')
        .all(runId, afterSeq, limit) as unknown as EventRow[];
      return rows.map(asEvent);
    },

    beginOperation(lease, intent) {
      return transaction(() => {
        assertLease(lease);
        requireRun(lease.runId);
        const existing = getOperation(intent.operationId);
        if (!existing) {
          const createdAt = timestamp();
          database.prepare(`INSERT INTO operations
            (operation_id, run_id, logical_step_id, actor, tool, target, intent_digest, attempt, status,
             disposition, outputs, error, lease_epoch, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'intent', NULL, NULL, NULL, ?, ?, ?)`)
            .run(intent.operationId, lease.runId, intent.logicalStepId, intent.actor, intent.tool, intent.target,
              intent.intentDigest, lease.epoch, createdAt, createdAt);
          return { state: 'new' as const, record: asOperation(getOperation(intent.operationId) as OperationRow) };
        }
        if (existing.run_id !== lease.runId || existing.intent_digest !== intent.intentDigest) {
          throw new JournalConflictError(`Operation ${intent.operationId} conflicts with a recorded intent`);
        }
        if (existing.status === 'committed') {
          return { state: 'committed' as const, record: asOperation(existing) };
        }
        if (existing.status === 'intent') return { state: 'pending' as const, record: asOperation(existing) };
        const updatedAt = timestamp();
        database.prepare(`UPDATE operations SET logical_step_id = ?, actor = ?, tool = ?, target = ?, attempt = attempt + 1,
          status = 'intent', disposition = NULL, outputs = NULL, error = NULL, lease_epoch = ?, updated_at = ?,
          reconciliation_note = NULL WHERE operation_id = ?`)
          .run(intent.logicalStepId, intent.actor, intent.tool, intent.target, lease.epoch, updatedAt, intent.operationId);
        return { state: 'new' as const, record: asOperation(getOperation(intent.operationId) as OperationRow) };
      });
    },

    commitOperation(lease, operationIdValue, outputs): OperationRecord {
      return finishOperation(lease, operationIdValue, outputs, 'executed');
    },

    reconcileOperation(lease, operationIdValue, outputs, note): OperationRecord {
      return finishOperation(lease, operationIdValue, outputs, 'reconciled', note);
    },

    failOperation(lease, operationIdValue, error): OperationRecord {
      return transaction(() => {
        assertLease(lease);
        const row = getOperation(operationIdValue);
        if (!row || row.run_id !== lease.runId) throw new JournalConflictError(`Operation ${operationIdValue} does not exist in this run`);
        if (row.status === 'failed') return asOperation(row);
        if (row.status !== 'intent') throw new JournalConflictError(`Operation ${operationIdValue} is not pending`);
        database.prepare(`UPDATE operations SET status = 'failed', disposition = NULL, outputs = NULL,
          error = ?, updated_at = ? WHERE operation_id = ?`).run(error, timestamp(), operationIdValue);
        return asOperation(getOperation(operationIdValue) as OperationRow);
      });
    },

    listOperations(runId): OperationRecord[] {
      const rows = database.prepare('SELECT * FROM operations WHERE run_id = ? ORDER BY rowid')
        .all(runId) as unknown as OperationRow[];
      return rows.map(asOperation);
    },

    saveCheckpoint(lease, input): CheckpointRecord {
      const serialized = canonicalJson(input.data);
      const hash = digestJson(input.data);
      return transaction(() => {
        assertLease(lease);
        requireRun(lease.runId);
        const prior = database.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM checkpoints WHERE run_id = ?')
          .get(lease.runId) as { seq: number };
        const seq = prior.seq + 1;
        const createdAt = timestamp();
        database.prepare(`INSERT INTO checkpoints (run_id, seq, checkpoint_id, graph_version, hash, data, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(lease.runId, seq, input.checkpointId, input.graphVersion, hash, serialized, createdAt);
        return { runId: lease.runId, checkpointId: input.checkpointId, seq, graphVersion: input.graphVersion, hash,
          data: JSON.parse(serialized) as unknown, createdAt };
      });
    },

    latestCheckpoint(runId): CheckpointRecord | undefined {
      const row = database.prepare(`SELECT run_id, checkpoint_id, seq, graph_version, hash, data, created_at
        FROM checkpoints WHERE run_id = ? ORDER BY seq DESC LIMIT 1`)
        .get(runId) as unknown as CheckpointRow | undefined;
      if (!row) return undefined;
      try {
        const record = asCheckpoint(row);
        if (digestJson(record.data) !== record.hash) {
          throw new JournalConflictError(`Checkpoint ${record.checkpointId} failed integrity verification`);
        }
        return record;
      } catch (error) {
        if (error instanceof JournalConflictError) throw error;
        throw new JournalConflictError(`Checkpoint ${row.checkpoint_id} contains invalid data`);
      }
    },

    listCheckpoints(runId): CheckpointRecord[] {
      const rows = database.prepare(`SELECT run_id, checkpoint_id, seq, graph_version, hash, data, created_at
        FROM checkpoints WHERE run_id = ? ORDER BY seq`)
        .all(runId) as unknown as CheckpointRow[];
      return rows.map(asCheckpoint);
    },

    recordSpend(entry): void {
      requiredInteger(entry.inputTokens, 'inputTokens', true);
      requiredInteger(entry.outputTokens, 'outputTokens', true);
      requiredInteger(entry.costUsdMicros, 'costUsdMicros', true);
      transaction(() => {
        requireRun(entry.runId);
        database.prepare(`INSERT INTO spend (run_id, source, model, input_tokens, output_tokens, cost_usd_micros, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(entry.runId, entry.source, entry.model, entry.inputTokens, entry.outputTokens, entry.costUsdMicros, timestamp());
      });
    },

    totalSpendUsdMicros(filter = {}): number {
      const row = filter.runId === undefined
        ? database.prepare('SELECT COALESCE(SUM(cost_usd_micros), 0) AS total FROM spend').get()
        : database.prepare('SELECT COALESCE(SUM(cost_usd_micros), 0) AS total FROM spend WHERE run_id = ?').get(filter.runId);
      return (row as { total: number }).total;
    },

    close(): void {
      database.close();
    },
  };
}
