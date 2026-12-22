import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { generateFixture } from '../src/reference/fixtures.ts';
import { startRun } from '../src/runner/run.ts';
import { exportRun } from '../src/evidence/export.ts';
import { verifyBundle } from '../src/evidence/verify.ts';
import { redact, redactEnvironmentValues, scanForSecrets } from '../src/evidence/redact.ts';
import { renderShiftReport, type ReportDocument } from '../src/report/report.ts';

let root = '';
let home = '';
let firstRun = '';
let secondRun = '';
let bundleOne = '';
let bundleTwo = '';

async function makeRun(seed: number): Promise<string> {
  const fixtureDir = join(root, `fixture-${seed}`);
  const fixture = generateFixture({ seed, scenarioId: 'S0', dir: fixtureDir, referenceClock: '2025-02-01T12:00:00.000Z' });
  const result = await startRun({ spec: fixture.spec, groundTruth: fixture.groundTruth,
    dirs: { home, backupPath: fixture.backupPath }, mode: 'local',
    recipePath: resolve('fixtures/recipes/orders-v1-to-v2.defective.sql'),
  });
  assert.equal(result.status, 'passed');
  return result.runId;
}

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'rehearse-evidence-'));
  home = join(root, 'home');
  mkdirSync(home, { recursive: true });
  firstRun = await makeRun(71);
  secondRun = await makeRun(72);
  bundleOne = join(root, 'bundle-one');
  bundleTwo = join(root, 'bundle-two');
  exportRun(firstRun, bundleOne, home);
  exportRun(secondRun, bundleTwo, home);
});

after(() => { if (root) rmSync(root, { recursive: true, force: true }); });

test('exported evidence is a valid offline bundle with expected identity', () => {
  const verified = verifyBundle(bundleOne, { runId: firstRun });
  assert.equal(verified.ok, true, verified.problems.join('; '));
  assert.equal(verified.verdict, 'passed');
  assert.equal(verifyBundle(bundleOne, { revision: 'wrong-revision' }).ok, false);
  const manifest = JSON.parse(readFileSync(join(bundleOne, 'manifest.json'), 'utf8')) as { artifacts: { path: string }[] };
  assert.ok(manifest.artifacts.some((entry) => entry.path === 'checks.json'));
  assert.ok(existsSync(join(bundleOne, 'receipt.json')));
});

