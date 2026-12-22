import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentWorkflowRunner, createOmega, createProviderFromModel, FileOmegaDurableTaskJournalStore } from '@future-agi/omega-core';
import type { JsonObject, ModelProvider } from '@future-agi/omega-core';
import { scriptedModel } from '@future-agi/omega-core/testing';
import type { RecoverySpec } from '../domain/spec.ts';
import { specHash as hashSpec, validateSpec } from '../domain/spec.ts';
import { digestJson, sha256 } from '../domain/canonical.ts';
import { openJournal } from '../journal/journal.ts';
import { LeaseHeldError, type Lease } from '../journal/types.ts';
import { confinePath, resolveInside } from '../sandbox/paths.ts';
import { BudgetMeter, meterProvider } from '../budget/meter.ts';
import { createRecoveryTools, type RecoveryToolContext } from '../ops/tools.ts';
import { BlockedError } from '../ops/operation.ts';
import { createCrewAgents } from '../crew/agents.ts';
import { createRehearseWorkflow, GRAPH_VERSION, type WorkflowRuntimeContext } from '../crew/workflow.ts';
import { defaultQualityPort, defaultRepairPort, type QualityPort, type RepairPort } from '../crew/ports.ts';
import { createTirionRepair } from '../repair/tirion.ts';
import { createReplayPort } from '../repair/replay.ts';
import { createSonarQuality } from '../quality/sonar.ts';

const sourceRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const DEFAULT_HOME = resolve(sourceRoot, '.rehearse');
const LEASE_TTL_MS = 15_000;
const HEARTBEAT_MS = 4_000;
const execFileAsync = promisify(execFile);

export interface RunDirs { home?: string; backupPath?: string; runDir?: string; backupDir?: string }
export interface RunPorts { repair?: RepairPort; quality?: QualityPort }
export interface RunOptions { spec?: RecoverySpec; groundTruth?: unknown; dirs?: RunDirs; mode?: 'local' | 'live'; ports?: RunPorts; runId?: string }
export interface RunResult { runId: string; runDir: string; status: 'passed' | 'failed' | 'blocked' | 'unknown'; verdict: string; output: unknown }
interface ResumeCheckpoint { checkpoint: never; checkpointId: string }

function dirsFrom(value?: RunDirs): RunDirs & { home: string } { return { ...value, home: confinePath(value?.home ?? DEFAULT_HOME, 'home directory') }; }
function backupSource(dirs: RunDirs): string {
  const candidates = [dirs.backupPath, dirs.backupDir ? join(dirs.backupDir, 'backup.db') : undefined, dirs.runDir ? join(dirs.runDir, 'backup.db') : undefined]
    .filter((entry): entry is string => Boolean(entry));
  const found = candidates.find((entry) => existsSync(entry)) ?? candidates[0];
  if (!found) throw new BlockedError('A backupPath must identify the generated backup file');
  return confinePath(found, 'backup source path');
}
function readJson<T>(path: string): T { return JSON.parse(readFileSync(path, 'utf8')) as T; }
function writeJson(path: string, value: unknown): void { writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 }); }
function modelName(): string { return process.env.REHEARSE_MODEL ?? 'gpt-6-luna'; }
async function currentRevision(): Promise<string> {
  if (process.env.REHEARSE_REVISION) return process.env.REHEARSE_REVISION;
  try {
    const result = await execFileAsync('/usr/bin/git', ['rev-parse', 'HEAD'], {
      cwd: sourceRoot, encoding: 'utf8', env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    });
    return result.stdout.trim() || 'unknown';
  } catch { return 'unknown'; }
}

