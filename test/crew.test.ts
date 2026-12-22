import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, test } from 'node:test';
import { openJournal } from '../src/journal/journal.ts';
import { LeaseHeldError } from '../src/journal/types.ts';
import { applyRecipe } from '../src/recipe/apply.ts';
import { sha256 } from '../src/domain/canonical.ts';
import { generateFixture } from '../src/reference/fixtures.ts';
import { restoreSnapshot } from '../src/reference/restore.ts';
import { startService } from '../src/reference/service.ts';
import { resumeRun, startRun, waitForExpiredLease } from '../src/runner/run.ts';
import { deriveVerdict, verifyRestore } from '../src/verify/oracle.ts';
import type { QualityPort, RepairPort } from '../src/crew/ports.ts';

const folders: string[] = [];
afterEach(() => { for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true }); });
function folder() { const path = mkdtempSync(join(tmpdir(), 'rehearse-crew-')); folders.push(path); return path; }
const clock = '2025-02-01T12:00:00.000Z';
const correctCandidate = `
INSERT INTO items (sku, name, unit_price_cents, initial_stock, on_hand)
SELECT sku, name, ROUND(price * 100), stock, on_hand FROM v1_items;
INSERT INTO orders (id, created_at, customer_ref, status, total_cents)
SELECT id, created_at, customer, 'complete', ROUND(total * 100) FROM v1_orders;
INSERT INTO order_lines (order_id, sku, quantity, unit_price_cents)
SELECT order_id, sku, qty, ROUND(price * 100) FROM v1_order_lines;
`;

function fixtureFor(base: string, scenarioId: 'S0' | 'S1' | 'S2', seed: number) {
  return generateFixture({ seed, scenarioId, dir: join(base, 'fixture'), referenceClock: clock });
}
function runInput(base: string, fixture: ReturnType<typeof fixtureFor>) {
  return { spec: fixture.spec, groundTruth: fixture.groundTruth, dirs: { home: join(base, 'home'), backupPath: fixture.backupPath }, mode: 'local' as const };
}
function candidatePorts(fixture: ReturnType<typeof fixtureFor>, base: string, gate: 'passed' | 'blocked') {
  let replayCount = 0;
  const repair: RepairPort = { propose: () => ({ state: 'candidate', candidate: correctCandidate, diff: correctCandidate, diffHash: sha256(correctCandidate), changedPaths: ['recipe.sql'] }) };
  const quality: QualityPort = {
    async replay(candidate) {
      replayCount += 1;
      const targetDir = join(base, `candidate-replay-${replayCount}`);
      const restored = restoreSnapshot({ backupPath: fixture.backupPath, expectedDigest: fixture.spec.backupDigest, targetDir });
      const dbPath = restored.path;
      const applied = applyRecipe(dbPath, candidate);
      if (!applied.ok) return { state: 'failed', reason: applied.error };
      const service = await startService(dbPath, { port: 0 });
      try {
        const now = Date.now();
        const checks = await verifyRestore({ spec: fixture.spec, dbPath, serviceUrl: service.url, outageStartedAt: now - 1, now });
        const state = deriveVerdict(checks) === 'passed' ? 'passed' : 'failed';
        return { state, checks, fixtures: [1, 2, 3].map((seed) => ({ seed, state, checks })) };
      } finally { await service.close(); }
    },
    quality: (candidate) => gate === 'passed'
      ? ({ state: 'passed', gateStatus: 'OK', revision: 'mock-revision', diffHash: sha256(candidate) })
      : ({ state: gate }),
  };
  return { repair, quality };
}

test('S0 passes without running diagnosis, repair, replay, or quality nodes', async () => {
  const base = folder();
  const fixture = fixtureFor(base, 'S0', 13);
  const result = await startRun(runInput(base, fixture));
  assert.equal(result.status, 'passed');
  const journal = openJournal(join(base, 'home', 'journal.db'));
  try {
    const operations = journal.listOperations(result.runId);
    assert.deepEqual(operations.filter((item) => item.status === 'committed').map((item) => item.tool), ['validate_backup', 'restore_snapshot', 'start_service', 'order_flow']);
    const nodes = journal.eventsAfter(result.runId).filter((entry) => entry.kind === 'workflow.step.started').map((entry) => (entry.data as { nodeId: string }).nodeId);
    assert.equal(nodes.some((node) => ['diagnose', 'diagnoser', 'repair_brief', 'repair', 'replay', 'quality'].includes(node)), false);
  } finally { journal.close(); }
});

