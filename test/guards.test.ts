import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, test } from 'node:test';
import { GRAPH_VERSION } from '../src/crew/workflow.ts';
import { generateFixture } from '../src/reference/fixtures.ts';
import { openJournal } from '../src/journal/journal.ts';
import { resumeRun, startRun } from '../src/runner/run.ts';

const folders: string[] = [];
afterEach(() => { for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true }); });
function folder(): string {
  const path = mkdtempSync(join(tmpdir(), 'rehearse-guards-'));
  folders.push(path);
  return path;
}
const clock = '2025-02-01T12:00:00.000Z';
function fixtureFor(base: string) {
  return generateFixture({ seed: 813, scenarioId: 'S0', dir: join(base, 'fixture'), referenceClock: clock });
}
function runInput(base: string, fixture: ReturnType<typeof fixtureFor>) {
  return { spec: fixture.spec, groundTruth: fixture.groundTruth, dirs: { home: join(base, 'home'), backupPath: fixture.backupPath }, mode: 'local' as const };
}

const validPlan = ['validate_backup', 'restore_snapshot', 'start_service', 'order_flow'];
const invalidPlans = [
  { name: 'free text', output: 'restore the backup and start the service' },
  { name: 'malformed JSON', output: '{"steps":' },
  { name: 'unknown tool', output: JSON.stringify({ steps: [...validPlan.slice(0, 2), 'delete_everything', ...validPlan.slice(2)] }) },
  { name: 'missing step', output: JSON.stringify({ steps: validPlan.slice(0, -1) }) },
  { name: 'reordered steps', output: JSON.stringify({ steps: [validPlan[0], validPlan[2], validPlan[1], validPlan[3]] }) },
];

test('planner output must pass the plan gate before any restore operation', async (t) => {
  for (const invalid of invalidPlans) {
    await t.test(invalid.name, async () => {
      const base = folder();
      const fixture = fixtureFor(base);
      const result = await startRun({ ...runInput(base, fixture), plannerOutput: invalid.output });
      assert.ok(result.status === 'blocked' || result.status === 'failed');
      const journal = openJournal(join(base, 'home', 'journal.db'));
      try {
        const operations = journal.listOperations(result.runId);
        assert.equal(operations.some((operation) => operation.tool === 'restore_snapshot'), false);
        assert.ok(journal.eventsAfter(result.runId).some((event) => event.kind === 'workflow.step.failed' &&
          (event.data as { nodeId?: string }).nodeId === 'plan_gate'));
      } finally { journal.close(); }
    });
  }
});

async function interruptedRun(base: string) {
  const fixture = fixtureFor(base);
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
  try {
    const runId = journal.listRuns()[0]?.runId;
    assert.ok(runId);
    assert.ok(journal.latestCheckpoint(runId));
    return { runId, runDir: join(base, 'home', 'runs', runId), journalPath: join(base, 'home', 'journal.db'), backupPath: join(base, 'home', 'runs', runId, 'backup', 'backup.db') };
  } finally { journal.close(); }
}

function committedOperations(journalPath: string, runId: string): string[] {
  const journal = openJournal(journalPath);
  try { return journal.listOperations(runId).filter((operation) => operation.status === 'committed').map((operation) => operation.operationId); }
  finally { journal.close(); }
}

test('resume rejects stale graph, spec, truth, missing backup, and changed backup bytes without new operations', async () => {
  const base = folder();
  const { runId, runDir, journalPath, backupPath } = await interruptedRun(base);
  const dirs = { home: join(base, 'home') };
  const originalCommitted = committedOperations(journalPath, runId);
  const specPath = join(runDir, 'spec.json');
  const truthPath = join(runDir, 'truth.json');
  const specBytes = readFileSync(specPath);
  const truthBytes = readFileSync(truthPath);
  const backupBytes = readFileSync(backupPath);
  const rejectWithoutNewCommits = async (promise: Promise<unknown>, message: RegExp) => {
    await assert.rejects(promise, message);
    assert.deepEqual(committedOperations(journalPath, runId), originalCommitted);
  };
  const database = new DatabaseSync(journalPath);
  try {
    database.prepare('UPDATE runs SET graph_version = ? WHERE run_id = ?').run('stale-graph', runId);
    await rejectWithoutNewCommits(resumeRun(runId, { dirs }), /graph version changed/);
    database.prepare('UPDATE runs SET graph_version = ? WHERE run_id = ?').run(GRAPH_VERSION, runId);
  } finally { database.close(); }
  writeFileSync(specPath, JSON.stringify({ ...JSON.parse(specBytes.toString('utf8')), serviceVersion: 'changed-version' }));
  await rejectWithoutNewCommits(resumeRun(runId, { dirs }), /Recovery spec changed/);
  writeFileSync(specPath, specBytes);
  writeFileSync(truthPath, JSON.stringify({ ...JSON.parse(truthBytes.toString('utf8')), tampered: true }));
  await rejectWithoutNewCommits(resumeRun(runId, { dirs }), /Ground-truth snapshot changed/);
  writeFileSync(truthPath, truthBytes);
  rmSync(backupPath);
  assert.equal(existsSync(backupPath), false);
  await rejectWithoutNewCommits(resumeRun(runId, { dirs }), /backup snapshot is missing/);
  copyFileSync(join(base, 'fixture', 'backup.db'), backupPath);
  assert.deepEqual(readFileSync(backupPath), backupBytes);
  const alteredBackup = Buffer.from(backupBytes);
  alteredBackup[0] = (alteredBackup[0] ?? 0) ^ 1;
  writeFileSync(backupPath, alteredBackup);
  await rejectWithoutNewCommits(resumeRun(runId, { dirs }), /backup snapshot digest changed/);
  assert.deepEqual(committedOperations(journalPath, runId), originalCommitted);
});
