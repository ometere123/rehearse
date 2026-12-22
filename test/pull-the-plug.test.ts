import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';

const root = resolve('.');

test('all script modules parse as JavaScript', () => {
  for (const script of readdirSync(resolve(root, 'scripts')).filter((name) => name.endsWith('.mjs'))) {
    const checked = spawnSync(process.execPath, ['--check', resolve(root, 'scripts', script)], { encoding: 'utf8' });
    assert.equal(checked.status, 0, `${script}: ${checked.stderr}`);
  }
});

test('pull-the-plug resumes exactly one restore and order and verifies its bundle', { timeout: 390_000 }, () => {
  const result = spawnSync(process.execPath, ['scripts/pull-the-plug.mjs', '--mode', 'local'], {
    cwd: root, encoding: 'utf8', timeout: 380_000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.doesNotMatch(result.stderr, /OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT/);
  const output = result.stdout;
  assert.match(output, /^KILLED pid=\d+ at=\d{4}-\d\d-\d\dT[^\n]+$/m);
  assert.match(output, /^RESUMED pid=\d+ at=\d{4}-\d\d-\d\dT[^\n]+$/m);
  assert.match(output, /Committed restore\/order counts: \[[\s\S]*\{ tool: 'restore_snapshot', committed: 1 \}[\s\S]*\]/);
  assert.match(output, /Committed restore\/order counts: \[[\s\S]*\{ tool: 'order_flow', committed: 1 \}[\s\S]*\]/);
  assert.match(output, /Omega tool-node records:[\s\S]*'restore'[\s\S]*'start_service'[\s\S]*'order_flow'/);
  assert.match(output, /Evidence bundle: .*\/bundle/);
});
