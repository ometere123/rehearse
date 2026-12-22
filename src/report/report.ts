import type { CheckResult } from '../verify/oracle.ts';
import { deriveVerdict } from '../verify/oracle.ts';
import type { EventRecord, OperationRecord, RunRecord } from '../journal/types.ts';
import type { RecoverySpec } from '../domain/spec.ts';
import { canonicalJson } from '../domain/canonical.ts';
import { specHash as hashSpec } from '../domain/spec.ts';

export interface ReportDocument {
  runId: string;
  specHash: string;
  candidateApproved: boolean;
  headline: string;
  status: string;
  verdict: string;
  restored: string;
  checks: CheckResult[];
  rto: { value: unknown; units: string };
  rpo: { value: unknown; units: string };
  interruptions: string[];
  recoveries: string[];
  discrepancy?: { sku: string; backupUsd: number; restoredUsd: number };
  resumes?: number;
  runtimeMs?: number;
  replay?: { passed: number; total: number };
  repeated?: string[];
  changedFiles: string[];
  candidateState: string;
  sonar: { result: string; link?: string };
  spendUsd: number;
  modelCalls: number;
  actions: string[];
  limitations: string[];
  narrative: string;
}

export interface RunReportInput {
  run: RunRecord;
  spec: RecoverySpec;
  checks: CheckResult[];
  events: EventRecord[];
  operations: OperationRecord[];
  quality: Record<string, unknown>;
  candidate?: string;
  discrepancy?: { sku: string; backupUsd: number; restoredUsd: number };
  spendUsdMicros: number;
}

function checkById(checks: CheckResult[], id: string): CheckResult | undefined {
  return checks.find((entry) => entry.checkId === id);
}

function nodeResult(events: EventRecord[], nodeId: string): unknown {
  const event = events.findLast((entry) => entry.kind === 'node.result' &&
    (entry.data as { nodeId?: unknown }).nodeId === nodeId);
  return (event?.data as { result?: unknown } | undefined)?.result;
}

function contentOf(events: EventRecord[], nodeId: string): unknown {
  const result = nodeResult(events, nodeId);
  return result && typeof result === 'object' && !Array.isArray(result) && 'content' in result
    ? (result as { content: unknown }).content : result;
}

function checkRows(checks: CheckResult[]): string[] {
  const shorten = (value: unknown): string => canonicalJson(value).replace(/sha256:([a-fA-F0-9]{12})[a-fA-F0-9]*/g, 'sha256:$1');
  if (checks.length === 0) return ['| (none) | unknown | unavailable | unavailable |', '|---|---|---|---|'];
  return [
    '| Check | Outcome | Expected | Observed |', '|---|---|---|---|',
    ...checks.map((entry) => `| ${entry.checkId} | ${entry.outcome} | ${shorten(entry.expected)} | ${shorten(entry.observed)} |`),
  ];
}

