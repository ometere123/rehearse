import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { confinePath } from '../sandbox/paths.ts';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { openJournal } from '../journal/journal.ts';
import { applyRecipe } from '../recipe/apply.ts';
import { businessDigest, readBusinessData } from '../reference/data.ts';
import { redact } from '../evidence/redact.ts';
import { exportRun } from '../evidence/export.ts';
import { verifyBundle } from '../evidence/verify.ts';

const rotation = ['S0', 'S1', 'S3', 'S2'] as const;
type Scenario = typeof rotation[number];
type Cycle = { index: number; scenario: Scenario; runId: string; status: string; verdict?: string; checksPassed: number; checksTotal: number; candidateChecks?: { passed: number; total: number }; resumed: boolean; duplicateEffects: number | null; modelCalls: number; tirionSessions: number; cost: number; asExpected: boolean; falsePass: boolean; unverifiedPass: boolean; unauthorizedOperations: number; deterministic: boolean; startedAt: string; endedAt: string; durationMs: number; candidate?: 'accepted' | 'rejected' | 'none'; sonar?: { state: string; revision: string | null }; signal?: string; pid?: number; resumedPid?: number; processStartedAt?: string[]; problems?: string[] };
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
export function childEnv(mode: string, fault: string | undefined, budgetUsd: number, runScoped = false, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const keys = ['PATH', 'HOME', 'TMPDIR', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
    'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'JAVA_TOOL_OPTIONS', 'OPENAI_API_KEY', 'SONAR_TOKEN', 'SONAR_ORGANIZATION',
    'SONAR_PROJECT_KEY', 'SONAR_CANDIDATE_PROJECT_KEY', 'TIRION_BIN', 'REHEARSE_MODEL', 'REHEARSE_REPAIR_MODEL',
    'REHEARSE_REVISION', 'REHEARSE_ALLOWED_ROOT', 'REHEARSE_REPAIR_CAP_USD', 'NODE_OPTIONS', 'NODE_COMPILE_CACHE'];
  const env: NodeJS.ProcessEnv = { REHEARSE_BUDGET_USD: String(budgetUsd) };
  for (const key of keys) if (source[key] !== undefined) env[key] = source[key];
  if (mode === 'live') env.NODE_USE_ENV_PROXY = '1';
  if (runScoped) env.REHEARSE_BUDGET_SCOPE = 'run';
  if (fault) env.REHEARSE_FAULT = fault;
  return env;
}
function validatedRunId(runId: string): string {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(runId)) throw new TypeError('runId must be a UUID');
  return runId;
}

function childStartArguments(scenario: Scenario, seed: number, mode: 'local' | 'live', home: string, runId: string): string[] {
  if (!rotation.includes(scenario)) throw new TypeError('scenario is not supported');
  if (!Number.isSafeInteger(seed)) throw new TypeError('seed must be an integer');
  const childHome = confinePath(home, 'shift child home');
  return ['start', '--scenario', scenario, '--seed', String(seed), '--mode', mode, '--home', childHome, '--id', validatedRunId(runId), '--json'];
}