test('blocked S2 evidence re-derives its refusal verdict from failed validation effects', async () => {
  const fixture = generateFixture({ seed: 4, scenarioId: 'S2', dir: join(root, 'fixture-s2'), referenceClock: '2025-02-01T12:00:00.000Z' });
  const result = await startRun({ spec: fixture.spec, groundTruth: fixture.groundTruth, dirs: { home, backupPath: fixture.backupPath }, mode: 'local' });
  assert.equal(result.status, 'blocked');
  const bundle = join(root, 'blocked-s2');
  exportRun(result.runId, bundle, home);
  const verified = verifyBundle(bundle);
  assert.equal(verified.ok, true, verified.problems.join('; '));
  assert.equal(verified.verdict, 'blocked');
  const effects = readFileSync(join(bundle, 'effects.ndjson'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { tool: string; status: string });
  assert.ok(effects.some((effect) => effect.tool === 'validate_backup' && effect.status === 'failed'));
  assert.equal(effects.some((effect) => effect.tool === 'restore_snapshot'), false);
  const tampered = join(root, 'tampered-blocked-s2');
  cpSync(bundle, tampered, { recursive: true });
  const receiptPath = join(tampered, 'receipt.json');
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as { verdict: string };
  receipt.verdict = 'passed';
  writeFileSync(receiptPath, JSON.stringify(receipt));
  assert.equal(verifyBundle(tampered).ok, false);
});

test('check tampering, receipt tampering and cross-run check substitution are rejected', () => {
  const checkCopy = join(root, 'tampered-checks');
  cpSync(bundleOne, checkCopy, { recursive: true });
  const checksPath = join(checkCopy, 'checks.json');
  const checks = JSON.parse(readFileSync(checksPath, 'utf8')) as { checks: { outcome: string }[] };
  checks.checks[0]!.outcome = checks.checks[0]!.outcome === 'pass' ? 'fail' : 'pass';
  writeFileSync(checksPath, JSON.stringify(checks));
  assert.equal(verifyBundle(checkCopy).ok, false);

  const receiptCopy = join(root, 'tampered-receipt');
  cpSync(bundleOne, receiptCopy, { recursive: true });
  const receiptPath = join(receiptCopy, 'receipt.json');
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as { verdict: string };
  receipt.verdict = 'failed';
  writeFileSync(receiptPath, JSON.stringify(receipt));
  assert.equal(verifyBundle(receiptCopy).ok, false);

  const swappedCopy = join(root, 'swapped-checks');
  cpSync(bundleOne, swappedCopy, { recursive: true });
  writeFileSync(join(swappedCopy, 'checks.json'), readFileSync(join(bundleTwo, 'checks.json')));
  assert.equal(verifyBundle(swappedCopy).ok, false);
});

test('environment redaction ignores public project keys and short KEY names', () => {
  const clean = redactEnvironmentValues('project=sonar-public-key short=1 real=abcdefghijklmnop', {
    SONAR_PROJECT_KEY: 'sonar-public-key', FOO_KEYS_BAR: '1', API_TOKEN: 'abcdefghijklmnop',
  });
  assert.equal(clean, 'project=sonar-public-key short=1 real=[REDACTED]');
});

test('redaction covers common credential patterns and secret scanning names files', () => {
  const folder = join(root, 'secret-scan');
  mkdirSync(folder);
  const secretText = `sk-proj-123456789 ghp_1234567890abcdef gho_1234567890abcdef sqp_1234567890abcdef Bearer ${'a'.repeat(40)} token ${'b'.repeat(40)} user@example.test`;
  const clean = redact(secretText);
  assert.doesNotMatch(clean, /sk-proj-|ghp_|gho_|sqp_|@example/);
  writeFileSync(join(folder, 'leak.log'), secretText);
  assert.deepEqual(scanForSecrets(folder), ['leak.log']);
});

test('shift false-pass claims are computed from checks', () => {
  const passedChecks = ['http_health', 'schema_version', 'row_counts', 'data_digest', 'order_total_invariant',
    'inventory_invariant', 'latest_order', 'order_flow_idempotent', 'rpo', 'rto'].map((checkId) => ({
    checkId, oracleVersion: 'test', expected: true, observed: true, units: '', outcome: 'pass' as const, artifactRefs: [],
  }));
  const sample: ReportDocument = {
    runId: 'night-run', specHash: 'spec', candidateApproved: false, headline: 'PASSED', status: 'passed', verdict: 'passed',
    restored: 'synthetic', checks: passedChecks, rto: { value: 1, units: 'ms' }, rpo: { value: 1, units: 'seconds' },
    interruptions: [], recoveries: [], changedFiles: [], candidateState: 'none', sonar: { result: 'unknown' },
    spendUsd: 0, modelCalls: 0, actions: [], limitations: [], narrative: 'note',
  };
  assert.match(renderShiftReport([sample]), /False passes: 0 \(computed from recorded checks\)/);
  assert.match(renderShiftReport([{ ...sample, checks: [] }]), /False passes: 1\./);
});

test('export refuses a run containing a secret-bearing log', () => {
  const runDir = join(home, 'runs', firstRun);
  const artifacts = join(runDir, 'artifacts');
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(join(artifacts, 'stdout.log'), 'provider returned ghp_1234567890abcdefghijklmnop');
  assert.throws(() => exportRun(firstRun, join(root, 'secret-bundle'), home), /secret-bearing files/);
});