export function createRunReport(input: RunReportInput): ReportDocument {
  const { run, spec, checks, events, operations, quality, candidate } = input;
  const finalize = contentOf(events, 'finalize') as { actions?: unknown } | undefined;
  const actions = Array.isArray(finalize?.actions) ? finalize.actions.filter((value): value is string => typeof value === 'string') : [];
  const narrativeValue = contentOf(events, 'reporter');
  const narrative = typeof narrativeValue === 'string' ? narrativeValue : 'No agent narrative was recorded.';
  const qualityState = typeof quality.state === 'string' ? quality.state : 'unknown';
  const qualityLink = typeof quality.link === 'string' ? quality.link : typeof quality.url === 'string' ? quality.url : undefined;
  const modelCalls = events.filter((event) => event.kind === 'workflow.step.finished' &&
    ['planner', 'recovery', 'diagnoser', 'repair_brief', 'reporter'].includes(String((event.data as { nodeId?: unknown }).nodeId))).length;
  const interruptions = events.filter((event) => event.kind === 'run.interrupted' || event.kind === 'run.failed')
    .map((event) => `${event.kind}: ${String((event.data as { reason?: unknown }).reason ?? 'recorded')}`);
  const recoveries = operations.filter((operation) => operation.status === 'committed')
    .map((operation) => `${operation.tool}: ${operation.disposition === 'reconciled' ? 'reconciled' : 'executed'}${operation.outputs && 'reused' in operation.outputs && operation.outputs.reused === true ? ' (reused)' : ''}`);
  const changedFiles = candidate ? ['artifacts/candidate.sql'] : [];
  const replayChecks = (contentOf(events, 'replay') as { checks?: unknown } | undefined)?.checks;
  const replay = Array.isArray(replayChecks) ? {
    passed: replayChecks.filter((item) => item && typeof item === 'object' && (item as { outcome?: unknown }).outcome === 'pass').length,
    total: replayChecks.length,
  } : undefined;
  const committed = operations.filter((operation) => operation.status === 'committed');
  const operationCounts = new Map<string, number>();
  for (const operation of committed) operationCounts.set(operation.tool, (operationCounts.get(operation.tool) ?? 0) + 1);
  const repeated = [...operationCounts].filter(([, count]) => count > 1).map(([tool]) => tool);
  const runtimeMs = run.endedAt ? Date.parse(run.endedAt) - Date.parse(run.createdAt) : undefined;
  const limitations = [
    'All workload data and measurements are synthetic. Hashes prove integrity, not independent truth.',
    ...(checks.some((check) => check.outcome === 'unknown') ? ['One or more business checks are unknown.'] : []),
    ...(qualityState === 'unknown' ? ['Quality gate evidence is unavailable or was not run.'] : []),
  ];
  const report: ReportDocument = {
    runId: run.runId,
    specHash: hashSpec(spec),
    candidateApproved: spec.scenarioId === 'S1' && Boolean(candidate) &&
      (contentOf(events, 'replay') as { state?: unknown } | undefined)?.state === 'passed' && qualityState === 'passed',
    headline: `${run.status.toUpperCase()} — ${run.verdict ?? 'verdict unavailable'}`,
    status: run.status,
    verdict: run.verdict ?? 'unknown',
    restored: `${spec.serviceId} snapshot ${spec.snapshotId} (scenario ${spec.scenarioId})`,
    checks,
    rto: { value: checkById(checks, 'rto')?.observed ?? 'unknown', units: checkById(checks, 'rto')?.units ?? 'ms' },
    rpo: { value: checkById(checks, 'rpo')?.observed ?? 'unknown', units: checkById(checks, 'rpo')?.units ?? 'seconds' },
    interruptions,
    recoveries,
    ...(input.discrepancy ? { discrepancy: input.discrepancy } : {}),
    resumes: events.filter((event) => event.kind === 'run.resumed').length,
    ...(runtimeMs !== undefined && Number.isFinite(runtimeMs) ? { runtimeMs } : {}),
    ...(replay ? { replay } : {}),
    repeated,
    changedFiles,
    candidateState: candidate ? 'candidate only; not promoted' : 'no candidate recorded',
    sonar: { result: qualityState, ...(qualityLink ? { link: qualityLink } : {}) },
    spendUsd: input.spendUsdMicros / 1_000_000,
    modelCalls,
    actions,
    limitations,
    narrative,
  };
  return report;
}

function recoveryAnswer(report: ReportDocument): string {
  if (report.status === 'blocked') {
    const restored = report.recoveries.some((value) => value.includes('restore_snapshot'));
    return `Unproven. The run stopped before the result could be trusted.${restored ? '' : ' Nothing was restored.'}`;
  }
  if (report.verdict === 'passed') return 'Yes. The backup was restored and every business check passed.';
  if (report.verdict === 'passed_with_candidate') return 'Not yet. The backup is good, but the migration corrupted the data. A verified repair is waiting for your approval.';
  if (report.verdict === 'failed') return 'No. The restored data is wrong and no repair passed every gate.';
  return 'Unknown. Treat this backup as unproven.';
}

function checkLabel(id: string): string {
  if (id === 'data_digest') return 'The restored data differs from the backup';
  if (id === 'order_total_invariant') return 'Order totals do not add up';
  return id.replaceAll('_', ' ');
}

function failureLines(report: ReportDocument): string[] {
  const failures = report.checks.filter((check) => check.outcome === 'fail' || check.outcome === 'unknown');
  const lines = report.discrepancy ? [`- **${report.discrepancy.sku} cost $${report.discrepancy.backupUsd.toFixed(2)} in the backup and $${report.discrepancy.restoredUsd.toFixed(2)} after the migration.**`] : [];
  lines.push(...failures.map((check) => `- ${checkLabel(check.checkId)}${check.outcome === 'unknown' ? ' (unknown)' : ''}.`));
  return lines.length ? lines : ['- Nothing.'];
}