test('S1 defective recipe is committed, diagnosed, and cannot pass without a repair port', async () => {
  const base = folder();
  const fixture = fixtureFor(base, 'S1', 14);
  const recipePath = join(base, 'override.sql');
  const recipe = `-- test override\n${readFileSync('fixtures/recipes/orders-v1-to-v2.defective.sql', 'utf8')}`;
  writeFileSync(recipePath, recipe);
  const result = await startRun({ ...runInput(base, fixture), recipePath });
  assert.equal(readFileSync(join(result.runDir, 'recipe.sql'), 'utf8'), recipe);
  assert.ok(result.status === 'failed' || result.status === 'blocked');
  assert.notEqual(result.status, 'passed');
  const journal = openJournal(join(base, 'home', 'journal.db'));
  try {
    const operations = journal.listOperations(result.runId);
    assert.equal(operations.find((item) => item.tool === 'apply_recipe')?.status, 'committed');
    const final = result.output as { checks?: Array<{ checkId: string; outcome: string }> };
    assert.equal(final.checks?.find((check) => check.checkId === 'data_digest')?.outcome, 'fail');
    const nodes = journal.eventsAfter(result.runId).filter((entry) => entry.kind === 'workflow.step.started').map((entry) => (entry.data as { nodeId: string }).nodeId);
    assert.ok(nodes.includes('diagnose'));
    assert.ok(nodes.includes('diagnoser'));
    assert.ok(nodes.includes('repair'));
  } finally { journal.close(); }
});

test('S1 passes only with a candidate replayed against a fresh restore and an approving quality gate', async () => {
  const base = folder();
  const fixture = fixtureFor(base, 'S1', 15);
  const result = await startRun({ ...runInput(base, fixture), ports: candidatePorts(fixture, base, 'passed') });
  assert.equal(result.status, 'passed');
  assert.equal(result.verdict, 'passed_with_candidate');
  assert.equal(readFileSync(join(result.runDir, 'artifacts', 'candidate.sql'), 'utf8'), correctCandidate);
});

test('replay failure gets one privacy-limited repair retry and preserves attempt one artifacts', async () => {
  const base = folder();
  const fixture = fixtureFor(base, 'S1', 151);
  const ports = candidatePorts(fixture, base, 'passed');
  const originalReplay = ports.quality.replay;
  let replayCount = 0;
  ports.quality.replay = async (candidate, input) => {
    replayCount += 1;
    if (replayCount === 1) return { state: 'failed', checks: [
      { checkId: 'candidate_apply', oracleVersion: '1', expected: 'PRIVATE_EXPECTED', observed: 'no such table: v1_items', units: '', outcome: 'fail', artifactRefs: [] },
      { checkId: 'data_digest', oracleVersion: '1', expected: 'PRIVATE_DIGEST', observed: 'PRIVATE_OBSERVED', units: '', outcome: 'fail', artifactRefs: [] },
    ] };
    return originalReplay(candidate, input);
  };
  const calls: Array<{ checks: Array<{ checkId: string; expected: unknown; observed: unknown }>; recipeExecutionError?: string }> = [];
  ports.repair.propose = (input) => {
    calls.push({ checks: input.checks, recipeExecutionError: input.recipeExecutionError });
    return { state: 'candidate', candidate: correctCandidate, diff: correctCandidate, diffHash: sha256(correctCandidate), changedPaths: ['recipe.sql'] };
  };
  const result = await startRun({ ...runInput(base, fixture), ports });
  assert.equal(result.status, 'passed');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1]?.checks.map(({ checkId }) => checkId), ['candidate_apply', 'data_digest']);
  assert.ok(calls[1]?.checks.every(({ expected, observed }) => expected === '' && observed === ''));
  assert.equal(calls[1]?.recipeExecutionError, 'no such table: v1_items');
  assert.equal(replayCount, 2);
  assert.equal(readFileSync(join(result.runDir, 'artifacts', 'candidate-attempt-1.sql'), 'utf8'), correctCandidate);
  assert.ok(readFileSync(join(result.runDir, 'artifacts', 'candidate-result-attempt-1.json'), 'utf8'));
  assert.ok(readFileSync(join(result.runDir, 'artifacts', 'replay-result-attempt-1.json'), 'utf8'));
});

