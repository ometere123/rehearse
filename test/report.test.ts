import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReportDocument } from '../src/report/report.ts';
import { renderRunReport } from '../src/report/report.ts';

function makeReport(verdict: string, status = verdict): ReportDocument {
  return {
    runId: 'run-1', specHash: 'hash', candidateApproved: false, headline: 'unused', status, verdict,
    restored: 'service snapshot snap', checks: [], rto: { value: 4, units: 'ms' }, rpo: { value: 2, units: 'seconds' },
    interruptions: [], recoveries: [], changedFiles: [], candidateState: 'no candidate recorded', sonar: { result: 'unknown' },
    spendUsd: 0.1, modelCalls: 2, actions: [], limitations: [], narrative: 'unused',
  };
}

test('renders all five recovery answers', () => {
  const cases: [string, string, string][] = [
    ['passed', 'passed', 'Yes. The backup was restored and every business check passed.'],
    ['passed_with_candidate', 'passed_with_candidate', 'Not yet. The backup is good, but the migration corrupted the data. A verified repair is waiting for your approval.'],
    ['blocked', 'blocked', 'Unproven. The run stopped before the result could be trusted. Nothing was restored.'],
    ['failed', 'failed', 'No. The restored data is wrong and no repair passed every gate.'],
    ['unknown', 'unknown', 'Unknown. Treat this backup as unproven.'],
  ];
  for (const [verdict, status, answer] of cases) assert.ok(renderRunReport(makeReport(verdict, status)).markdown.includes(`**${answer}**`));
});

test('old document without optional fields renders safely in required order', () => {
  const markdown = renderRunReport(makeReport('passed')).markdown;
  assert.match(markdown, /^# Morning report — run-1\n\n\*\*Yes\./);
  assert.match(markdown, /## Needs you\n- Nothing\./);
  assert.match(markdown, /## What went wrong\n- Nothing\./);
  assert.match(markdown, /## Interruptions\n- None\./);
  assert.match(markdown, /Runtime: unknown/);
  assert.match(markdown, /## All checks/);
  assert.match(markdown, /## Agent note\nWritten by a model\. The answers above come from recorded checks\./);
  assert.match(markdown, /## Record/);
});

test('repeated tools are shown from field or legacy recoveries', () => {
  const current = makeReport('failed');
  current.repeated = ['restore_snapshot'];
  assert.match(renderRunReport(current).markdown, /Repeated operation: restore_snapshot/);
  const legacy = makeReport('failed');
  legacy.recoveries = ['restore_snapshot: executed', 'restore_snapshot: reconciled'];
  assert.match(renderRunReport(legacy).markdown, /Repeated operation: restore_snapshot/);
});

test('candidate repair includes replay and gate but is not applied', () => {
  const value = makeReport('passed_with_candidate');
  value.candidateState = 'candidate only; not promoted';
  value.replay = { passed: 30, total: 30 };
  value.sonar = { result: 'passed', link: 'sonar-result' };
  const markdown = renderRunReport(value).markdown;
  assert.match(markdown, /## Repair/);
  assert.match(markdown, /30 of 30 checks passed/);
  assert.match(markdown, /SonarQube: passed \(sonar-result\)/);
  assert.match(markdown, /Not applied to any system/);
});

test('discrepancy and failed or unknown checks use report labels', () => {
  const value = makeReport('failed');
  value.discrepancy = { sku: 'SKU-001', backupUsd: 19.99, restoredUsd: 0.19 };
  value.checks = [
    { checkId: 'data_digest', oracleVersion: '1', expected: null, observed: null, units: '', outcome: 'fail', artifactRefs: [] },
    { checkId: 'order_total_invariant', oracleVersion: '1', expected: null, observed: null, units: '', outcome: 'unknown', artifactRefs: [] },
  ];
  const markdown = renderRunReport(value).markdown;
  assert.match(markdown, /SKU-001 cost \$19\.99 in the backup and \$0\.19 after the migration/);
  assert.match(markdown, /The restored data differs from the backup/);
  assert.match(markdown, /Order totals do not add up \(unknown\)/);
});

test('check table shortens sha256 digest and retains units', () => {
  const value = makeReport('passed');
  value.checks = [{ checkId: 'digest', oracleVersion: '1', expected: 'sha256:1234567890abcdef', observed: 'sha256:abcdef1234567890', units: '', outcome: 'pass', artifactRefs: [] }];
  const markdown = renderRunReport(value).markdown;
  assert.match(markdown, /sha256:1234567890/);
  assert.doesNotMatch(markdown, /sha256:1234567890abcdef/);
  assert.match(markdown, /RTO: 4 ms/);
  assert.match(markdown, /RPO: 2 seconds/);
});

test('resume counts and existing interruption lines are retained', () => {
  const value = makeReport('failed');
  value.resumes = 2;
  value.runtimeMs = 2500;
  value.interruptions = ['run.interrupted: test'];
  const markdown = renderRunReport(value).markdown;
  assert.match(markdown, /resumed 2 times/);
  assert.match(markdown, /run.interrupted: test/);
  assert.match(markdown, /Runtime: 2\.5 s/);
});

test('blocked without a restore snapshot says nothing was restored', () => {
  const value = makeReport('unknown', 'blocked');
  value.recoveries = ['other_tool: executed'];
  assert.match(renderRunReport(value).markdown, /Nothing was restored/);
});

test('blocked with restore snapshot omits nothing-restored claim', () => {
  const value = makeReport('unknown', 'blocked');
  value.recoveries = ['restore_snapshot: executed'];
  assert.doesNotMatch(renderRunReport(value).markdown, /Nothing was restored/);
});

test('failed actions and unknown-check wording are included', () => {
  const value = makeReport('unknown');
  value.checks = [{ checkId: 'health_check', oracleVersion: '1', expected: null, observed: null, units: '', outcome: 'unknown', artifactRefs: [] }];
  assert.match(renderRunReport(value).markdown, /- Read the failure below\./);
  assert.match(renderRunReport(value).markdown, /health check \(unknown\)/);
});

test('rendering preserves original JSON document', () => {
  const value = makeReport('passed');
  assert.equal(renderRunReport(value).json, value);
});
