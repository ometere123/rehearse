#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { generateFixture } from './reference/fixtures.ts';
import { SpecError, validateSpec, specHash } from './domain/spec.ts';
import { openJournal } from './journal/journal.ts';
import { BlockedError } from './ops/operation.ts';
import { exportRun } from './evidence/export.ts';
import { verifyBundle } from './evidence/verify.ts';
import { priceDiscrepancy } from './report/discrepancy.ts';
import { createRunReport, renderRunReport } from './report/report.ts';
import type { CheckResult } from './verify/oracle.ts';
import { confinePath, PathError, resolveInside } from './sandbox/paths.ts';
import { redact } from './evidence/redact.ts';
import { runShift } from './shift/shift.ts';
import { runBaseline } from './baseline/baseline.ts';
import { startWebServer } from './web/server.ts';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultHome = resolve(packageRoot, '.rehearse');
const version = '0.1.0';
const referenceClock = '2025-02-01T12:00:00.000Z';
const helpText = `REHEARSE ${version}

Commands:
  validate-spec <file>              Validate a recovery spec
  fixtures --scenario S0 --seed n --out dir
  start --scenario S0 [--seed n] [--mode live|local] [--home dir]
  status <runId>                    Show journal status
  resume <runId>                    Resume a checkpointed run
  report <runId>                    Render the morning report
  export <runId> --out dir          Export an evidence bundle
  verify <dir> [--run-id x] [--receipt-digest sha256:…]  Verify an evidence bundle offline
  shift --hours n --interval-min n --out dir [--mode live|local] [--id x]
  baseline --seeds n [--out dir]
  serve [--port n] [--host addr] [--public] [--home dir] [--evidence dir]
  Allowed file paths: current directory, system temp directory, and REHEARSE_ALLOWED_ROOT when set.
  --help, --version
`;

interface CliOptions {
  scenario?: string;
  seed?: string | number;
  out?: string;
  mode?: string;
  home?: string;
  json?: boolean;
  'run-id'?: string;
  'receipt-digest'?: string;
  'spec-hash'?: string;
  revision?: string;
  id?: string;
  hours?: string;
  'interval-min'?: string;
  'publish-dir'?: string;
  seeds?: string;
  port?: string | number;
  host?: string;
  evidence?: string;
  public?: boolean;
}

function parseCommand(args: string[]): { command: string; positionals: string[]; values: CliOptions } {
  const command = args[0] ?? '';
  const parsed = parseArgs({
    args: args.slice(command ? 1 : 0), allowPositionals: true, strict: true,
    options: {
      scenario: { type: 'string' }, seed: { type: 'string' }, out: { type: 'string' },
      mode: { type: 'string' }, home: { type: 'string' }, json: { type: 'boolean' },
      'run-id': { type: 'string' }, 'receipt-digest': { type: 'string' }, 'spec-hash': { type: 'string' }, revision: { type: 'string' },
      id: { type: 'string' }, hours: { type: 'string' }, 'interval-min': { type: 'string' },
      'publish-dir': { type: 'string' }, seeds: { type: 'string' },
      port: { type: 'string' }, host: { type: 'string' }, evidence: { type: 'string' }, public: { type: 'boolean' },
    },
  });
  const values = parsed.values as CliOptions;
  values.home = confinePath(values.home ?? defaultHome, '--home');
  if (values.evidence !== undefined) values.evidence = confinePath(values.evidence, '--evidence');
  if (values.out !== undefined) values.out = confinePath(values.out, '--out');
  else if (command === 'baseline') values.out = confinePath(resolve('runs/baseline'), '--out');
  if (values['publish-dir'] !== undefined) values['publish-dir'] = confinePath(values['publish-dir'], '--publish-dir');
  const positionals = parsed.positionals.map((position) => command === 'validate-spec' || command === 'verify'
    ? confinePath(position, command === 'validate-spec' ? 'spec file' : 'verify directory')
    : position);
  if (command === 'serve' && values.port === undefined && process.env.PORT !== undefined) values.port = process.env.PORT;
  if (values.port !== undefined) {
    const portText = String(values.port);
    if (!/^\d+$/.test(portText)) throw new UsageError('--port must be an integer from 0 to 65535');
    const port = Number(portText);
    if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new UsageError('--port must be an integer from 0 to 65535');
    values.port = port;
  }
  if (values.seed !== undefined && typeof values.seed === 'string') {
    if (!/^-?\d+$/.test(values.seed)) throw new UsageError('--seed must be an integer');
    const seed = Number(values.seed);
    if (!Number.isSafeInteger(seed)) throw new UsageError('--seed must be a safe integer');
    values.seed = seed;
  }
  return { command, positionals, values };
}

class UsageError extends Error {}
class MissingRunError extends Error {}

function output(value: unknown, machine: boolean): void {
  const text = machine ? JSON.stringify(value) : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  console.log(redact(text));
}

function seedValue(values: CliOptions): number {
  return typeof values.seed === 'number' ? values.seed : 1;
}

