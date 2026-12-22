import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, test } from 'node:test';
import { digestJson } from '../src/domain/canonical.ts';
import { openJournal, operationId } from '../src/journal/journal.ts';
import { runOperation } from '../src/ops/operation.ts';
import { orderFlowOperation, startServiceOperation, type RecoveryToolContext } from '../src/ops/tools.ts';
import { generateFixture } from '../src/reference/fixtures.ts';

const folders: string[] = [];
afterEach(() => { for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true }); });
function context() {
  const home = mkdtempSync(join(tmpdir(), 'rehearse-ops-'));
  folders.push(home);
  const journal = openJournal(join(home, 'journal.db'));
  journal.createRun({ runId: 'ops-run', specHash: 'hash', graphVersion: 'v1', mode: 'test', scenarioId: 'S0', timeBudgetMs: 1000, revision: 'test' });
  const lease = journal.acquireLease('ops-run', 'test-holder', 15_000);
  return { journal, lease, runDir: home, scenarioId: 'S0', planVersion: 'v1' };
}

test('runOperation writes intent and commits one effect; a committed replay does not repeat it', async () => {
  const ctx = context();
  try {
    let effects = 0;
    const handlers = { execute: () => ({ count: ++effects }), reconcile: () => ({ state: 'not_done' as const }) };
    assert.deepEqual(await runOperation(ctx, 'restore_snapshot', handlers), { count: 1 });
    assert.deepEqual(await runOperation(ctx, 'restore_snapshot', handlers), { count: 1 });
    assert.equal(effects, 1);
    assert.equal(ctx.journal.listOperations(ctx.lease.runId)[0]?.disposition, 'executed');
  } finally { ctx.journal.close(); }
});

test('order flow restarts the process-local service after a committed start-service result is replayed', async () => {
  const ctx = context();
  let recovery: RecoveryToolContext | undefined;
  try {
    const fixture = generateFixture({ seed: 43, scenarioId: 'S3', dir: join(ctx.runDir, 'fixture'), referenceClock: '2025-02-01T12:00:00Z' });
    const sandboxDir = join(ctx.runDir, 'sandbox');
    mkdirSync(sandboxDir, { recursive: true });
    copyFileSync(fixture.backupPath, join(sandboxDir, 'restored.db'));
    recovery = {
      ...ctx, scenarioId: fixture.spec.scenarioId, spec: fixture.spec, backupPath: fixture.backupPath,
      sandboxDir, validatedPlan: ['start_service', 'order_flow'],
    };

    await startServiceOperation(recovery);
    assert.ok(recovery.service);
    await recovery.service.close();
    recovery.service = undefined;

    const result = await orderFlowOperation(recovery);
    assert.equal(result.ok, true);
    assert.deepEqual(ctx.journal.listOperations(ctx.lease.runId).map(({ tool, status }) => ({ tool, status })), [
      { tool: 'start_service', status: 'committed' }, { tool: 'order_flow', status: 'committed' },
    ]);
  } finally {
    await recovery?.service?.close();
    ctx.journal.close();
  }
});

test('pending effect is reconciled without executing it again', async () => {
  const ctx = context();
  try {
    const step = 'order_flow';
    const operation = operationId({ runId: ctx.lease.runId, scenarioId: ctx.scenarioId, planVersion: ctx.planVersion, logicalStep: step, target: step });
    ctx.journal.beginOperation(ctx.lease, { operationId: operation, logicalStepId: step, actor: 'test', tool: step, target: step, intentDigest: digestJson({ runId: ctx.lease.runId, scenarioId: ctx.scenarioId, planVersion: ctx.planVersion, step }) });
    let effects = 0;
    const result = await runOperation(ctx, step, {
      execute: () => ({ count: ++effects }),
      reconcile: () => ({ state: 'done', outputs: { count: 1 }, note: 'Found durable effect' }),
    });
    assert.deepEqual(result, { count: 1 });
    assert.equal(effects, 0);
    assert.equal(ctx.journal.listOperations(ctx.lease.runId)[0]?.disposition, 'reconciled');
  } finally { ctx.journal.close(); }
});
