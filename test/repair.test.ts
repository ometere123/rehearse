import assert from 'node:assert/strict';
import { chmod, copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { BudgetMeter } from '../src/budget/meter.ts';
import { sha256 } from '../src/domain/canonical.ts';
import { openJournal } from '../src/journal/journal.ts';
import { createTirionRepair, redactedTail } from '../src/repair/tirion.ts';
import { generateFixture } from '../src/reference/fixtures.ts';
import { SCHEMA_V1, SCHEMA_V2 } from '../src/reference/schema.ts';

const roots: string[] = [];
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'repair-port-test-'));
  roots.push(root);
  const runDir = join(root, 'run');
  await mkdir(join(runDir, 'backup'), { recursive: true });
  const fixture = generateFixture({ seed: 12, scenarioId: 'S1', dir: join(root, 'fixture'), referenceClock: '2025-02-01T12:00:00Z' });
  await copyFile(fixture.backupPath, join(runDir, 'backup', 'backup.db'));
  const recipeSql = 'INSERT INTO items (sku) VALUES (\'original\');\n';
  const journal = openJournal(join(root, 'journal.db'));
  journal.createRun({ runId: 'repair-test', specHash: 'spec', graphVersion: 'graph', mode: 'test', scenarioId: 'S1', timeBudgetMs: 600_000, revision: 'test' });
  return { root, runDir, recipeSql, journal, budget: new BudgetMeter(journal, { capUsd: 1 }) };
}

function fakeTirion(root: string, opts: { outOfScope?: boolean; delay?: boolean; largeResult?: boolean; oversized?: boolean; capturePrompt?: boolean } = {}) {
  const script = join(root, 'tirion');
  const extra = opts.outOfScope ? `printf 'untrusted edit\\n' > "$4/TASK.md"\n` : '';
  const capture = opts.capturePrompt ? `cp "$4/SCHEMA.md" ${JSON.stringify(join(root, 'captured-schema.md'))}\ncp "$4/TASK.md" ${JSON.stringify(join(root, 'captured-task.md'))}\n` : '';
  const sleep = opts.delay ? 'sleep 1\n' : '';
  const parsedJson = JSON.stringify({ session_id: 'large-session', outcome: { status: 'completed' }, usage: { turn: { estimated_usd_micros: 12_000 } }, padding: 'x'.repeat(25_000) });
  const resultOutput = opts.oversized ? 'head -c 8388609 /dev/zero | tr \'\\\\000\' x\n'
    : `printf '%s\\n' '${opts.largeResult ? parsedJson : '{"session_id":"fake-session","outcome":{"status":"completed"},"usage":{"turn":{}}}'}'\n`;
  const program = `#!/bin/sh\nif [ -n "$SONAR_TOKEN" ] || [ -n "$GH_TOKEN" ]; then exit 8; fi\ncase "$*" in *"--max-model-requests 14"*) ;; *) exit 7;; esac\n${sleep}printf '%s\\n' "INSERT INTO items (sku) VALUES ('candidate');" > "$4/recipe.sql"\n${capture}${extra}${resultOutput}`;
  return writeFile(script, program).then(() => chmod(script, 0o700)).then(() => script);
}

afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

test('Tirion output redaction masks API and GitHub token values', () => {
  const clean = redactedTail('api=sk-fake123456789012 github=ghp_fake123456789012');
  assert.equal(clean, 'api=[REDACTED] github=[REDACTED]');
});

test('Tirion accepts SQL text, parses full JSON stdout above 20 KB, and generates the actual schema contract', async () => {
  const ctx = await setup();
  try {
    const tirionBin = await fakeTirion(ctx.root, { largeResult: true, capturePrompt: true });
    const result = await createTirionRepair({ budget: ctx.budget, model: 'gpt-6-luna', tirionBin, timeoutMs: 5_000 }).propose({
      spec: {} as never, checks: [{ checkId: 'data_digest', oracleVersion: '1', expected: 'PRIVATE_EXPECTED', observed: 'PRIVATE_OBSERVED', units: '', outcome: 'fail', artifactRefs: [] }],
      hypothesis: 'PRIVATE_HYPOTHESIS', recipeSql: ctx.recipeSql, runDir: ctx.runDir, runId: 'repair-test',
    });
    assert.equal(result.state, 'candidate');
    assert.deepEqual(result.changedPaths, ['recipe.sql']);
    assert.equal(result.costUsd, 0.012);
    assert.equal(ctx.journal.totalSpendUsdMicros({ runId: 'repair-test' }), 12_000);
    assert.equal(result.sessionId, 'large-session');
    assert.equal(result.diffHash, sha256(result.diff ?? ''));
    const schema = await readFile(join(ctx.root, 'captured-schema.md'), 'utf8');
    const task = await readFile(join(ctx.root, 'captured-task.md'), 'utf8');
    assert.ok(schema.includes(SCHEMA_V1));
    assert.ok(schema.indexOf('## Schema v1 DDL') < schema.indexOf(SCHEMA_V1));
    assert.ok(schema.includes(SCHEMA_V2));
    assert.ok(schema.indexOf('## Schema v2 DDL') < schema.indexOf(SCHEMA_V2));
    assert.match(schema, /renames only .*items.*orders.*order_lines/s);
    assert.match(schema, /Do not modify .*meta.*idempotency/s);
    assert.match(schema, /one transaction.*drops the three/s);
    assert.match(schema, /Convert money exactly/);
    assert.match(task, /- data_digest/);
    assert.doesNotMatch(task, /PRIVATE_EXPECTED|PRIVATE_OBSERVED|PRIVATE_HYPOTHESIS/);
    assert.match(task, /renames only .*items.*orders.*order_lines/s);
    assert.match(task, /Do not modify .*meta.*idempotency/s);
    assert.match(task, /one transaction.*drops the three/s);
    assert.match(task, /Convert money exactly/);
  } finally { ctx.journal.close(); }
});

test('Tirion rejects stdout above 8 MB and blocks out-of-scope edits and timed-out process groups', async () => {
  const ctx = await setup();
  try {
    const oversized = await fakeTirion(ctx.root, { oversized: true });
    const tooLarge = await createTirionRepair({ budget: ctx.budget, model: 'gpt-6-luna', tirionBin: oversized, timeoutMs: 5_000 }).propose({
      spec: {} as never, checks: [], hypothesis: '', recipeSql: ctx.recipeSql, runDir: ctx.runDir, runId: 'repair-test',
    });
    assert.equal(tooLarge.state, 'blocked');
    assert.match(tooLarge.reason ?? '', /stdout exceeded the 8 MB limit/);
    const outside = await fakeTirion(ctx.root, { outOfScope: true });
    const blocked = await createTirionRepair({ budget: ctx.budget, model: 'gpt-6-luna', tirionBin: outside, timeoutMs: 5_000 }).propose({
      spec: {} as never, checks: [], hypothesis: '', recipeSql: ctx.recipeSql, runDir: ctx.runDir, runId: 'repair-test',
    });
    assert.equal(blocked.state, 'blocked');
    const slow = await fakeTirion(ctx.root, { delay: true });
    const timeout = await createTirionRepair({ budget: ctx.budget, model: 'gpt-6-luna', tirionBin: slow, timeoutMs: 30 }).propose({
      spec: {} as never, checks: [], hypothesis: '', recipeSql: ctx.recipeSql, runDir: ctx.runDir, runId: 'repair-test',
    });
    assert.equal(timeout.state, 'blocked');
    assert.match(timeout.reason ?? '', /timed out/);
  } finally { ctx.journal.close(); }
});

