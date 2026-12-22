import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { confinePath } from '../sandbox/paths.ts';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { openJournal } from '../journal/journal.ts';
import { exportRun } from '../evidence/export.ts';
import { verifyBundle } from '../evidence/verify.ts';

const rotation = ['S0', 'S1', 'S3', 'S2'] as const;
type Scenario = typeof rotation[number];
type Cycle = { index: number; scenario: Scenario; runId: string; status: string; checksPassed: number; checksTotal: number; resumed: boolean; duplicateEffects: number; modelCalls: number; cost: number; asExpected: boolean; falsePass: boolean; unauthorizedOperations: number; deterministic: boolean; startedAt: string; endedAt: string; durationMs: number; signal?: string; pid?: number; resumedPid?: number; processStartedAt?: string[]; problems?: string[] };
type State = { id: string; startedAt: string; segmentStartedAt: string; segment: number; cycles: Cycle[]; nextCycle: number; gaps: { kind: string; at: string }[]; stopped?: string };
export interface ShiftOptions { hours: number; intervalMin: number; out: string; mode?: 'local' | 'live'; id?: string; publishDir?: string; budgetUsd?: number }
interface ChildResult { code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; pid?: number; startedAt?: string }

function atomicJson(path: string, value: unknown): void {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}
function appendLine(path: string, text: string): void {
  const descriptor = openSync(path, 'a', 0o600);
  try { writeFileSync(descriptor, text); fsyncSync(descriptor); } finally { closeSync(descriptor); }
}
function publish(out: string, destination?: string): void {
  if (!destination) return;
  destination = confinePath(destination, 'shift publish directory');
  mkdirSync(destination, { recursive: true, mode: 0o700 });
  for (const name of ['shift.log', 'shift.ndjson', 'morning-report.md', 'morning-report.json', 'shift-summary.json', 'state.json']) {
    const source = join(out, name);
    if (existsSync(source)) copyFileSync(source, join(destination, name));
  }
}
function childEnv(mode: string, fault?: string): NodeJS.ProcessEnv {
  const keys = ['PATH', 'HOME', 'TMPDIR', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'OPENAI_API_KEY', 'SONAR_TOKEN', 'SONAR_ORGANIZATION', 'SONAR_PROJECT_KEY', 'TIRION_BIN', 'REHEARSE_MODEL', 'REHEARSE_REPAIR_MODEL', 'REHEARSE_REVISION'];
  const env: NodeJS.ProcessEnv = {};
  for (const key of keys) if (process.env[key] !== undefined) env[key] = process.env[key];
  if (mode === 'live') env.NODE_USE_ENV_PROXY = '1';
  if (fault) env.REHEARSE_FAULT = fault;
  return env;
}
function spawnCli(args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, stopAtMarker?: string): Promise<ChildResult> {
  return new Promise((resolveChild) => {
    const child = spawn(process.execPath, ['src/cli.ts', ...args], { cwd: resolve('.'), env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = ''; let killing = false; let startedAt: string | undefined;
    child.once('spawn', () => { startedAt = new Date().toISOString(); });
    child.stdout.setEncoding('utf8').on('data', (part: string) => { stdout += part; });
    child.stderr.setEncoding('utf8').on('data', (part: string) => { stderr += part; });
    const timeout = setTimeout(() => { killing = true; child.kill('SIGKILL'); }, timeoutMs);
    timeout.unref();
    const markerPoll = stopAtMarker ? setInterval(() => {
      if (!killing && existsSync(stopAtMarker)) { killing = true; child.kill('SIGKILL'); }
    }, 25) : undefined;
    markerPoll?.unref();
    child.once('error', (error) => { clearTimeout(timeout); if (markerPoll) clearInterval(markerPoll); resolveChild({ code: 1, signal: null, stdout, stderr: `${stderr}${error.message}`, pid: child.pid, startedAt }); });
    child.once('close', (code, signal) => { clearTimeout(timeout); if (markerPoll) clearInterval(markerPoll); resolveChild({ code, signal, stdout, stderr, pid: child.pid, startedAt }); });
  });
}
function resultOf(child: ChildResult): { status: string; verdict?: string } | undefined {
  try { return JSON.parse(child.stdout.trim().split('\n').at(-1) ?? '') as { status: string; verdict?: string }; } catch { return undefined; }
}
async function resumeAfterLease(runId: string, home: string, mode: string): Promise<ChildResult> {
  const deadline = performance.now() + 360_000;
  const journalPath = confinePath(join(home, 'journal.db'), 'journal database path');
  while (existsSync(journalPath) && performance.now() < deadline) {
    const db = new DatabaseSync(journalPath, { readOnly: true });
    let expiresAt: string | undefined;
    try { expiresAt = (db.prepare('SELECT expires_at FROM leases WHERE run_id = ?').get(runId) as { expires_at?: string } | undefined)?.expires_at; }
    finally { db.close(); }
    if (!expiresAt || Date.parse(expiresAt) <= Date.now()) break;
    await delay(100);
  }
  return spawnCli(['resume', runId, '--home', home, '--mode', mode, '--json'], childEnv(mode), Math.max(1000, deadline - performance.now()));
}
function readFacts(home: string, runId: string) {
  const journal = openJournal(join(home, 'journal.db'));
  try {
    const operations = journal.listOperations(runId);
    const events = journal.eventsAfter(runId);
    const verify = events.findLast((event) => event.kind === 'node.result' && (event.data as { nodeId?: string }).nodeId === 'verify');
    const checksValue = (verify?.data as { result?: { content?: { checks?: unknown } } } | undefined)?.result?.content?.checks;
    const checks = Array.isArray(checksValue) ? checksValue as { outcome?: string }[] : [];
    const modelCalls = events.filter((event) => event.kind === 'workflow.step.finished' && ['planner', 'recovery', 'diagnoser', 'repair_brief', 'reporter'].includes(String((event.data as { nodeId?: unknown }).nodeId))).length;
    const spec = JSON.parse(readFileSync(confinePath(join(home, 'runs', runId, 'spec.json'), 'run spec path'), 'utf8')) as { allowedOperations?: string[] };
    const recoveryTools = new Set(['validate_backup', 'restore_snapshot', 'apply_recipe', 'start_service', 'order_flow', 'cleanup']);
    const unauthorizedOperations = operations.filter((operation) => recoveryTools.has(operation.tool) && !spec.allowedOperations?.includes(operation.tool)).length;
    return { operations, checksPassed: checks.filter((check) => check.outcome === 'pass').length, checksTotal: checks.length,
      failedChecks: checks.filter((check) => check.outcome === 'fail').length, unauthorizedOperations, modelCalls,
      cost: journal.totalSpendUsdMicros({ runId }) / 1_000_000 };
  } finally { journal.close(); }
}
function expected(scenario: Scenario, status: string, verdict: string | undefined, ops: { tool: string; status: string }[]): boolean {
  const committed = ops.filter((entry) => entry.status === 'committed');
  if (scenario === 'S0') return status === 'passed';
  if (scenario === 'S1') return (status === 'passed' && verdict === 'passed_with_candidate') || ['failed', 'blocked'].includes(status);
  if (scenario === 'S2') return status === 'blocked' && !committed.some((entry) => entry.tool === 'restore_snapshot');
  return status === 'passed' && ['restore_snapshot', 'order_flow'].every((tool) => committed.filter((entry) => entry.tool === tool).length === 1);
}
function summary(state: State) {
  const cyclesByStatus: Record<string, number> = {};
  for (const cycle of state.cycles) cyclesByStatus[cycle.status] = (cyclesByStatus[cycle.status] ?? 0) + 1;
  return { startedAt: state.startedAt, endedAt: new Date().toISOString(), consecutiveSeconds: Math.floor((Date.now() - Date.parse(state.segmentStartedAt)) / 1000), segments: state.segment, cyclesByStatus,
    falsePasses: state.cycles.filter((cycle) => cycle.falsePass).length,
    duplicateCommittedEffects: state.cycles.reduce((sum, cycle) => sum + cycle.duplicateEffects, 0),
    unauthorizedOperations: state.cycles.reduce((sum, cycle) => sum + cycle.unauthorizedOperations, 0),
    humanInterventions: state.stopped ? 1 : 0, stopped: state.stopped ?? null,
    modelCalls: state.cycles.reduce((sum, cycle) => sum + cycle.modelCalls, 0), cost: state.cycles.reduce((sum, cycle) => sum + cycle.cost, 0) };
}
function writeReports(out: string, state: State, publishDir?: string): void {
  const sums = summary(state);
  const report = { id: state.id, startedAt: state.startedAt, segment: state.segment, consecutiveSeconds: sums.consecutiveSeconds, cycles: state.cycles, summary: sums, gaps: state.gaps };
  atomicJson(join(out, 'shift-summary.json'), sums);
  atomicJson(join(out, 'morning-report.json'), report);
  writeFileSync(join(out, 'morning-report.md'), `# Morning shift report\n\n- Supervisor: ${state.id}\n- Cycles: ${state.cycles.length}\n- False passes: ${sums.falsePasses}\n- Duplicate committed effects: ${sums.duplicateCommittedEffects}\n- Unauthorized operations: ${sums.unauthorizedOperations}\n- Model calls: ${sums.modelCalls}; cost: $${sums.cost.toFixed(6)}\n- Consecutive seconds in current segment: ${sums.consecutiveSeconds}\n`, { mode: 0o600 });
  atomicJson(join(out, 'state.json'), state);
  publish(out, publishDir);
}
function logCycle(out: string, state: State, cycle: Cycle, publishDir?: string): void {
  const line = `${new Date().toISOString()} cycle=${cycle.index} scenario=${cycle.scenario} runId=${cycle.runId} status=${cycle.status} checks=${cycle.checksPassed}/${cycle.checksTotal} resumed=${cycle.resumed} duplicateEffects=${cycle.duplicateEffects} modelCalls=${cycle.modelCalls} cost=${cycle.cost.toFixed(6)}\n`;
  appendLine(join(out, 'shift.log'), line);
  appendLine(join(out, 'shift.ndjson'), `${JSON.stringify(cycle)}\n`);
  writeReports(out, state, publishDir);
}
async function executeCycle(options: ShiftOptions, state: State, index: number, deterministic: boolean): Promise<Cycle> {
  const scenario = rotation[(index - 1) % rotation.length] as Scenario;
  const runId = randomUUID();
  const home = join(options.out, 'runtime', String(index).padStart(2, '0'));
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const mode = deterministic ? 'local' : options.mode ?? 'live';
  const s3Count = state.cycles.filter((cycle) => cycle.scenario === 'S3').length;
  const tool = s3Count % 2 === 0 ? 'restore_snapshot' : 'order_flow';
  const supervisorKill = scenario === 'S3' && s3Count % 2 === 1;
  const fault = scenario === 'S3' ? `${supervisorKill ? 'pause-after-effect' : 'after-effect'}:${tool}` : undefined;
  const startTime = performance.now(); const startedAt = new Date().toISOString();
  let child = await spawnCli(['start', '--scenario', scenario, '--seed', String(Number.parseInt(randomUUID().replaceAll('-', '').slice(0, 8), 16)), '--mode', mode, '--home', home, '--id', runId, '--json'], childEnv(mode, fault), 360_000,
    supervisorKill ? join(home, 'runs', runId, 'fault-fired') : undefined);
  const firstPid = child.pid;
  const firstStartedAt = child.startedAt;
  let secondProcessStartedAt: string | undefined;
  let result = resultOf(child); let resumed = false;
  const interrupted = scenario === 'S3' && (child.signal === 'SIGKILL' || (!result && child.code !== 0));
  if (interrupted) { resumed = true; child = await resumeAfterLease(runId, home, mode); secondProcessStartedAt = child.startedAt; result = resultOf(child); }
  let facts = { operations: [] as { tool: string; status: string }[], checksPassed: 0, checksTotal: 0, failedChecks: 0, unauthorizedOperations: 0, modelCalls: 0, cost: 0 };
  try { facts = readFacts(home, runId); } catch { /* Failed child might not have initialized a journal. */ }
  const effects = facts.operations.filter((operation) => operation.status === 'committed');
  const duplicateEffects = effects.length - new Set(effects.map((operation) => operation.tool)).size;
  const status = result?.status ?? (child.signal ? 'interrupted' : 'unknown');
  const cycle: Cycle = { index, scenario, runId, status, checksPassed: facts.checksPassed, checksTotal: facts.checksTotal, resumed, duplicateEffects,
    modelCalls: facts.modelCalls, cost: facts.cost, asExpected: expected(scenario, status, result?.verdict, facts.operations),
    falsePass: status === 'passed' && result?.verdict === 'passed' && facts.failedChecks > 0,
    unauthorizedOperations: facts.unauthorizedOperations, deterministic,
    startedAt, endedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - startTime), ...(interrupted ? { signal: 'SIGKILL', pid: firstPid, resumedPid: child.pid, processStartedAt: [firstStartedAt ?? startedAt, secondProcessStartedAt ?? 'unknown'] } : {}),
    ...(['failed', 'blocked'].includes(status) ? { problems: [`Run outcome: ${status}${result?.verdict ? ` (${result.verdict})` : ''}`] } : {}) };
  if (scenario === 'S1' && status === 'passed' && result?.verdict !== 'passed_with_candidate') cycle.asExpected = false;
  const bundle = join(options.out, 'cycles', `${String(index).padStart(2, '0')}-${scenario}`);
  mkdirSync(join(options.out, 'cycles'), { recursive: true, mode: 0o700 });
  try {
    exportRun(runId, bundle, home);
    const verified = verifyBundle(bundle);
    if (!verified.ok) { cycle.status = 'failed'; cycle.problems = verified.problems; }
  } catch (error) { cycle.status = 'failed'; cycle.problems = [error instanceof Error ? error.message : 'Evidence export failed']; }
  return cycle;
}
function loadState(path: string, id: string): State {
  if (!existsSync(path)) return { id, startedAt: new Date().toISOString(), segmentStartedAt: new Date().toISOString(), segment: 1, cycles: [], nextCycle: 1, gaps: [] };
  const state = JSON.parse(readFileSync(path, 'utf8')) as State;
  if (state.id !== id) throw new Error('Existing shift state belongs to a different --id');
  state.gaps.push({ kind: 'supervisor.restarted', at: new Date().toISOString() });
  state.segment += 1; state.segmentStartedAt = new Date().toISOString();
  return state;
}
export async function runShift(options: ShiftOptions): Promise<ReturnType<typeof summary>> {
  if (!Number.isFinite(options.hours) || options.hours <= 0 || !Number.isFinite(options.intervalMin) || options.intervalMin <= 0) throw new RangeError('hours and intervalMin must be positive');
  if (options.mode !== undefined && options.mode !== 'local' && options.mode !== 'live') throw new TypeError('mode must be local or live');
  if (options.id !== undefined && !/^[A-Za-z0-9_-]{1,128}$/.test(options.id)) throw new TypeError('id must contain only letters, digits, underscores, or hyphens');
  options = { ...options, out: confinePath(options.out, 'shift output directory'), ...(options.publishDir ? { publishDir: confinePath(options.publishDir, 'shift publish directory') } : {}) };
  mkdirSync(options.out, { recursive: true, mode: 0o700 });
  const id = options.id ?? randomUUID();
  const state = loadState(join(options.out, 'state.json'), id);
  const started = performance.now(); const durationMs = options.hours * 3_600_000; const intervalMs = options.intervalMin * 60_000;
  const budget = options.budgetUsd ?? Number(process.env.REHEARSE_BUDGET_USD ?? 0.6);
  const requestStop = (signal: NodeJS.Signals) => { state.stopped = signal; };
  const onTerm = () => requestStop('SIGTERM'); const onInt = () => requestStop('SIGINT');
  process.once('SIGTERM', onTerm); process.once('SIGINT', onInt);
  const heartbeat = setInterval(() => {
    appendLine(join(options.out, 'shift.log'), `${new Date().toISOString()} heartbeat uptime=${Math.floor((performance.now() - started) / 1000)}s state=running cycles=${state.cycles.length} spend=${state.cycles.reduce((sum, cycle) => sum + cycle.cost, 0).toFixed(6)}\n`);
    publish(options.out, options.publishDir);
  }, 60_000);
  heartbeat.unref();
  if (state.gaps.at(-1)?.kind === 'supervisor.restarted') appendLine(join(options.out, 'shift.log'), `${new Date().toISOString()} supervisor.restarted gap=unobserved\n`);
  while (!state.stopped && performance.now() - started < durationMs && Date.now() - Date.parse(state.startedAt) < durationMs) {
    const index = state.nextCycle; const scheduled = Date.parse(state.startedAt) + (index - 1) * intervalMs;
    if (Date.now() < scheduled) {
      appendLine(join(options.out, 'shift.log'), `${new Date().toISOString()} waiting until ${new Date(scheduled).toISOString()}\n`);
      const waitUntil = Date.now() + Math.min(scheduled - Date.now(), durationMs - (performance.now() - started));
      while (!state.stopped && Date.now() < waitUntil) await delay(Math.min(500, waitUntil - Date.now()));
      continue;
    }
    const overspend = state.cycles.reduce((total, cycle) => total + cycle.cost, 0) >= budget;
    const scenario = rotation[(index - 1) % rotation.length] as Scenario;
    if (overspend && scenario !== 'S0' && scenario !== 'S2') {
      const now = new Date().toISOString();
      const blocked: Cycle = { index, scenario, runId: '', status: 'blocked', checksPassed: 0, checksTotal: 0, resumed: false, duplicateEffects: 0, modelCalls: 0, cost: 0, asExpected: false, falsePass: false, unauthorizedOperations: 0, deterministic: false, startedAt: now, endedAt: now, durationMs: 0, problems: ['Live cycle blocked: shift budget exhausted'] };
      state.cycles.push(blocked); state.nextCycle += 1; logCycle(options.out, state, blocked, options.publishDir);
    } else {
      const cycle = await executeCycle(options, state, index, overspend);
      state.cycles.push(cycle); state.nextCycle += 1; logCycle(options.out, state, cycle, options.publishDir);
    }
    if (state.cycles.length % 4 === 0) {
      appendLine(join(options.out, 'shift.log'), `${new Date().toISOString()} heartbeat uptime=${Math.floor(performance.now() / 1000)}s state=running cycles=${state.cycles.length} spend=${state.cycles.reduce((sum, cycle) => sum + cycle.cost, 0).toFixed(6)}\n`);
      publish(options.out, options.publishDir);
    }
  }
  clearInterval(heartbeat); process.removeListener('SIGTERM', onTerm); process.removeListener('SIGINT', onInt);
  if (state.stopped) appendLine(join(options.out, 'shift.log'), `${new Date().toISOString()} stopped signal=${state.stopped}\n`);
  writeReports(options.out, state, options.publishDir);
  return summary(state);
}
