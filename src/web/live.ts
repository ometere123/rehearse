import { existsSync, lstatSync, mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { confinePath } from '../sandbox/paths.ts';
import { childEnv, resumeAfterLease, spawnCli } from '../shift/shift.ts';
import { LIVE_REPAIR_CAP_USD, liveRepair, liveTirionPath, type LiveRepair } from './live-repair.ts';
import { LIVE_RUN_CAP_MICROS, type PublicQuota } from './quota.ts';

export const LIVE_SCENARIOS = ['S0', 'S1', 'S2', 'S3'] as const;
export type LiveScenario = typeof LIVE_SCENARIOS[number];
// Omega alone needs about 170 MB unbounded, and the free host has 512 MB for everything.
const CHILD_NODE_OPTIONS = '--max-old-space-size=128 --max-semi-space-size=2';
export interface LiveRunOptions { home: string; scenario: LiveScenario; runId: string; env: NodeJS.ProcessEnv; localTestMode?: boolean; quota: PublicQuota; quotaDay: string }
export interface LiveRunStatus {
  runId: string; scenario: LiveScenario; state: string; phases: string[];
  workflow: Array<{ node: string; actor: string; status: string; ms: number; process: 1 | 2 }>;
  agentCalls: number; costUsd: number; verdict: string | null; checks: { passed: number; total: number };
  operations: Record<string, { count: number; dispositions: Record<string, number> }>;
  reporterNote: string; repair?: LiveRepair;
}
function publicChildEnv(options: LiveRunOptions, mode: 'local' | 'live', fault: string | undefined, temporary: string): NodeJS.ProcessEnv {
  const { home, scenario, env } = options;
  const child = childEnv(mode, fault, LIVE_RUN_CAP_MICROS / 1_000_000, true, env);
  if (scenario === 'S1') {
    child.TIRION_BIN = liveTirionPath(home, env);
    child.REHEARSE_REPAIR_CAP_USD = String(LIVE_REPAIR_CAP_USD);
  } else {
    for (const key of ['SONAR_TOKEN', 'SONAR_ORGANIZATION', 'SONAR_PROJECT_KEY', 'SONAR_CANDIDATE_PROJECT_KEY', 'TIRION_BIN']) delete child[key];
  }
  child.TMPDIR = temporary;
  child.REHEARSE_ALLOWED_ROOT = env.REHEARSE_ALLOWED_ROOT ?? confinePath(home, 'live home');
  child.NODE_OPTIONS = CHILD_NODE_OPTIONS;
  child.NODE_COMPILE_CACHE = confinePath(join(home, 'compile-cache'), 'compile cache');
  return child;
}
function completedSpend(home: string, runId: string): number | undefined {
  const path = confinePath(join(home, 'journal.db'), 'journal database path');
  if (!existsSync(path)) return undefined;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db.prepare('SELECT r.status, COALESCE(SUM(s.cost_usd_micros),0) AS total FROM runs r LEFT JOIN spend s ON s.run_id=r.run_id WHERE r.run_id=? GROUP BY r.run_id').get(runId) as { status: string; total: number } | undefined;
    if (!row || !['passed', 'failed', 'blocked', 'unknown'].includes(row.status)) return undefined;
    return Number(row.total);
  } finally { db.close(); }
}
export async function executePublicLiveRun(options: LiveRunOptions): Promise<void> {
  const { home, scenario, runId, quota, quotaDay } = options;
  const mode = options.localTestMode ? 'local' : 'live';
  const fault = scenario === 'S3' ? 'after-effect:restore_snapshot' : undefined;
  const marker = confinePath(join(home, 'runs', runId, 'fault-fired'), 'fault marker');
  const args = ['start', '--scenario', scenario, '--seed', '23', '--mode', mode, '--home', confinePath(home, 'live home'), '--id', runId, '--json'];
  const temporary = confinePath(join(home, 'live-tmp', runId), 'live temporary directory');
  mkdirSync(temporary, { recursive: true, mode: 0o700 });
  try {
    const first = await spawnCli(args, publicChildEnv(options, mode, fault, temporary), scenario === 'S1' ? 720_000 : 240_000, scenario === 'S3' ? marker : undefined);
    if (scenario === 'S3' && first.signal === 'SIGKILL' && existsSync(marker)) {
      await resumeAfterLease(runId, home, mode, LIVE_RUN_CAP_MICROS / 1_000_000, publicChildEnv(options, mode, undefined, temporary), true, 240_000);
    }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
  const actualSpend = completedSpend(home, runId);
  if (actualSpend !== undefined) await quota.settle(actualSpend, quotaDay);
}
function eventActor(data: unknown): string {
  if (data !== null && typeof data === 'object' && 'actor' in data && typeof data.actor === 'string') return data.actor;
  if (data !== null && typeof data === 'object' && 'nodeId' in data && typeof data.nodeId === 'string') return data.nodeId;
  return 'workflow';
}
const TERMINAL_STATUS = new Set(['passed', 'failed', 'blocked', 'unknown']);
type LiveEvent = { seq: number; ts: string; kind: string; data: string };
type WorkflowStep = { node: string; actor: string; status: string; ms: number; process: 1 | 2 };
type LiveRunRow = { scenario_id: string; status: string; verdict: string | null };
type EndState = { scenario: LiveScenario; launchFailed: boolean; processEnded: boolean };

function eventNode(data: unknown): string { return data !== null && typeof data === 'object' && 'nodeId' in data && typeof data.nodeId === 'string' ? data.nodeId : 'workflow'; }
function eventRecord(event: LiveEvent): Record<string, unknown> {
  const parsed: unknown = JSON.parse(event.data);
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}
function failedLiveStatus(runId: string, ended: EndState | undefined, phase: string): LiveRunStatus {
  return { runId, scenario: ended?.scenario ?? 'S0', state: 'failed', phases: [phase], workflow: [], agentCalls: 0, costUsd: 0,
    verdict: null, checks: { passed: 0, total: 0 }, operations: {}, reporterNote: '' };
}
function missingLiveStatus(runId: string, ended?: EndState): LiveRunStatus | undefined {
  if (ended?.launchFailed) return failedLiveStatus(runId, ended, 'The run failed to launch.');
  if (ended?.processEnded) return failedLiveStatus(runId, ended, 'The process ended without a terminal journal status.');
  return undefined;
}
function guardedRunDirectory(home: string, runId: string): { root: string; runDir: string; dbPath: string } | undefined {
  const root = confinePath(join(home, 'runs'), 'runs directory');
  const dbPath = confinePath(join(home, 'journal.db'), 'journal database path');
  const runDir = confinePath(join(root, runId), 'live run directory');
  try {
    if (lstatSync(root).isSymbolicLink() || !lstatSync(root).isDirectory() || lstatSync(runDir).isSymbolicLink() || !lstatSync(runDir).isDirectory()) return undefined;
    return { root, runDir, dbPath };
  } catch { return undefined; }
}
function readRunRow(db: DatabaseSync, runId: string): LiveRunRow | undefined {
  return db.prepare('SELECT scenario_id,status,verdict FROM runs WHERE run_id=? AND mode IN (?,?)').get(runId, 'live', 'local-deterministic') as LiveRunRow | undefined;
}
function readWorkflow(events: LiveEvent[]): Map<string, WorkflowStep> {
  const steps = new Map<string, WorkflowStep>();
  let process: 1 | 2 = 1;
  for (const event of events) {
    if (event.kind === 'run.resumed') { process = 2; continue; }
    if (!event.kind.startsWith('workflow.step.')) continue;
    const data = eventRecord(event);
    const node = eventNode(data);
    const key = `${process}:${node}`;
    const entry = steps.get(key) ?? { node, actor: eventActor(data), status: 'pending', ms: 0, process };
    entry.status = event.kind.slice('workflow.step.'.length);
    if (typeof data.durationMs === 'number') entry.ms += data.durationMs;
    steps.set(key, entry);
  }
  return steps;
}
function summarizeOperations(db: DatabaseSync, runId: string): { rows: Array<{ tool: string; status: string; disposition: string }>; summary: LiveRunStatus['operations'] } {
  const rows = db.prepare('SELECT tool,status,disposition FROM operations WHERE run_id=?').all(runId) as Array<{ tool: string; status: string; disposition: string }>;
  const summary: LiveRunStatus['operations'] = {};
  for (const row of rows) {
    const group = summary[row.tool] ?? { count: 0, dispositions: {} };
    if (row.status === 'committed') group.count += 1;
    group.dispositions[row.disposition] = (group.dispositions[row.disposition] ?? 0) + 1;
    summary[row.tool] = group;
  }
  return { rows, summary };
}
function nodeContent(events: LiveEvent[], node: string): unknown {
  const event = events.findLast((candidate) => candidate.kind === 'node.result' && eventRecord(candidate).nodeId === node);
  const result = event ? eventRecord(event).result : undefined;
  return result !== null && typeof result === 'object' && !Array.isArray(result) ? (result as Record<string, unknown>).content : undefined;
}
function contentFields(events: LiveEvent[], node: string): Record<string, unknown> | undefined {
  const content = nodeContent(events, node);
  return content !== null && typeof content === 'object' && !Array.isArray(content) ? content as Record<string, unknown> : undefined;
}
function checkResults(events: LiveEvent[]): { passed: number; total: number } {
  const found = contentFields(events, 'verify')?.checks;
  const checks = Array.isArray(found) ? found as Array<{ outcome?: string }> : [];
  return { passed: checks.filter((check) => check.outcome === 'pass').length, total: checks.length };
}
function reporterNote(events: LiveEvent[]): string {
  const content = nodeContent(events, 'reporter');
  return typeof content === 'string' ? content : '';
}
function resumePhase(db: DatabaseSync, runId: string, events: LiveEvent[], phases: string[]): void {
  const resumed = events.find((event) => event.kind === 'run.resumed');
  if (!resumed) return;
  const checkpoints = db.prepare('SELECT seq,created_at FROM checkpoints WHERE run_id=?').all(runId) as Array<{ seq: number; created_at: string }>;
  const before = checkpoints.filter((row) => Date.parse(row.created_at) < Date.parse(resumed.ts)).sort((left, right) => right.seq - left.seq)[0];
  phases.push(`Process 2 resumed from checkpoint ${before?.seq ?? 0}`);
}
function s3Phases(db: DatabaseSync, runId: string, runDir: string, run: LiveRunRow, events: LiveEvent[], rows: Array<{ tool: string; status: string }>): string[] {
  const phases = ['Process 1 started'];
  if (existsSync(join(runDir, 'fault-fired'))) phases.push('Killed (SIGKILL) after the restore took effect');
  resumePhase(db, runId, events, phases);
  if (TERMINAL_STATUS.has(run.status)) phases.push('Finished');
  const restoreCount = rows.filter((row) => row.tool === 'restore_snapshot' && row.status === 'committed').length;
  const orderCount = rows.filter((row) => row.tool === 'order_flow' && row.status === 'committed').length;
  if (restoreCount === 1 && orderCount === 1) phases.push('No action repeated');
  return phases;
}
function statusPhases(db: DatabaseSync, runId: string, runDir: string, run: LiveRunRow, events: LiveEvent[], rows: Array<{ tool: string; status: string }>, workflow: Map<string, WorkflowStep>): string[] {
  const phases = run.scenario_id === 'S3' ? s3Phases(db, runId, runDir, run, events, rows) : [];
  const hasRestore = rows.some((row) => row.tool === 'restore_snapshot' && row.status === 'committed');
  const agentNodes = new Set(['planner', 'recovery', 'diagnoser', 'repair_brief', 'reporter']);
  const hasAgent = [...workflow.values()].some((step) => agentNodes.has(step.node));
  if (TERMINAL_STATUS.has(run.status) && !hasAgent && !hasRestore) phases.push('No agent and no restore ran');
  return phases;
}
function processFailure(ended: EndState | undefined, terminal: boolean): string | undefined {
  if (ended?.launchFailed) return 'The run failed to launch.';
  if (ended?.processEnded && !terminal) return 'The process ended without a terminal journal status.';
  return undefined;
}

export function publicLiveRunStatus(home: string, runId: string, ended?: EndState): LiveRunStatus | undefined {
  const missing = () => missingLiveStatus(runId, ended);
  const paths = guardedRunDirectory(home, runId);
  if (!paths) return missing();
  let db: DatabaseSync;
  try { db = new DatabaseSync(paths.dbPath, { readOnly: true }); }
  catch { return missing(); }
  try {
    const run = readRunRow(db, runId);
    if (!run || !LIVE_SCENARIOS.some((scenario) => scenario === run.scenario_id)) return missing();
    const events = db.prepare('SELECT seq,ts,kind,data FROM events WHERE run_id=? ORDER BY seq').all(runId) as LiveEvent[];
    const workflow = readWorkflow(events);
    const { rows, summary } = summarizeOperations(db, runId);
    const spend = db.prepare('SELECT COALESCE(SUM(cost_usd_micros),0) AS total, COALESCE(SUM(CASE WHEN source != ? THEN 1 ELSE 0 END),0) AS calls FROM spend WHERE run_id=?').get('tirion', runId) as { total: number; calls: number };
    const phases = statusPhases(db, runId, paths.runDir, run, events, rows, workflow);
    const terminal = TERMINAL_STATUS.has(run.status);
    const failure = processFailure(ended, terminal);
    if (failure) phases.push(failure);
    return { runId, scenario: run.scenario_id as LiveScenario, state: failure ? 'failed' : run.status, phases,
      workflow: [...workflow.values()], agentCalls: Number(spend.calls), costUsd: Number(spend.total) / 1_000_000,
      verdict: run.verdict, checks: checkResults(events), operations: summary, reporterNote: reporterNote(events),
      ...(run.scenario_id === 'S1' ? { repair: liveRepair(paths.runDir, (node) => contentFields(events, node), run.verdict) } : {}) };
  } finally { db.close(); }
}