function requireOne(positionals: string[], label: string): string {
  if (positionals.length !== 1 || !positionals[0]) throw new UsageError(`${label} requires exactly one positional argument`);
  return positionals[0];
}

function runFacts(runId: string, home: string) {
  const journal = openJournal(join(home, 'journal.db'));
  try {
    const run = journal.getRun(runId);
    if (!run) throw new MissingRunError(`Unknown run: ${runId}`);
    const events = journal.eventsAfter(runId);
    const operations = journal.listOperations(runId);
    const checkpoints = journal.listCheckpoints(runId);
    const runDir = resolveInside(join(home, 'runs'), runId);
    const spec = validateSpec(JSON.parse(readFileSync(resolveInside(runDir, 'spec.json'), 'utf8')) as unknown);
    const checksResult = events.findLast((event) => event.kind === 'node.result' &&
      (event.data as { nodeId?: unknown }).nodeId === 'verify');
    const content = (checksResult?.data as { result?: { content?: { checks?: unknown } } } | undefined)?.result?.content;
    const checks = Array.isArray(content?.checks) ? content.checks as CheckResult[] : [];
    const qualityEvent = events.findLast((event) => event.kind === 'node.result' &&
      (event.data as { nodeId?: unknown }).nodeId === 'quality');
    const qualityContent = (qualityEvent?.data as { result?: { content?: unknown } } | undefined)?.result?.content;
    const quality = qualityContent && typeof qualityContent === 'object' && !Array.isArray(qualityContent)
      ? qualityContent as Record<string, unknown> : { state: 'unknown' };
    const candidatePath = resolveInside(runDir, 'artifacts', 'candidate.sql');
    const report = createRunReport({ run, spec, events, operations, checks, quality,
      ...(existsSync(candidatePath) ? { candidate: readFileSync(candidatePath, 'utf8') } : {}),
      discrepancy: priceDiscrepancy(runDir),
      spendUsdMicros: journal.totalSpendUsdMicros({ runId }),
    });
    return { run, events, operations, checkpoints, report };
  } finally { journal.close(); }
}