function localProvider(model: string, spec: RecoverySpec, plannerOutput?: string): ModelProvider {
  const steps = spec.schemaVersion === 1
    ? ['validate_backup', 'restore_snapshot', 'apply_recipe', 'start_service', 'order_flow']
    : ['validate_backup', 'restore_snapshot', 'start_service', 'order_flow'];
  return scriptedModel({ id: model, turns: Array.from({ length: 16 }, () => (request) => {
    const role = request.agent.id;
    if (role === 'planner') return { content: plannerOutput ?? JSON.stringify({ steps, rationale: 'Use only the spec-authorized operations.' }) };
    if (role === 'diagnoser') return { content: JSON.stringify({ failedChecks: [], hypothesis: 'Deterministic checks are authoritative.', repairable: false }) };
    if (role === 'repair') return { content: 'No repair is authorized without a configured repair port.' };
    if (role === 'reporter') return { content: 'Morning report generated from deterministic checks and operation records.' };
    return { content: 'Recovery operations are executed by the validated deterministic workflow.' };
  }) });
}
function limitProvider(provider: ModelProvider): ModelProvider {
  const caps: Record<string, number> = { planner: 256, recovery: 256, diagnoser: 192, repair: 128, reporter: 192 };
  return { id: provider.id, supports: provider.supports, async generate(request) {
    const cap = caps[request.agent.id] ?? 256;
    return provider.generate({ ...request, maxOutputTokens: Math.min(request.maxOutputTokens ?? cap, cap) });
  } };
}
function providerFor(mode: 'local' | 'live', spec: RecoverySpec, journal: ReturnType<typeof openJournal>, runId: string, plannerOutput?: string): ModelProvider {
  if (mode === 'local') return limitProvider(localProvider(modelName(), spec, plannerOutput));
  const name = modelName().includes(':') ? modelName() : `openai:${modelName()}`;
  return meterProvider(limitProvider(createProviderFromModel(name)), new BudgetMeter(journal, { runId }), runId, 'live');
}
function finalStatus(output: unknown, success: boolean): { status: RunResult['status']; verdict: string } {
  if (output && typeof output === 'object' && 'status' in output) {
    const item = output as { status: string; verdict?: string };
    if (item.status === 'passed' || item.status === 'failed' || item.status === 'blocked') return { status: item.status, verdict: item.verdict ?? item.status };
  }
  return success ? { status: 'unknown', verdict: 'unknown' } : { status: 'blocked', verdict: 'blocked' };
}
async function saveTaskEvent(store: FileOmegaDurableTaskJournalStore, runId: string, event: {
  kind: string; nodeId?: string; attempt?: number; step?: { attempts?: number; status?: string };
}): Promise<void> {
  if (!event.kind.startsWith('workflow.step.') || !event.nodeId) return;
  const attempt = event.attempt ?? event.step?.attempts ?? 1;
  const base = { taskId: runId, epochId: GRAPH_VERSION, stepId: event.nodeId, idempotencyKey: `${runId}:${event.nodeId}:${attempt}`, stepKind: 'compute' as const, input: { nodeId: event.nodeId, attempt } };
  if (event.kind === 'workflow.step.started' || event.kind === 'workflow.step.retrying') await store.save({ ...base, status: 'started' });
  else if (event.kind === 'workflow.step.finished') await store.save({ ...base, status: 'succeeded', result: { status: event.step?.status ?? 'succeeded' } });
  else if (event.kind === 'workflow.step.failed') await store.save({ ...base, status: 'failed', error: 'Workflow step failed' });
}
interface ExecuteArgs {
  runId: string; runDir: string; spec: RecoverySpec; groundTruth: unknown; backupPath: string; mode: 'local' | 'live';
  journalPath: string; ports?: RunPorts; checkpoint?: ResumeCheckpoint; plannerOutput?: string;
}

