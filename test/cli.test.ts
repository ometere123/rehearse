import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { digestJson } from '../src/domain/canonical.ts';

let root = '';
let home = '';
let passedRunId = '';

before(() => {
  root = mkdtempSync(join(tmpdir(), 'rehearse-cli-'));
  home = join(root, 'home');
});

after(() => { if (root) rmSync(root, { recursive: true, force: true }); });

function cli(args: string[]) {
  return spawnSync(process.execPath, ['src/cli.ts', ...args], {
    cwd: resolve('.'), encoding: 'utf8', env: { ...process.env, REHEARSE_ALLOWED_ROOT: undefined },
  });
}

test('local CLI maps passed and blocked recovery to exit codes 0 and 3', () => {
  const passed = cli(['start', '--scenario', 'S0', '--seed', '9', '--mode', 'local', '--home', home, '--json']);
  assert.equal(passed.status, 0, passed.stderr || passed.stdout);
  const result = JSON.parse(passed.stdout) as { runId: string; status: string };
  assert.equal(result.status, 'passed');
  passedRunId = result.runId;
  const blockedHome = join(root, 'blocked-home');
  const blocked = cli(['start', '--scenario', 'S2', '--seed', '9', '--home', blockedHome, '--json']);
  assert.equal(blocked.status, 3, blocked.stderr || blocked.stdout);
  assert.equal((JSON.parse(blocked.stdout) as { status: string }).status, 'blocked');
});

test('fixture, status, report, export, verify and version commands are usable', () => {
  const fixtureDir = join(root, 'generated-fixture');
  const fixtureResult = cli(['fixtures', '--scenario', 'S0', '--seed', '12', '--out', fixtureDir, '--json']);
  assert.equal(fixtureResult.status, 0, fixtureResult.stderr || fixtureResult.stdout);
  const status = cli(['status', passedRunId, '--home', home, '--json']);
  assert.equal(status.status, 0, status.stderr || status.stdout);
  assert.equal((JSON.parse(status.stdout) as { run: { runId: string } }).run.runId, passedRunId);
  const report = cli(['report', passedRunId, '--home', home]);
  assert.equal(report.status, 0, report.stderr || report.stdout);
  assert.match(report.stdout, /Morning report/);
  const bundle = join(root, 'cli-bundle');
  const exported = cli(['export', passedRunId, '--home', home, '--out', bundle, '--json']);
  assert.equal(exported.status, 0, exported.stderr || exported.stdout);
  const verified = cli(['verify', bundle, '--run-id', passedRunId, '--json']);
  assert.equal(verified.status, 0, verified.stderr || verified.stdout);
  const receipt = JSON.parse(readFileSync(join(bundle, 'receipt.json'), 'utf8')) as unknown;
  const digestVerified = cli(['verify', bundle, '--receipt-digest', digestJson(receipt), '--json']);
  assert.equal(digestVerified.status, 0, digestVerified.stderr || digestVerified.stdout);
  const wrongDigest = cli(['verify', bundle, '--receipt-digest', `sha256:${'0'.repeat(64)}`, '--json']);
  assert.equal(wrongDigest.status, 1);
  const rejected = cli(['verify', bundle, '--run-id', 'different-run', '--json']);
  assert.equal(rejected.status, 1);
  const missingResume = cli(['resume', 'missing-run', '--home', home, '--json']);
  assert.equal(missingResume.status, 4);
  assert.equal(cli(['--version']).status, 0);
  assert.equal(cli(['--help']).status, 0);
});

test('serve accepts port zero and rejects a non-numeric port', async () => {
  const invalid = cli(['serve', '--port', 'abc', '--home', join(root, 'invalid-serve-home')]);
  assert.equal(invalid.status, 2, invalid.stderr || invalid.stdout);

  const server = spawn(process.execPath, ['src/cli.ts', 'serve', '--port', '0', '--home', join(root, 'serve-home')], {
    cwd: resolve('.'), env: { ...process.env, REHEARSE_ALLOWED_ROOT: undefined },
  });
  let output = '';
  server.stdout.setEncoding('utf8');
  server.stdout.on('data', (chunk: string) => { output += chunk; });
  const closed = once(server, 'close');
  const ready = new Promise<void>((resolveReady, reject) => {
    const timeout = setTimeout(() => reject(new Error(`serve did not start: ${output}`)), 5_000);
    server.stdout.on('data', () => {
      if (output.includes('web server listening at')) {
        clearTimeout(timeout);
        resolveReady();
      }
    });
    server.once('error', (error) => { clearTimeout(timeout); reject(error); });
    server.once('close', (code, signal) => {
      clearTimeout(timeout);
      if (!output.includes('web server listening at')) reject(new Error(`serve exited before starting (${code ?? signal}): ${output}`));
    });
  });
  try {
    await ready;
    assert.match(output, /web server listening at .*:\d+/);
  } finally {
    if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM');
    await closed;
  }
});

test('confined path failures use the usage exit code 2', () => {
  const result = cli(['verify', '/etc/passwd', '--json']);
  assert.equal(result.status, 2, result.stderr || result.stdout);
  assert.equal((JSON.parse(result.stdout) as { code: number }).code, 2);
});

test('invalid spec input uses the usage exit code 2', () => {
  const file = join(root, 'bad-spec.json');
  writeFileSync(file, JSON.stringify({ specVersion: 99 }));
  const result = cli(['validate-spec', file, '--json']);
  assert.equal(result.status, 2, result.stderr || result.stdout);
  assert.equal((JSON.parse(result.stdout) as { code: number }).code, 2);
});