function needsYou(report: ReportDocument): string[] {
  if (report.verdict === 'passed') return ['- Nothing.'];
  if (report.candidateApproved) return ['- Read the proposed change, then approve or reject it. Nothing is applied until you do.'];
  return report.actions.length ? report.actions.map((value) => `- ${value}`) : ['- Read the failure below.'];
}

function repeatLines(report: ReportDocument): string[] {
  const repeated = report.repeated ?? [...new Set(report.recoveries.filter((value, index, all) => all.findIndex((other) => other.split(':')[0] === value.split(':')[0]) !== index).map((value) => value.split(':')[0]))];
  return repeated.length ? repeated.map((tool) => `- Repeated operation: ${tool}.`) : ['- No operation was repeated.'];
}

export function renderRunReport(report: ReportDocument): { markdown: string; json: ReportDocument } {
  const answer = recoveryAnswer(report);
  const candidate = report.candidateState !== 'no candidate recorded';
  const resumeCount = report.resumes ?? 0;
  const runtime = report.runtimeMs === undefined ? 'unknown' : `${(report.runtimeMs / 1000).toFixed(1)} s`;
  const interruptions = resumeCount === 0 ? ['- None.'] : [`- The run was interrupted and resumed ${resumeCount === 1 ? 'once' : `${resumeCount} times`}.`];
  const markdown = [
    `# Morning report — ${report.runId}`,
    '', `**${answer}**`,
    '', '## Needs you',
    ...needsYou(report),
    '', '## What went wrong', ...failureLines(report),
    ...(candidate ? ['', '## Repair', '- Tirion proposed this repair; it has not been promoted.', ...(report.replay ? [`- Replay: ${report.replay.passed} of ${report.replay.total} checks passed.`] : []), `- SonarQube: ${report.sonar.result}${report.sonar.link ? ` (${report.sonar.link})` : ''}`, '- Not applied to any system.'] : []),
    '', '## Interruptions', ...interruptions,
    ...(report.interruptions.length ? report.interruptions.map((value) => `- ${value}`) : []),
    ...repeatLines(report),
    '', '## Time and cost', `- Runtime: ${runtime}.`, `- ${report.modelCalls} model calls; $${report.spendUsd.toFixed(6)}.`, `- RTO: ${String(report.rto.value)} ${report.rto.units}.`, `- RPO: ${String(report.rpo.value)} ${report.rpo.units}.`,
    '', '## All checks', ...checkRows(report.checks),
    '', '## Operations', ...(report.recoveries.length ? report.recoveries.map((value) => `- ${value}`) : ['- None.']),
    '', '## Agent note', 'Written by a model. The answers above come from recorded checks.', '', report.narrative.replaceAll('**', ''),
    '', '## Limits', ...(report.limitations.length ? report.limitations.map((value) => `- ${value}`) : ['- None.']),
    '', '## Record', `- Spec hash: ${report.specHash}.`, `- Restored: ${report.restored}.`, `- Status: ${report.status}; verdict: ${report.verdict}.`, '',
  ].join('\n');
  return { markdown, json: report };
}

export function renderShiftReport(reports: ReportDocument[]): string {
  const passed = reports.filter((report) => report.status === 'passed').length;
  const falsePasses = reports.filter((report) => report.status === 'passed' && deriveVerdict(report.checks) !== 'passed' &&
    !(report.candidateApproved && deriveVerdict(report.checks) === 'failed')).length;
  const effects = reports.flatMap((report) => report.recoveries);
  const spend = reports.reduce((total, report) => total + report.spendUsd, 0);
  const interventions = reports.reduce((total, report) => total + report.actions.length, 0);
  const duplicatedEffects = effects.length - new Set(effects).size;
  return [
    '# Shift summary', '',
    `- Runs: ${reports.length} (${passed} passed, ${reports.filter((report) => report.status === 'failed').length} failed, ${reports.filter((report) => report.status === 'blocked').length} blocked, ${reports.filter((report) => report.status === 'unknown').length} unknown).`,
    `- False passes: ${falsePasses}${falsePasses === 0 ? ' (computed from recorded checks)' : ''}.`,
    `- Duplicated effects: ${duplicatedEffects}; committed/reconciled effects: ${effects.length}.`,
    `- Human interventions: ${interventions}; spend: $${spend.toFixed(6)}.`, '',
  ].join('\n');
}

export function checksVerdict(checks: CheckResult[]): 'passed' | 'failed' | 'unknown' {
  return deriveVerdict(checks);
}