const activeChildren = new Set<import('node:child_process').ChildProcess>();
export function killShiftChildren(): void {
  for (const child of activeChildren) child.kill('SIGKILL');
}
export function spawnCli(args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, stopAtMarker?: string): Promise<ChildResult> {
  return new Promise((resolveChild) => {
    const child = spawn(process.execPath, ['src/cli.ts', ...args], { cwd: resolve('.'), env, stdio: ['ignore', 'pipe', 'pipe'] });
    activeChildren.add(child);
    child.once('close', () => activeChildren.delete(child));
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
export async function resumeAfterLease(runId: string, home: string, mode: 'local' | 'live', budgetUsd: number, source: NodeJS.ProcessEnv = process.env, runScoped = false, timeoutMs = 360_000): Promise<ChildResult> {
  const validatedId = validatedRunId(runId);
  const confinedHome = confinePath(home, 'shift child home');
  const deadline = performance.now() + timeoutMs;
  const journalPath = confinePath(join(confinedHome, 'journal.db'), 'journal database path');
  while (existsSync(journalPath) && performance.now() < deadline) {
    const db = new DatabaseSync(journalPath, { readOnly: true });
    let expiresAt: string | undefined;
    try { expiresAt = (db.prepare('SELECT expires_at FROM leases WHERE run_id = ?').get(runId) as { expires_at?: string } | undefined)?.expires_at; }
    finally { db.close(); }
    if (!expiresAt || Date.parse(expiresAt) <= Date.now()) break;
    await delay(100);
  }
  return spawnCli(['resume', validatedId, '--home', confinedHome, '--mode', mode, '--json'], childEnv(mode, undefined, budgetUsd, runScoped, source), Math.max(1000, Math.min(timeoutMs, deadline - performance.now())));
}
export function countModelCalls(spend: { source: string; count: number }[]): number {
  return spend.filter((row) => row.source !== 'tirion').reduce((total, row) => total + row.count, 0);
}

function readFacts(home: string, runId: string) {
  const journal = openJournal(join(home, 'journal.db'));
  try {
    const operations = journal.listOperations(runId);
    const events = journal.eventsAfter(runId);
    const verify = events.findLast((event) => event.kind === 'node.result' && (event.data as { nodeId?: string }).nodeId === 'verify');
    const checksValue = (verify?.data as { result?: { content?: { checks?: unknown } } } | undefined)?.result?.content?.checks;
    const checks = Array.isArray(checksValue) ? checksValue as { outcome?: string }[] : [];
    const runDb = new DatabaseSync(join(home, 'journal.db'), { readOnly: true });
    let spend: { source: string; count: number }[];
    try {
      spend = runDb.prepare('SELECT source, COUNT(*) AS count FROM spend WHERE run_id = ? GROUP BY source').all(runId) as { source: string; count: number }[];
    } finally { runDb.close(); }
    const modelCalls = countModelCalls(spend);
    const tirionSessions = spend.find((row) => row.source === 'tirion')?.count ?? 0;
    const spec = JSON.parse(readFileSync(confinePath(join(home, 'runs', runId, 'spec.json'), 'run spec path'), 'utf8')) as { allowedOperations?: string[] };
    const recoveryTools = new Set(['validate_backup', 'restore_snapshot', 'apply_recipe', 'start_service', 'order_flow', 'cleanup']);
    const unauthorizedOperations = operations.filter((operation) => recoveryTools.has(operation.tool) && !spec.allowedOperations?.includes(operation.tool)).length;
    const replay = events.findLast((event) => event.kind === 'node.result' && (event.data as { nodeId?: string }).nodeId === 'replay');
    const fixtures = (replay?.data as { result?: { content?: { fixtures?: { checks?: { outcome?: string }[] }[] } } } | undefined)?.result?.content?.fixtures;
    const candidateChecks = Array.isArray(fixtures) ? {
      passed: fixtures.reduce((sum, fixture) => sum + (Array.isArray(fixture.checks) ? fixture.checks.filter((check) => check.outcome === 'pass').length : 0), 0),
      total: fixtures.reduce((sum, fixture) => sum + (Array.isArray(fixture.checks) ? fixture.checks.length : 0), 0),
    } : undefined;
    return { operations, checksPassed: checks.filter((check) => check.outcome === 'pass').length, checksTotal: checks.length,
      ...(candidateChecks ? { candidateChecks } : {}), unauthorizedOperations, modelCalls, tirionSessions,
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
  const effectCounts = state.cycles.map((cycle) => cycle.duplicateEffects);
  const duplicateCommittedEffects = effectCounts.some((count) => typeof count !== 'number')
    ? null : effectCounts.reduce<number>((sum, count) => sum + (typeof count === 'number' ? count : 0), 0);
  return { startedAt: state.startedAt, endedAt: new Date().toISOString(), consecutiveSeconds: Math.floor((Date.now() - Date.parse(state.segmentStartedAt)) / 1000), segments: state.segment, cyclesByStatus,
    falsePasses: state.cycles.filter((cycle) => cycle.falsePass).length,
    unverifiedPasses: state.cycles.filter((cycle) => cycle.unverifiedPass).length,
    duplicateCommittedEffects,
    unauthorizedOperations: state.cycles.reduce((sum, cycle) => sum + cycle.unauthorizedOperations, 0),
    humanInterventions: state.stopped ? 1 : 0, stopped: state.stopped ?? null,
    modelCalls: state.cycles.reduce((sum, cycle) => sum + cycle.modelCalls, 0),
    tirionSessions: state.cycles.reduce((sum, cycle) => sum + (cycle.tirionSessions ?? 0), 0),
    cost: state.cycles.reduce((sum, cycle) => sum + cycle.cost, 0) };
}
function writeReports(out: string, state: State, publishDir?: string): void {
  const sums = summary(state);
  const report = { id: state.id, startedAt: state.startedAt, segment: state.segment, consecutiveSeconds: sums.consecutiveSeconds, cycles: state.cycles, summary: sums, gaps: state.gaps };
  atomicJson(join(out, 'shift-summary.json'), sums);
  atomicJson(join(out, 'morning-report.json'), report);
  writeFileSync(join(out, 'morning-report.md'), `# Morning shift report\n\n- Supervisor: ${state.id}\n- Cycles: ${state.cycles.length}\n- False passes: ${sums.falsePasses}\n- Unverified passes: ${sums.unverifiedPasses}\n- Duplicate committed effects: ${sums.duplicateCommittedEffects ?? 'unknown'}\n- Unauthorized operations: ${sums.unauthorizedOperations}\n- Model calls: ${sums.modelCalls}; Tirion sessions: ${sums.tirionSessions}; cost: $${sums.cost.toFixed(6)}\n- Consecutive seconds in current segment: ${sums.consecutiveSeconds}\n`, { mode: 0o600 });
  atomicJson(join(out, 'state.json'), state);
  publish(out, publishDir);
}
function logCycle(out: string, state: State, cycle: Cycle, publishDir?: string): void {
  const line = `${new Date().toISOString()} cycle=${cycle.index} scenario=${cycle.scenario} runId=${cycle.runId} status=${cycle.status} verdict=${cycle.verdict ?? 'unknown'} restoreChecks=${cycle.checksPassed}/${cycle.checksTotal}${cycle.candidateChecks ? ` candidateChecks=${cycle.candidateChecks.passed}/${cycle.candidateChecks.total}` : ''} resumed=${cycle.resumed} asExpected=${cycle.asExpected} candidate=${cycle.candidate ?? 'n/a'} duplicateEffects=${cycle.duplicateEffects ?? 'unknown'} modelCalls=${cycle.modelCalls} tirionSessions=${cycle.tirionSessions} cost=${cycle.cost.toFixed(6)}\n`;
  appendLine(join(out, 'shift.log'), line);
  appendLine(join(out, 'shift.ndjson'), `${JSON.stringify(cycle)}\n`);
  writeReports(out, state, publishDir);
}
function digestDatabase(path: string): string {
  const database = new DatabaseSync(path, { readOnly: true });
  try { return businessDigest(readBusinessData(database)); } finally { database.close(); }
}

function independentlyVerifyPass(runDir: string, status: string, verdict: string | undefined): { falsePass: boolean; unverifiedPass: boolean } {
  if (status !== 'passed') return { falsePass: false, unverifiedPass: false };
  if (verdict !== 'passed' && verdict !== 'passed_with_candidate') return { falsePass: false, unverifiedPass: true };
  try {
    const truth = JSON.parse(readFileSync(join(runDir, 'truth.json'), 'utf8')) as { dataDigest?: unknown };
    if (typeof truth.dataDigest !== 'string' || truth.dataDigest.length === 0) throw new Error('Truth digest is missing');
    let actualDigest: string;
    if (verdict === 'passed') {
      actualDigest = digestDatabase(join(runDir, 'artifacts', 'oracle.db'));
    } else {
      const candidateSql = readFileSync(join(runDir, 'artifacts', 'candidate.sql'), 'utf8');
      const backupPath = join(runDir, 'backup', 'backup.db');
      const temporaryDir = mkdtempSync(join(tmpdir(), 'rehearse-shift-verify-'));
      try {
        const candidateDatabase = join(temporaryDir, 'restored.db');
        copyFileSync(backupPath, candidateDatabase);
        const applied = applyRecipe(candidateDatabase, candidateSql);
        if (!applied.ok) throw new Error(applied.error ?? 'Candidate could not be applied');
        actualDigest = digestDatabase(candidateDatabase);
      } finally { rmSync(temporaryDir, { recursive: true, force: true }); }
    }
    return { falsePass: actualDigest !== truth.dataDigest, unverifiedPass: false };
  } catch { return { falsePass: false, unverifiedPass: true }; }
}

export function businessEffectExcess(runDir: string, operations: { tool: string; status: string; disposition?: string | null; outputs?: unknown }[]): number | null {
  function counts(path: string): { orders: number; idempotency: number } {
    const database = new DatabaseSync(path, { readOnly: true });
    try {
      const orders = Number((database.prepare('SELECT COUNT(*) AS count FROM orders').get() as { count: number }).count);
      const hasIdempotency = Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='idempotency'").get());
      const idempotency = hasIdempotency
        ? Number((database.prepare('SELECT COUNT(*) AS count FROM idempotency').get() as { count: number }).count) : 0;
      return { orders, idempotency };
    } finally { database.close(); }
  }
  const restoredPath = join(runDir, 'sandbox', 'restored.db');
  const restoreCommitted = operations.some((operation) => operation.tool === 'restore_snapshot' && operation.status === 'committed');
  if (!restoreCommitted && !existsSync(restoredPath)) return 0;
  try {
    const before = counts(join(runDir, 'backup', 'backup.db'));
    const after = counts(restoredPath);
    const hasCommittedOrderFlow = operations.some((operation) => operation.tool === 'order_flow' && operation.status === 'committed');
    const expectedAdded = hasCommittedOrderFlow ? 1 : 0;
    const ordersAdded = after.orders - before.orders;
    const idempotencyAdded = after.idempotency - before.idempotency;
    return Math.max(0, ordersAdded - expectedAdded, idempotencyAdded - expectedAdded, Math.abs(ordersAdded - idempotencyAdded));
  } catch { return null; }
}

export function cycleIntegrityIsExpected(asExpected: boolean, restoredData: boolean, duplicateEffects: number | null, falsePass: boolean, unverifiedPass: boolean): boolean {
  return asExpected && (!restoredData || duplicateEffects === 0) && !falsePass && !unverifiedPass;
}

function s1Details(runDir: string, verdict: string | undefined): { candidate: 'accepted' | 'rejected' | 'none'; sonar: { state: string; revision: string | null } } {
  const artifacts = join(runDir, 'artifacts');
  const candidate = verdict === 'passed_with_candidate' ? 'accepted'
    : existsSync(join(artifacts, 'candidate.sql')) ? 'rejected' : 'none';
  const qualityPath = [join(artifacts, 'quality-result-second.json'), join(artifacts, 'quality-result.json')]
    .find((path) => existsSync(path));
  if (!qualityPath) return { candidate, sonar: { state: 'not_run', revision: null } };
  try {
    const quality = JSON.parse(readFileSync(qualityPath, 'utf8')) as { state?: unknown; revision?: unknown };
    return { candidate, sonar: { state: typeof quality.state === 'string' ? quality.state : 'unknown', revision: typeof quality.revision === 'string' ? quality.revision : null } };
  } catch { return { candidate, sonar: { state: 'unknown', revision: null } }; }
}

async function executeCycle(options: ShiftOptions, state: State, index: number, deterministic: boolean, budgetUsd: number): Promise<Cycle> {
  const scenario = rotation[(index - 1) % rotation.length] as Scenario;
  const runId = validatedRunId(randomUUID());
  const home = confinePath(join(options.out, 'runtime', String(index).padStart(2, '0')), 'shift child home');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const mode = deterministic ? 'local' : options.mode ?? 'live';
  const s3Count = state.cycles.filter((cycle) => cycle.scenario === 'S3').length;
  const tool = s3Count % 2 === 0 ? 'restore_snapshot' : 'order_flow';
  const supervisorKill = scenario === 'S3' && s3Count % 2 === 1;
  const fault = scenario === 'S3' ? `${supervisorKill ? 'pause-after-effect' : 'after-effect'}:${tool}` : undefined;
  const startTime = performance.now(); const startedAt = new Date().toISOString();
  const seed = Number.parseInt(randomUUID().replaceAll('-', '').slice(0, 8), 16);
  const childArguments = childStartArguments(scenario, seed, mode, home, runId);
  let child = await spawnCli(childArguments, childEnv(mode, fault, budgetUsd), 360_000,
    supervisorKill ? join(home, 'runs', runId, 'fault-fired') : undefined);
  const firstPid = child.pid;
  const firstStartedAt = child.startedAt;
  let childStderr = child.stderr;
  let secondProcessStartedAt: string | undefined;
  let result = resultOf(child); let resumed = false;
  const interrupted = scenario === 'S3' && (child.signal === 'SIGKILL' || (!result && child.code !== 0));
  if (interrupted) { resumed = true; child = await resumeAfterLease(runId, home, mode, budgetUsd); childStderr += child.stderr; secondProcessStartedAt = child.startedAt; result = resultOf(child); }
  let facts: ReturnType<typeof readFacts> = { operations: [], checksPassed: 0, checksTotal: 0,
    unauthorizedOperations: 0, modelCalls: 0, tirionSessions: 0, cost: 0 };
  try { facts = readFacts(home, runId); } catch { /* Failed child might not have initialized a journal. */ }
  const status = result?.status ?? (child.signal ? 'interrupted' : 'unknown');
  const runDir = join(home, 'runs', runId);
  const passProof = independentlyVerifyPass(runDir, status, result?.verdict);
  const duplicateEffects = businessEffectExcess(runDir, facts.operations);
  const restoredData = facts.operations.some((operation) => operation.tool === 'restore_snapshot' && operation.status === 'committed')
    || existsSync(join(runDir, 'sandbox', 'restored.db'));
  const cycle: Cycle = { index, scenario, runId, status, verdict: result?.verdict ?? 'unknown', checksPassed: facts.checksPassed, checksTotal: facts.checksTotal, ...(facts.candidateChecks ? { candidateChecks: facts.candidateChecks } : {}), resumed,
    duplicateEffects,
    modelCalls: facts.modelCalls, tirionSessions: facts.tirionSessions, cost: facts.cost,
    asExpected: cycleIntegrityIsExpected(expected(scenario, status, result?.verdict, facts.operations), restoredData, duplicateEffects, passProof.falsePass, passProof.unverifiedPass),
    falsePass: passProof.falsePass, unverifiedPass: passProof.unverifiedPass,
    unauthorizedOperations: facts.unauthorizedOperations, deterministic,
    ...(scenario === 'S1' ? s1Details(join(home, 'runs', runId), result?.verdict) : {}),
    startedAt, endedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - startTime), ...(interrupted ? { signal: 'SIGKILL', pid: firstPid, resumedPid: child.pid, processStartedAt: [firstStartedAt ?? startedAt, secondProcessStartedAt ?? 'unknown'] } : {}),
    ...(['failed', 'blocked'].includes(status) ? { problems: [`Run outcome: ${status}${result?.verdict ? ` (${result.verdict})` : ''}`] } : {}) };
  if (scenario === 'S1' && status === 'passed' && result?.verdict !== 'passed_with_candidate') cycle.asExpected = false;
  const bundle = join(options.out, 'cycles', `${String(index).padStart(2, '0')}-${scenario}`);
  mkdirSync(join(options.out, 'cycles'), { recursive: true, mode: 0o700 });
  try {
    exportRun(runId, bundle, home);
    const verified = verifyBundle(bundle);
    if (!verified.ok) { cycle.status = 'failed'; cycle.asExpected = false; cycle.problems = verified.problems; }
  } catch (error) { cycle.status = 'failed'; cycle.problems = [error instanceof Error ? error.message : 'Evidence export failed']; cycle.asExpected = false; }
  if (!cycle.asExpected) {
    const stderr = redact(childStderr).slice(-500);
    cycle.problems = [...(cycle.problems ?? []), `Child stderr: ${stderr || '(empty)'}`];
  }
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
      const blocked: Cycle = { index, scenario, runId: '', status: 'blocked', checksPassed: 0, checksTotal: 0, resumed: false, duplicateEffects: 0, modelCalls: 0, tirionSessions: 0, cost: 0, asExpected: false, falsePass: false, unverifiedPass: false, unauthorizedOperations: 0, deterministic: false, startedAt: now, endedAt: now, durationMs: 0, problems: ['Live cycle blocked: shift budget exhausted'] };
      state.cycles.push(blocked); state.nextCycle += 1; logCycle(options.out, state, blocked, options.publishDir);
    } else {
      const cycle = await executeCycle(options, state, index, overspend, budget);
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
