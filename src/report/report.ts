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
  if (checks.length === 0) return ['| (none) | unknown | unavailable | unavailable |', '|---|---|---|---|'];
  return [
    '| Check | Outcome | Expected | Observed |', '|---|---|---|---|',
    ...checks.map((entry) => `| ${entry.checkId} | ${entry.outcome} | ${canonicalJson(entry.expected)} | ${canonicalJson(entry.observed)} |`),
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

export function renderRunReport(report: ReportDocument): { markdown: string; json: ReportDocument } {
  const markdown = [
    `# Morning report — ${report.runId}`,
    '', `**${report.headline}** · synthetic reference workload`,
    `Spec hash: ${report.specHash}`,

    '', `## Restored`, report.restored,
    '', '## Business checks', ...checkRows(report.checks),
    '', `## Recovery objectives (synthetic)`,
    `- RTO: ${String(report.rto.value)} ${report.rto.units}`,
    `- RPO: ${String(report.rpo.value)} ${report.rpo.units}`,
    '', '## Interruptions and recoveries',
    ...(report.interruptions.length ? report.interruptions.map((value) => `- ${value}`) : ['- None recorded.']),
    ...(report.recoveries.length ? report.recoveries.map((value) => `- ${value}`) : ['- No committed operations recorded.']),
    '', '## Changes and quality gate',
    `- Changed files: ${report.changedFiles.length ? report.changedFiles.join(', ') : 'none'}`,
    `- Candidate: ${report.candidateState}`,
    `- SonarQube: ${report.sonar.result}${report.sonar.link ? ` (${report.sonar.link})` : ''}`,
    '', '## Spend',
    `- $${report.spendUsd.toFixed(6)}; ${report.modelCalls} model calls recorded`,
    '', '## Needs you',
    ...(report.actions.length ? report.actions.map((value) => `- ${value}`) : ['- No action recorded.']),
    '', '## Narrative (agent note; not an oracle)', report.narrative,
    '', '## Limitations', ...report.limitations.map((value) => `- ${value}`), '',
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