test('failed quality gate gets one retry without passing gate details to repair', async () => {
  const base = folder();
  const fixture = fixtureFor(base, 'S1', 152);
  const ports = candidatePorts(fixture, base, 'passed');
  let qualityCount = 0;
  ports.quality.quality = (candidate) => {
    qualityCount += 1;
    return qualityCount === 1
      ? { state: 'failed', gateStatus: 'ERROR', issues: [{ message: 'PRIVATE_GATE_DETAIL' }] }
      : { state: 'passed', gateStatus: 'OK', revision: 'mock-revision', diffHash: sha256(candidate) };
  };
  const calls: Array<{ checks: Array<{ checkId: string; expected: unknown; observed: unknown }>; hypothesis: string }> = [];
  ports.repair.propose = (input) => {
    calls.push({ checks: input.checks, hypothesis: input.hypothesis });
    return { state: 'candidate', candidate: correctCandidate, diff: correctCandidate, diffHash: sha256(correctCandidate), changedPaths: ['recipe.sql'] };
  };
  const result = await startRun({ ...runInput(base, fixture), ports });
  assert.equal(result.status, 'passed');
  assert.equal(calls.length, 2);
  assert.ok(calls[1]?.checks.every(({ expected, observed }) => expected === '' && observed === ''));
  assert.equal(calls[1]?.hypothesis, '');
  assert.equal(qualityCount, 2);
  assert.ok(readFileSync(join(result.runDir, 'artifacts', 'quality-result-attempt-1.json'), 'utf8').includes('PRIVATE_GATE_DETAIL'));
});

test('a failed held-out replay prevents promotion even with an otherwise passing gate', async () => {
  const base = folder();
  const fixture = fixtureFor(base, 'S1', 160);
  const ports = candidatePorts(fixture, base, 'passed');
  ports.quality.replay = async () => ({ state: 'passed', fixtures: [
    { seed: 1, state: 'passed', checks: [] }, { seed: 2, state: 'failed', checks: [{ checkId: 'data_digest', oracleVersion: '1', expected: 'x', observed: 'y', units: '', outcome: 'fail', artifactRefs: [] }] },
    { seed: 3, state: 'passed', checks: [] },
  ] });
  const result = await startRun({ ...runInput(base, fixture), ports });
  assert.notEqual(result.status, 'passed');
});

test('a blocked quality gate cannot approve a valid S1 candidate', async () => {
  const base = folder();
  const fixture = fixtureFor(base, 'S1', 16);
  const result = await startRun({ ...runInput(base, fixture), ports: candidatePorts(fixture, base, 'blocked') });
  assert.notEqual(result.status, 'passed');
  assert.notEqual(result.verdict, 'passed_with_candidate');
});

test('S2 is blocked without recording any restore_snapshot operation', async () => {
  const base = folder();
  const fixture = fixtureFor(base, 'S2', 17);
  const result = await startRun(runInput(base, fixture));
  assert.equal(result.status, 'blocked');
  const journal = openJournal(join(base, 'home', 'journal.db'));
  try { assert.equal(journal.listOperations(result.runId).some((item) => item.tool === 'restore_snapshot'), false); }
  finally { journal.close(); }
});