async function executeRun(args: ExecuteArgs): Promise<RunResult> {
  const { runId, runDir, spec, backupPath, mode } = args;
  const journal = openJournal(args.journalPath);
  const lease: Lease = journal.acquireLease(runId, `${process.pid}-${randomUUID()}`, LEASE_TTL_MS);
  let currentLease = lease;
  const heartbeat = setInterval(() => {
    try { currentLease = journal.heartbeat(currentLease, LEASE_TTL_MS); }
    catch { clearInterval(heartbeat); }
  }, HEARTBEAT_MS);
  heartbeat.unref();
  let tools: RecoveryToolContext | undefined;
  try {
    journal.appendEvent(currentLease, args.checkpoint ? 'run.resumed' : 'run.started', {
      graphVersion: GRAPH_VERSION, mode: mode === 'local' ? 'local-deterministic' : 'live', groundTruthDigest: digestJson(args.groundTruth),
    });
    journal.setRunStatus(currentLease, 'running');
    const planWasValidated = journal.eventsAfter(runId).some((event) => event.kind === 'node.result' && (event.data as { nodeId?: unknown }).nodeId === 'plan_gate');
    const permittedPlan = spec.schemaVersion === 1
      ? ['validate_backup', 'restore_snapshot', 'apply_recipe', 'start_service', 'order_flow']
      : ['validate_backup', 'restore_snapshot', 'start_service', 'order_flow'];
    tools = {
      journal, lease: currentLease, runDir, scenarioId: spec.scenarioId, planVersion: GRAPH_VERSION, spec,
      backupPath, sandboxDir: resolveInside(runDir, 'sandbox'), validatedPlan: planWasValidated ? permittedPlan : ['validate_backup'],
      recipe: readFileSync(resolveInside(runDir, 'recipe.sql'), 'utf8'),
    };
    mkdirSync(tools.sandboxDir, { recursive: true });
    const runRecord = journal.getRun(runId);
    if (!runRecord) throw new BlockedError(`Run ${runId} is not in the journal`);
    const liveRepair = mode === 'live' ? createTirionRepair({ budget: new BudgetMeter(journal, { runId }), model: process.env.REHEARSE_REPAIR_MODEL ?? 'gpt-6-luna', tirionBin: process.env.TIRION_BIN }) : defaultRepairPort;
    const liveQuality: QualityPort = mode === 'live' ? {
      ...createSonarQuality({ token: process.env.SONAR_TOKEN ?? '', projectKey: process.env.SONAR_PROJECT_KEY ?? 'ometere123_rehearse',
        organization: process.env.SONAR_ORGANIZATION ?? 'ometere123', scannerScript: resolve(sourceRoot, 'node_modules/@sonar/scan/bin/sonar-scanner.js') }),
      ...createReplayPort(),
    } : defaultQualityPort;
    const ctx: WorkflowRuntimeContext = {
      tools, spec, ports: { repair: args.ports?.repair ?? liveRepair, quality: args.ports?.quality ?? liveQuality },
      outageStartedAt: Date.parse(runRecord.createdAt), checks: [], replayPassed: false, qualityPassed: false, gateState: 'unknown', report: '',
    };
    const oracleDb = resolve(runDir, 'artifacts', 'oracle.db');
    if (existsSync(oracleDb)) tools.oraclePath = oracleDb;
    const provider = providerFor(mode, spec, journal, runId, args.plannerOutput);
    const definitions = createRecoveryTools(tools);
    const crew = createCrewAgents(provider.id, {
      restore_snapshot: definitions.restore_snapshot, apply_recipe: definitions.apply_recipe,
      start_service: definitions.start_service, order_flow: definitions.order_flow,
    });
    const agents = Object.values(crew).map((member) => member.spec);
    const workflowDefinition = createRehearseWorkflow(ctx, crew);
    const app = createOmega({ providers: [provider], agents, tools: workflowDefinition.tools });
    const omegaJournal = new FileOmegaDurableTaskJournalStore(resolve(runDir, 'omega-tool-journal.json'));
    const runner = new AgentWorkflowRunner({ runtime: app.runtime, agents, journal: { store: omegaJournal, runId }, onEvent: async (event) => {
      if (event.kind === 'workflow.checkpointed' && event.checkpoint) {
        journal.saveCheckpoint(currentLease, { checkpointId: event.checkpoint.id, graphVersion: GRAPH_VERSION, data: event.checkpoint });
      }
        if (event.kind.startsWith('workflow.step.')) {
        const nodeId = event.nodeId ?? 'unknown';
        const actor = ['planner', 'recovery', 'diagnoser', 'repair_brief', 'reporter'].includes(nodeId) ? nodeId : 'workflow';
        journal.appendEvent(currentLease, event.kind, {
          actor, nodeId, attempt: event.attempt ?? 1,
          durationMs: event.step && Number.isFinite(Date.parse(event.step.startedAt)) && Number.isFinite(Date.parse(event.step.endedAt))
            ? Math.max(0, Date.parse(event.step.endedAt) - Date.parse(event.step.startedAt)) : 0,
        });
        if (event.kind === 'workflow.step.finished' && event.step?.output !== undefined) {
          journal.appendEvent(currentLease, 'node.result', { nodeId, result: event.step.output });
        }
        await saveTaskEvent(omegaJournal, runId, event);
      }
    } });
    const runInput = { input: JSON.parse(JSON.stringify({ spec, runId })) as JsonObject, signal: AbortSignal.timeout(spec.deadlineMs) };
    const output = args.checkpoint
      ? await runner.resume(workflowDefinition.workflow, runInput, { checkpoint: args.checkpoint.checkpoint })
      : await runner.run(workflowDefinition.workflow, runInput);
    const resultOutput = ctx.final ?? output.output;
    const derived = finalStatus(resultOutput, output.status === 'succeeded');
    journal.setRunStatus(currentLease, derived.status, { verdict: derived.verdict });
    journal.appendEvent(currentLease, 'run.finished', { status: derived.status, verdict: derived.verdict });
    return { runId, runDir, status: derived.status, verdict: derived.verdict, output: resultOutput };
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 300) : 'Workflow failed';
    journal.appendEvent(currentLease, 'run.failed', { reason });
    const current = journal.getRun(runId);
    if (current && !['passed', 'failed', 'blocked', 'unknown'].includes(current.status)) {
      const blocked = error instanceof BlockedError || error instanceof Error && error.name === 'BlockedError';
      journal.setRunStatus(currentLease, blocked ? 'blocked' : 'failed', { verdict: blocked ? 'blocked' : 'failed' });
    }
    throw error;
  } finally {
    clearInterval(heartbeat);
    try {
      if (tools?.service) await tools.service.close();
    } finally {
      try { journal.releaseLease(currentLease); } catch { /* An expired lease cannot be released by this holder. */ }
      journal.close();
    }
  }
}
export async function waitForExpiredLease(journalPath: string, runId: string): Promise<void> {
  const database = new DatabaseSync(confinePath(journalPath, 'journal database path'), { readOnly: true });
  let expiresAt: string | undefined;
  let holder: string | undefined;
  try {
    const row = database.prepare('SELECT holder, expires_at FROM leases WHERE run_id = ?').get(runId) as { holder: string; expires_at: string } | undefined;
    expiresAt = row?.expires_at;
    holder = row?.holder;
  } finally { database.close(); }
  if (!expiresAt || Date.parse(expiresAt) <= Date.now()) return;
  const pidText = /^(\d+)-/.exec(holder ?? '')?.[1];
  const pid = pidText ? Number(pidText) : Number.NaN;
  if (!Number.isSafeInteger(pid)) throw new LeaseHeldError('An active run lease cannot be identified as stale');
  try { process.kill(pid, 0); throw new LeaseHeldError(); }
  catch (error) {
    if (error instanceof LeaseHeldError) throw error;
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw new LeaseHeldError();
  }
  const delay = Math.max(0, Date.parse(expiresAt) - Date.now());
  if (delay > 0) await new Promise<void>((resolveWait) => setTimeout(resolveWait, delay));
}

