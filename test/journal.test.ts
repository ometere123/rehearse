import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, test } from 'node:test';
import { JournalConflictError, LeaseHeldError, StaleLeaseError } from '../src/journal/types.ts';
import { openJournal, operationId } from '../src/journal/journal.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function databasePath(): string {
  const folder = mkdtempSync(join(tmpdir(), 'rehearse-journal-'));
  folders.push(folder);
  return join(folder, 'journal.sqlite');
}

function runInput(runId = 'run-1') {
  return { runId, specHash: 'spec', graphVersion: 'graph-1', mode: 'test', scenarioId: 'scenario', timeBudgetMs: 1000, revision: 'rev-1' };
}

function operationIntent() {
  return { operationId: 'operation-1', logicalStepId: 'step-1', actor: 'agent', tool: 'write', target: 'file', intentDigest: 'digest-1' };
}

test('run creation is idempotent on the declared identity and conflicts on identity changes', () => {
  const journal = openJournal(databasePath());
  try {
    const created = journal.createRun(runInput());
    assert.deepEqual(journal.createRun(runInput()), created);
    assert.throws(() => journal.createRun({ ...runInput(), specHash: 'different' }), JournalConflictError);
    assert.equal(journal.getRun('run-1')?.status, 'created');
    journal.createRun(runInput('run-2'));
    assert.deepEqual(journal.listRuns().map((run) => run.runId), ['run-2', 'run-1']);
  } finally {
    journal.close();
  }
});

test('leases expire, fence stale writers, and increment epochs on takeover', () => {
  let instant = new Date('2025-01-01T00:00:00.000Z');
  const path = databasePath();
  const journal = openJournal(path, { now: () => instant });
  try {
    journal.createRun(runInput());
    const first = journal.acquireLease('run-1', 'worker', 1000);
    assert.throws(() => journal.acquireLease('run-1', 'worker', 1000), LeaseHeldError);
    instant = new Date('2025-01-01T00:00:01.001Z');
    const second = journal.acquireLease('run-1', 'takeover', 1000);
    assert.equal(second.epoch, first.epoch + 1);
    assert.throws(() => journal.appendEvent(first, 'stale'), StaleLeaseError);
    assert.equal(journal.appendEvent(second, 'live').seq, 1);
    assert.equal(journal.heartbeat(second, 2000).expiresAt, '2025-01-01T00:00:03.001Z');
  } finally {
    journal.close();
  }
});

test('events have increasing per-run sequence numbers and support pagination', () => {
  const journal = openJournal(databasePath());
  try {
    journal.createRun(runInput());
    const lease = journal.acquireLease('run-1', 'worker', 10000);
    journal.appendEvent(lease, 'started', { x: 1 });
    journal.appendEvent(lease, 'finished');
    assert.deepEqual(journal.eventsAfter('run-1', 1).map(({ seq }) => seq), [2]);
    assert.deepEqual(journal.eventsAfter('run-1', 0, 1).map(({ seq }) => seq), [1]);
  } finally {
    journal.close();
  }
});

test('operations preserve pending intents across reopen and support commit, failure, retry, and reconcile', () => {
  const path = databasePath();
  let journal = openJournal(path);
  journal.createRun(runInput());
  const lease = journal.acquireLease('run-1', 'worker', 60000);
  assert.equal(journal.beginOperation(lease, operationIntent()).state, 'new');
  journal.close();

  journal = openJournal(path);
  try {
    assert.equal(journal.beginOperation(lease, operationIntent()).state, 'pending');
    assert.throws(() => journal.beginOperation(lease, { ...operationIntent(), intentDigest: 'changed' }), JournalConflictError);
    journal.commitOperation(lease, 'operation-1', { result: 'ok' });
    assert.equal(journal.beginOperation(lease, operationIntent()).state, 'committed');

    const failedIntent = { ...operationIntent(), operationId: 'operation-2' };
    journal.beginOperation(lease, failedIntent);
    journal.failOperation(lease, 'operation-2', 'temporary failure');
    const retry = journal.beginOperation(lease, failedIntent);
    assert.equal(retry.state, 'new');
    assert.equal(retry.record.attempt, 2);
    journal.reconcileOperation(lease, 'operation-2', { confirmed: true }, 'checked external state');
    assert.deepEqual(journal.listOperations('run-1').map((record) => record.disposition), ['executed', 'reconciled']);
  } finally {
    journal.close();
  }
});

test('terminal run statuses reject further changes and set endedAt', () => {
  const journal = openJournal(databasePath());
  try {
    journal.createRun(runInput());
    const lease = journal.acquireLease('run-1', 'worker', 10000);
    const passed = journal.setRunStatus(lease, 'passed', { verdict: 'correct' });
    assert.ok(passed.endedAt);
    assert.equal(passed.verdict, 'correct');
    assert.throws(() => journal.setRunStatus(lease, 'failed'), JournalConflictError);
  } finally {
    journal.close();
  }
});

test('checkpoints verify their content hash and spend totals can be filtered', () => {
  const path = databasePath();
  const journal = openJournal(path);
  try {
    journal.createRun(runInput());
    journal.createRun(runInput('run-2'));
    const lease = journal.acquireLease('run-1', 'worker', 10000);
    const checkpoint = journal.saveCheckpoint(lease, { checkpointId: 'cp-1', graphVersion: 'graph-1', data: { value: 7 } });
    assert.deepEqual(journal.latestCheckpoint('run-1'), checkpoint);
    journal.recordSpend({ runId: 'run-1', source: 'agent', model: 'model-a', inputTokens: 2, outputTokens: 3, costUsdMicros: 50 });
    journal.recordSpend({ runId: 'run-2', source: 'agent', model: 'model-a', inputTokens: 4, outputTokens: 1, costUsdMicros: 25 });
    assert.equal(journal.totalSpendUsdMicros(), 75);
    assert.equal(journal.totalSpendUsdMicros({ runId: 'run-1' }), 50);
  } finally {
    journal.close();
  }
  const raw = new DatabaseSync(path);
  try {
    raw.prepare('UPDATE checkpoints SET data = ? WHERE checkpoint_id = ?').run('not-json', 'cp-1');
  } finally {
    raw.close();
  }
  const reopened = openJournal(path);
  try {
    assert.throws(() => reopened.latestCheckpoint('run-1'), JournalConflictError);
  } finally {
    reopened.close();
  }
});

test('operation IDs digest exactly the five stable identity fields', () => {
  const fields = { runId: 'r', scenarioId: 's', planVersion: 'p', logicalStep: 'l', target: 't' };
  assert.equal(operationId(fields), operationId({ ...fields }));
  assert.notEqual(operationId(fields), operationId({ ...fields, target: 'other' }));
});