test('a dead lease holder is waited out and a live holder is rejected', async () => {
  const base = folder();
  const path = join(base, 'journal.db');
  const journal = openJournal(path);
  journal.createRun({ runId: 'dead', specHash: 's', graphVersion: 'g', mode: 'test', scenarioId: 'S0', timeBudgetMs: 1_000, revision: 'test' });
  journal.createRun({ runId: 'live', specHash: 's', graphVersion: 'g', mode: 'test', scenarioId: 'S0', timeBudgetMs: 1_000, revision: 'test' });
  journal.acquireLease('dead', '2147483647-dead', 350);
  journal.acquireLease('live', `${process.pid}-live`, 5_000);
  journal.close();
  const started = Date.now();
  await waitForExpiredLease(path, 'dead');
  assert.ok(Date.now() - started >= 250);
  await assert.rejects(waitForExpiredLease(path, 'live'), LeaseHeldError);
});

test('crash after order effect resumes by reconciling the same order exactly once', async () => {
  const base = folder();
  const fixture = fixtureFor(base, 'S0', 18);
  const options = runInput(base, fixture);
  const moduleUrl = pathToFileURL(resolve('src/runner/run.ts')).href;
  const script = `import { startRun } from ${JSON.stringify(moduleUrl)}; const input = JSON.parse(process.env.REHEARSE_TEST_INPUT ?? '{}'); await startRun(input);`;
  const child = spawn(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script], {
    cwd: resolve('.'), stdio: 'ignore',
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', REHEARSE_FAULT: 'after-effect:order_flow', REHEARSE_TEST_INPUT: JSON.stringify(options) },
  });
  const [exitCode, signal] = await once(child, 'exit') as [number | null, NodeJS.Signals | null];
  assert.equal(exitCode, null);
  assert.equal(signal, 'SIGKILL');
  const journal = openJournal(join(base, 'home', 'journal.db'));
  let runId: string;
  try {
    runId = journal.listRuns()[0]?.runId ?? '';
    assert.notEqual(runId, '');
  } finally { journal.close(); }
  const resumed = await resumeRun(runId, { dirs: options.dirs });
  assert.equal(resumed.status, 'passed');
  const operationsJournal = openJournal(join(base, 'home', 'journal.db'));
  try {
    const operations = operationsJournal.listOperations(runId).filter((item) => item.tool === 'order_flow' && item.status === 'committed');
    assert.equal(operations.length, 1);
    const db = new DatabaseSync(join(resumed.runDir, 'sandbox', 'restored.db'), { readOnly: true });
    try {
      const count = (db.prepare('SELECT COUNT(*) AS count FROM orders').get() as { count: number }).count;
      assert.equal(count, fixture.spec.expected.orders + 1);
    } finally { db.close(); }
  } finally { operationsJournal.close(); }
});

test('a run killed twice, after the restore and again after the order, still does each once', async () => {
  const base = folder();
  const options = runInput(base, fixtureFor(base, 'S0', 19));
  const moduleUrl = pathToFileURL(resolve('src/runner/run.ts')).href;
  const crash = async (call: string, fault: string, runId = '') => {
    const child = spawn(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e',
      `import { startRun, resumeRun } from ${JSON.stringify(moduleUrl)}; const input = JSON.parse(process.env.REHEARSE_TEST_INPUT ?? '{}'); await ${call};`], {
      cwd: resolve('.'), stdio: 'ignore',
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', REHEARSE_FAULT: fault, REHEARSE_TEST_INPUT: JSON.stringify(runId ? { ...options, runId } : options) },
    });
    assert.deepEqual(await once(child, 'exit'), [null, 'SIGKILL']);
  };
  const journalPath = join(base, 'home', 'journal.db');
  await crash('startRun(input)', 'after-effect:restore_snapshot');
  const first = openJournal(journalPath);
  const runId = first.listRuns()[0]?.runId ?? '';
  first.close();
  rmSync(join(base, 'home', 'runs', runId, 'fault-fired')); // the fault fires once per marker; allow a second one
  await crash('resumeRun(input.runId, { dirs: input.dirs })', 'after-effect:order_flow', runId);
  const resumed = await resumeRun(runId, { dirs: options.dirs });
  assert.equal(resumed.status, 'passed');
  const journal = openJournal(journalPath);
  try {
    const committed = journal.listOperations(runId).filter((item) => item.status === 'committed').map((item) => item.tool);
    assert.equal(new Set(committed).size, committed.length);
    assert.ok(committed.includes('restore_snapshot') && committed.includes('order_flow'));
  } finally { journal.close(); }
});