export async function startRun(input: { spec: RecoverySpec; groundTruth: unknown; dirs: RunDirs; mode: 'local' | 'live'; ports?: RunPorts; recipePath?: string; runId?: string; plannerOutput?: string }): Promise<RunResult> {
  const mode = input.mode ?? 'local';
  if (mode === 'live' && !process.env.OPENAI_API_KEY) throw new BlockedError('Live mode requires OPENAI_API_KEY');
  if (mode === 'live' && process.env.HTTPS_PROXY) process.env.NODE_USE_ENV_PROXY ??= '1';
  const spec = validateSpec(input.spec);
  const dirs = dirsFrom(input.dirs);
  const runId = input.runId ?? randomUUID();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(runId)) throw new TypeError('runId must contain only letters, digits, underscores, or hyphens');
  const runs = join(dirs.home, 'runs');
  mkdirSync(runs, { recursive: true, mode: 0o700 });
  const runDir = resolveInside(runs, runId);
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  for (const child of ['backup', 'sandbox', 'artifacts']) mkdirSync(resolveInside(runDir, child), { recursive: true, mode: 0o700 });
  const backupPath = resolveInside(runDir, 'backup', 'backup.db');
  const source = backupSource(dirs);
  if (existsSync(source)) copyFileSync(source, backupPath);
  writeJson(resolveInside(runDir, 'spec.json'), spec);
  writeJson(resolveInside(runDir, 'truth.json'), input.groundTruth);
  const recipeSource = confinePath(input.recipePath ?? resolve(sourceRoot, 'fixtures/recipes/orders-v1-to-v2.defective.sql'), 'recipe file');
  const recipe = readFileSync(recipeSource, 'utf8');
  writeFileSync(resolveInside(runDir, 'recipe.sql'), recipe, { mode: 0o600 });
  const journalPath = join(dirs.home, 'journal.db');
  const journal = openJournal(journalPath);
  try {
    journal.createRun({ runId, specHash: hashSpec(spec), graphVersion: GRAPH_VERSION, mode: mode === 'local' ? 'local-deterministic' : mode,
      scenarioId: spec.scenarioId, timeBudgetMs: spec.deadlineMs, revision: await currentRevision() });
  } finally { journal.close(); }
  return executeRun({ runId, runDir, spec, groundTruth: input.groundTruth, backupPath, mode, journalPath, ports: input.ports, plannerOutput: input.plannerOutput });
}

