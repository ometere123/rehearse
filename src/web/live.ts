import { existsSync, lstatSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { confinePath } from '../sandbox/paths.ts';
import { childEnv, resumeAfterLease, spawnCli } from '../shift/shift.ts';
import { LIVE_RUN_CAP_MICROS, type PublicQuota } from './quota.ts';

export type LiveScenario = 'S0' | 'S2' | 'S3';
export interface LiveRunOptions { home: string; scenario: LiveScenario; runId: string; env: NodeJS.ProcessEnv; localTestMode?: boolean; quota: PublicQuota; quotaDay: string }
export interface LiveRunStatus {
  runId: string; scenario: LiveScenario; state: string; phases: string[];
  workflow: Array<{ node: string; actor: string; status: string; ms: number; process: 1 | 2 }>;
  agentCalls: number; costUsd: number; verdict: string | null; checks: { passed: number; total: number };
  operations: Record<string, { count: number; dispositions: Record<string, number> }>;
  reporterNote: string;
}
function publicChildEnv(mode: 'local' | 'live', fault: string | undefined, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const child = childEnv(mode, fault, LIVE_RUN_CAP_MICROS / 1_000_000, true, env);
  for (const key of ['SONAR_TOKEN', 'SONAR_ORGANIZATION', 'SONAR_PROJECT_KEY', 'SONAR_CANDIDATE_PROJECT_KEY', 'TIRION_BIN']) delete child[key];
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
  const { home, scenario, runId, env, quota, quotaDay } = options;
  const mode = options.localTestMode ? 'local' : 'live';
  const fault = scenario === 'S3' ? 'after-effect:restore_snapshot' : undefined;
  const marker = confinePath(join(home, 'runs', runId, 'fault-fired'), 'fault marker');
  const args = ['start', '--scenario', scenario, '--seed', '23', '--mode', mode, '--home', confinePath(home, 'live home'), '--id', runId, '--json'];
  const first = await spawnCli(args, publicChildEnv(mode, fault, env), 240_000, scenario === 'S3' ? marker : undefined);
  if (scenario === 'S3' && first.signal === 'SIGKILL' && existsSync(marker)) {
    await resumeAfterLease(runId, home, mode, LIVE_RUN_CAP_MICROS / 1_000_000, env, true, 240_000);
  }
  const actualSpend = completedSpend(home, runId);
  if (actualSpend !== undefined) await quota.settle(actualSpend, quotaDay);
}
function eventActor(data: unknown): string {
  if (data !== null && typeof data === 'object' && 'actor' in data && typeof data.actor === 'string') return data.actor;
  if (data !== null && typeof data === 'object' && 'nodeId' in data && typeof data.nodeId === 'string') return data.nodeId;
  return 'workflow';
}
function eventNode(data: unknown): string { return data !== null && typeof data === 'object' && 'nodeId' in data && typeof data.nodeId === 'string' ? data.nodeId : 'workflow'; }
export function publicLiveRunStatus(home: string, runId: string, ended?: { scenario: LiveScenario; launchFailed: boolean; processEnded: boolean }): LiveRunStatus | undefined {
  const failedStatus = (phase: string): LiveRunStatus => ({ runId, scenario: ended?.scenario ?? 'S0', state: 'failed', phases: [phase], workflow: [], agentCalls: 0, costUsd: 0, verdict: null, checks: { passed: 0, total: 0 }, operations: {}, reporterNote: '' });
  const missingStatus = (): LiveRunStatus | undefined => {
    if (ended?.launchFailed) return failedStatus('The run failed to launch.');
    if (ended?.processEnded) return failedStatus('The process ended without a terminal journal status.');
    return undefined;
  };
  const root = confinePath(join(home, 'runs'), 'runs directory');
  const dbPath = confinePath(join(home, 'journal.db'), 'journal database path');
  const runDir = confinePath(join(root, runId), 'live run directory');
  try {
    if (lstatSync(root).isSymbolicLink() || !lstatSync(root).isDirectory() || lstatSync(runDir).isSymbolicLink() || !lstatSync(runDir).isDirectory()) {
      return missingStatus();
    }
  } catch {
    return ended?.launchFailed ? failedStatus('The run failed to launch.') : ended?.processEnded ? failedStatus('The process ended without a terminal journal status.') : undefined;
  }
  let db: DatabaseSync;
  try { db = new DatabaseSync(dbPath, { readOnly: true }); }
  catch { return missingStatus(); }
  try {
    const run = db.prepare('SELECT scenario_id,status,verdict FROM runs WHERE run_id=? AND mode IN (?,?)').get(runId, 'live', 'local-deterministic') as { scenario_id: string; status: string; verdict: string | null } | undefined;
    if (!run || !['S0', 'S2', 'S3'].includes(run.scenario_id)) return missingStatus();
    const events = db.prepare('SELECT seq,ts,kind,data FROM events WHERE run_id=? ORDER BY seq').all(runId) as { seq: number; ts: string; kind: string; data: string }[];
    const workflowMap = new Map<string, { node: string; actor: string; status: string; ms: number; process: 1 | 2 }>();
    let process: 1 | 2 = 1;
    for (const event of events) {
      if (event.kind === 'run.resumed') { process = 2; continue; }
      const data = JSON.parse(event.data) as unknown;
      if (!event.kind.startsWith('workflow.step.')) continue;
      const node = eventNode(data); const key = `${process}:${node}`;
      const entry = workflowMap.get(key) ?? { node, actor: eventActor(data), status: 'pending', ms: 0, process };
      entry.status = event.kind.slice('workflow.step.'.length);
      if (data !== null && typeof data === 'object' && 'durationMs' in data && typeof data.durationMs === 'number') entry.ms += data.durationMs;
      workflowMap.set(key, entry);
    }
    const opRows = db.prepare('SELECT tool,status,disposition FROM operations WHERE run_id=?').all(runId) as { tool: string; status: string; disposition: string }[];
    const operations: LiveRunStatus['operations'] = {};
    for (const row of opRows) {
      const group = operations[row.tool] ?? { count: 0, dispositions: {} };
      group.count += row.status === 'committed' ? 1 : 0;
      group.dispositions[row.disposition] = (group.dispositions[row.disposition] ?? 0) + 1;
      operations[row.tool] = group;
    }
    const checksEvent = events.findLast((event) => event.kind === 'node.result' && (JSON.parse(event.data) as { nodeId?: string }).nodeId === 'verify');
    const checkData = checksEvent ? (JSON.parse(checksEvent.data) as { result?: { content?: { checks?: { outcome?: string }[] } } }).result?.content?.checks ?? [] : [];
    const spendRow = db.prepare('SELECT COALESCE(SUM(cost_usd_micros),0) AS total, COALESCE(SUM(CASE WHEN source != ? THEN 1 ELSE 0 END),0) AS calls FROM spend WHERE run_id=?').get('tirion', runId) as { total: number; calls: number };
    const phases: string[] = [];
    if (run.scenario_id === 'S3') {
      phases.push('Process 1 started');
      if (existsSync(join(runDir, 'fault-fired'))) phases.push('Killed (SIGKILL) after the restore took effect');
      const resumed = events.find((event) => event.kind === 'run.resumed');
      if (resumed) {
        const checkpointRows = db.prepare('SELECT seq,created_at FROM checkpoints WHERE run_id=?').all(runId) as { seq: number; created_at: string }[];
        const beforeResume = checkpointRows.filter((checkpoint) => Date.parse(checkpoint.created_at) < Date.parse(resumed.ts)).sort((left, right) => right.seq - left.seq)[0];
        phases.push(`Process 2 resumed from checkpoint ${beforeResume?.seq ?? 0}`);
      }
      if (['passed', 'failed', 'blocked', 'unknown'].includes(run.status)) phases.push('Finished');
      const restores = opRows.filter((item) => item.tool === 'restore_snapshot' && item.status === 'committed').length;
      const orders = opRows.filter((item) => item.tool === 'order_flow' && item.status === 'committed').length;
      if (restores) phases.push(`Committed restore count: ${restores}`);
      if (orders) phases.push(`Committed order count: ${orders}`);
      if (restores === 1 && orders === 1) phases.push('No action repeated');
    }
    const restoreCommitted = opRows.some((item) => item.tool === 'restore_snapshot' && item.status === 'committed');
    const untouchedNodes = new Set(['planner', 'recovery', 'diagnoser', 'repair_brief', 'reporter']);
    const agentWorkflowRan = [...workflowMap.values()].some((step) => untouchedNodes.has(step.node));
    if (['passed', 'failed', 'blocked', 'unknown'].includes(run.status) && !agentWorkflowRan && !restoreCommitted) phases.push('No agent and no restore ran');
    const reporter = events.findLast((event) => event.kind === 'node.result' && (JSON.parse(event.data) as { nodeId?: string }).nodeId === 'reporter');
    const reporterContent = reporter ? (JSON.parse(reporter.data) as { result?: { content?: unknown } }).result?.content : undefined;
    const note = typeof reporterContent === 'string' ? reporterContent : '';
    const terminal = ['passed', 'failed', 'blocked', 'unknown'].includes(run.status);
    let processFailure: string | undefined;
    if (ended?.launchFailed) processFailure = 'The run failed to launch.';
    else if (ended?.processEnded && !terminal) processFailure = 'The process ended without a terminal journal status.';
    if (processFailure) phases.push(processFailure);
    return { runId, scenario: run.scenario_id as LiveScenario, state: processFailure ? 'failed' : run.status, phases,
      workflow: [...workflowMap.values()], agentCalls: Number(spendRow.calls), costUsd: Number(spendRow.total) / 1_000_000,
      verdict: run.verdict, checks: { passed: checkData.filter((check) => check.outcome === 'pass').length, total: checkData.length },
      operations, reporterNote: note };
  } finally { db.close(); }
}