async function execute(command: string, positionals: string[], values: CliOptions): Promise<{ data: unknown; code: number; text?: string }> {
  if (command === '--help' || command === 'help' || !command) return { data: helpText, text: helpText, code: 0 };
  if (command === '--version' || command === 'version') return { data: version, text: version, code: 0 };
  const home = values.home!;
  if (command === 'serve') {
    if (positionals.length) throw new UsageError('serve does not accept positional arguments');
    const web = await startWebServer({ port: typeof values.port === 'number' ? values.port : 3000, host: values.host, home, evidence: values.evidence, public: values.public });
    console.log(redact(`REHEARSE web server listening at ${web.url}`));
    await new Promise<void>((resolveWait) => { process.once('SIGINT', resolveWait); process.once('SIGTERM', resolveWait); });
    await web.close();
    return { data: { url: web.url }, code: 0 };
  }
  if (command === 'validate-spec') {
    const file = requireOne(positionals, 'validate-spec');
    const spec = validateSpec(JSON.parse(readFileSync(file, 'utf8')) as unknown);
    return { data: { ok: true, specHash: specHash(spec), spec }, code: 0 };
  }
  if (command === 'fixtures') {
    if (positionals.length !== 0 || !values.scenario || !values.out) throw new UsageError('fixtures requires --scenario and --out');
    const out = values.out;
    if (existsSync(out)) throw new UsageError('fixtures output directory already exists');
    const scenario = values.scenario;
    if (!['S0', 'S1', 'S2', 'S3'].includes(scenario)) throw new UsageError('--scenario must be S0, S1, S2, or S3');
    const fixture = generateFixture({ seed: seedValue(values), scenarioId: scenario as 'S0' | 'S1' | 'S2' | 'S3', dir: out, referenceClock });
    writeFileSync(join(out, 'spec.json'), `${JSON.stringify(fixture.spec, null, 2)}\n`, { mode: 0o600 });
    writeFileSync(join(out, 'truth.json'), `${JSON.stringify(fixture.groundTruth, null, 2)}\n`, { mode: 0o600 });
    return { data: { directory: out, scenario, seed: values.seed ?? 1, backup: fixture.backupPath }, code: 0 };
  }
  if (command === 'start') {
    if (positionals.length !== 0 || !values.scenario) throw new UsageError('start requires --scenario');
    if (!['S0', 'S1', 'S2', 'S3'].includes(values.scenario)) throw new UsageError('--scenario must be S0, S1, S2, or S3');
    if (values.mode !== undefined && values.mode !== 'local' && values.mode !== 'live') throw new UsageError('--mode must be local or live');
    const scenario = values.scenario as 'S0' | 'S1' | 'S2' | 'S3';
    mkdirSync(join(home, 'inputs'), { recursive: true, mode: 0o700 });
    const inputDir = mkdtempSync(join(home, 'inputs', `${scenario}-`));
    try {
      const fixture = generateFixture({ seed: seedValue(values), scenarioId: scenario, dir: inputDir, referenceClock });
      const { startRun } = await import('./runner/run.ts');
      const result = await startRun({ spec: fixture.spec, groundTruth: fixture.groundTruth,
        dirs: { home, backupPath: fixture.backupPath }, mode: values.mode === 'live' ? 'live' : 'local',
        recipePath: resolve(packageRoot, 'fixtures/recipes/orders-v1-to-v2.defective.sql'),
        ...(values.id ? { runId: values.id } : {}),
      });
      return { data: result, code: result.status === 'passed' ? 0 : result.status === 'failed' ? 1 : result.status === 'blocked' ? 3 : 4 };
    } finally { rmSync(inputDir, { recursive: true, force: true }); }
  }
  if (command === 'status' || command === 'report' || command === 'resume') {
    const runId = requireOne(positionals, command);
    if (command === 'resume') {
      if (values.mode !== undefined && values.mode !== 'local' && values.mode !== 'live') throw new UsageError('--mode must be local or live');
      const journal = openJournal(join(home, 'journal.db'));
      let originalMode: string | undefined;
      try { originalMode = journal.getRun(runId)?.mode; } finally { journal.close(); }
      if (!originalMode) throw new MissingRunError(`Unknown run: ${runId}`);
      const mode = values.mode ?? (originalMode === 'live' ? 'live' : 'local');
      const { resumeRun } = await import('./runner/run.ts');
      const result = await resumeRun(runId, { dirs: { home }, mode });
      return { data: result, code: result.status === 'passed' ? 0 : result.status === 'failed' ? 1 : result.status === 'blocked' ? 3 : 4 };
    }
    const facts = runFacts(runId, home);
    if (command === 'status') return { data: { run: facts.run, eventCount: facts.events.length, operationCount: facts.operations.length, checkpointCount: facts.checkpoints.length }, code: facts.run.status === 'unknown' ? 4 : facts.run.status === 'blocked' ? 3 : facts.run.status === 'failed' ? 1 : 0 };
    const rendered = renderRunReport(facts.report);
    return { data: rendered.json, text: rendered.markdown, code: 0 };
  }
  if (command === 'export') {
    const runId = requireOne(positionals, 'export');
    if (!values.out) throw new UsageError('export requires --out');
    const out = values.out;
    exportRun(runId, out, home);
    return { data: { exported: true, runId, directory: out }, code: 0 };
  }
  if (command === 'verify') {
    const dir = requireOne(positionals, 'verify');
    const result = verifyBundle(dir, { runId: values['run-id'], receiptDigest: values['receipt-digest'], specHash: values['spec-hash'], revision: values.revision });
    return { data: result, code: result.ok ? 0 : 1 };
  }
  if (command === 'shift') {
    if (positionals.length !== 0 || !values.out || values.hours === undefined || values['interval-min'] === undefined) throw new UsageError('shift requires --hours, --interval-min, and --out');
    const hours = Number(values.hours); const intervalMin = Number(values['interval-min']);
    if (!Number.isFinite(hours) || !Number.isFinite(intervalMin)) throw new UsageError('--hours and --interval-min must be numbers');
    if (values.mode !== undefined && values.mode !== 'local' && values.mode !== 'live') throw new UsageError('--mode must be local or live');
    if (hours <= 0 || hours > 48 || intervalMin < 0.05 || !Number.isFinite(hours * 3_600_000) || !Number.isFinite(intervalMin * 60_000)) throw new UsageError('--hours must be positive and at most 48; --interval-min must be at least 0.05');
    const out = values.out;
    const publishDir = values['publish-dir'];
    const result = await runShift({ hours, intervalMin, out, mode: values.mode as 'local' | 'live' | undefined, id: values.id, publishDir });
    return { data: result, code: 0 };
  }
  if (command === 'baseline') {
    if (positionals.length !== 0 || values.seeds === undefined) throw new UsageError('baseline requires --seeds');
    const seeds = Number(values.seeds);
    if (!Number.isSafeInteger(seeds)) throw new UsageError('--seeds must be an integer');
    const result = await runBaseline({ seeds, out: values.out! });
    return { data: result, code: 0 };
  }
  throw new UsageError(`Unknown command: ${command}`);
}

async function main(): Promise<void> {
  try {
    const { command, positionals, values } = parseCommand(process.argv.slice(2));
    const result = await execute(command, positionals, values);
    output(values.json === true ? result.data : result.text ?? result.data, values.json === true);
    process.exitCode = result.code;
  } catch (error) {
    const usage = error instanceof UsageError || error instanceof PathError || error instanceof SyntaxError || error instanceof SpecError || error instanceof TypeError && !(error instanceof BlockedError);
    const missing = error instanceof MissingRunError;
    const code = usage ? 2 : missing ? 4 : error instanceof BlockedError || error instanceof Error && error.name === 'BlockedError' ? 3 : 1;
    const message = error instanceof Error ? error.message : 'Command failed';
    const machine = valuesFromArgv(process.argv).json === true;
    output(machine ? { ok: false, code, error: message } : message, machine);
    process.exitCode = code;
  }
}

function valuesFromArgv(argv: string[]): CliOptions {
  return { json: argv.includes('--json') };
}

void main();