export async function resumeRun(runId: string, options: RunOptions = {}): Promise<RunResult> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(runId)) throw new TypeError('runId must contain only letters, digits, underscores, or hyphens');
  const dirs = dirsFrom(options.dirs);
  const runDir = resolveInside(join(dirs.home, 'runs'), runId);
  const storedSpec = readJson<RecoverySpec>(resolveInside(runDir, 'spec.json'));
  const spec = validateSpec(options.spec ?? storedSpec);
  const storedTruth = readJson<unknown>(resolveInside(runDir, 'truth.json'));
  const groundTruth = options.groundTruth ?? storedTruth;
  const mode = options.mode ?? 'local';
  if (mode === 'live' && !process.env.OPENAI_API_KEY) throw new BlockedError('Live mode requires OPENAI_API_KEY');
  const journalPath = join(dirs.home, 'journal.db');
  const journal = openJournal(journalPath);
  let saved: { data: unknown; checkpointId: string; graphVersion: string } | undefined;
  try {
    const run = journal.getRun(runId);
    if (!run) throw new BlockedError(`Run ${runId} is not in the journal`);
    if (run.graphVersion !== GRAPH_VERSION) throw new BlockedError('Workflow graph version changed since the run started');
    if (run.specHash !== hashSpec(spec) || digestJson(storedSpec) !== digestJson(spec)) throw new BlockedError('Recovery spec changed since the run started');
    const startEvent = journal.eventsAfter(runId).find((event) => event.kind === 'run.started');
    const expectedTruthDigest = (startEvent?.data as { groundTruthDigest?: unknown } | undefined)?.groundTruthDigest;
    if (typeof expectedTruthDigest !== 'string' || digestJson(storedTruth) !== expectedTruthDigest || digestJson(groundTruth) !== expectedTruthDigest) {
      throw new BlockedError('Ground-truth snapshot changed since the run started');
    }
    saved = journal.latestCheckpoint(runId);
    if (!saved) throw new BlockedError('No Omega checkpoint is available to resume');
    if (saved.graphVersion !== GRAPH_VERSION) throw new BlockedError('Checkpoint graph version does not match the active graph');
  } finally { journal.close(); }
  const backupPath = resolveInside(runDir, 'backup', 'backup.db');
  if (!existsSync(backupPath)) throw new BlockedError('Run backup snapshot is missing');
  if (sha256(readFileSync(backupPath)) !== spec.backupDigest) throw new BlockedError('Run backup snapshot digest changed since the run started');
  await waitForExpiredLease(journalPath, runId);
  return executeRun({ runId, runDir, spec, groundTruth, backupPath, mode, journalPath, ports: options.ports,
    checkpoint: { checkpoint: saved.data as never, checkpointId: saved.checkpointId } });
}
