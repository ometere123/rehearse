import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { canonicalJson, compareCodeUnits, digestJson, sha256 } from '../domain/canonical.ts';
import { validateSpec, specHash } from '../domain/spec.ts';
import { openJournal } from '../journal/journal.ts';
import { deriveVerdict, type CheckResult } from '../verify/oracle.ts';
import { confinePath, resolveInside } from '../sandbox/paths.ts';
import { priceDiscrepancy } from '../report/discrepancy.ts';
import { createRunReport, renderRunReport } from '../report/report.ts';
import { redact, scanForSecrets } from './redact.ts';

interface ArtifactEntry { path: string; sha256: string; bytes: number }
interface Manifest {
  bundleVersion: 1; runId: string; specHash: string; mode: string; revision: string; graphVersion: string; artifacts: ArtifactEntry[];
}

function writeCanonical(path: string, value: unknown): void {
  writeFileSync(path, `${canonicalJson(value)}\n`, { mode: 0o600 });
}

function writeNdjson(path: string, values: unknown[]): void {
  const text = values.map((value) => canonicalJson(value)).join('\n');
  writeFileSync(path, text ? `${text}\n` : '', { mode: 0o600 });
}

function nodeContent(events: { kind: string; data: object }[], nodeId: string): unknown {
  const event = events.findLast((entry) => entry.kind === 'node.result' &&
    (entry.data as { nodeId?: unknown }).nodeId === nodeId);
  const result = (event?.data as { result?: unknown } | undefined)?.result;
  return result && typeof result === 'object' && !Array.isArray(result) && 'content' in result
    ? (result as { content: unknown }).content : result;
}

function listFiles(root: string, current = root): string[] {
  const paths: string[] = [];
  for (const entry of readdirSync(current)) {
    const path = join(current, entry);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error(`Refusing symlink in export bundle: ${path}`);
    if (stat.isDirectory()) paths.push(...listFiles(root, path));
    else if (stat.isFile()) paths.push(path.slice(root.length + 1).split('\\').join('/'));
    else throw new Error(`Unsupported file in export bundle: ${path}`);
  }
  return paths.sort(compareCodeUnits);
}

function bundleArtifacts(stage: string): ArtifactEntry[] {
  return listFiles(stage).filter((path) => path !== 'manifest.json' && path !== 'receipt.json').map((path) => {
    const bytes = readFileSync(join(stage, path));
    return { path, sha256: sha256(bytes), bytes: bytes.byteLength };
  });
}

export function exportRun(runId: string, outDir: string, home: string): void {
  const safeHome = confinePath(home, 'home directory');
  const safeOut = confinePath(outDir, 'export output directory');
  const runDir = resolveInside(resolve(safeHome, 'runs'), runId);
  if (!existsSync(runDir) || !lstatSync(runDir).isDirectory()) throw new Error(`Run directory not found: ${runId}`);
  const sourceLeaks = scanForSecrets(runDir);
  if (sourceLeaks.length) throw new Error(`Refusing to export run with secret-bearing files: ${sourceLeaks.join(', ')}`);

  const journal = openJournal(resolve(safeHome, 'journal.db'));
  let stage: string | undefined;
  try {
    const run = journal.getRun(runId);
    if (!run) throw new Error(`Run ${runId} is not in the journal`);
    const events = journal.eventsAfter(runId);
    for (const event of events) {
      const text = canonicalJson(event);
      if (redact(text) !== text) throw new Error(`Refusing to export secret-bearing journal event ${event.seq}`);
    }
    const checkpoints = journal.listCheckpoints(runId);
    const operations = journal.listOperations(runId);
    const storedSpec = JSON.parse(readFileSync(resolveInside(runDir, 'spec.json'), 'utf8')) as unknown;
    const spec = validateSpec(storedSpec);
    if (specHash(spec) !== run.specHash) throw new Error('Run spec does not match its journal identity');
    const checksNode = nodeContent(events, 'verify') as { checks?: unknown } | undefined;
    const checks = Array.isArray(checksNode?.checks) ? checksNode.checks as CheckResult[] : [];
    const validation = nodeContent(events, 'validate') as { refused?: unknown } | undefined;
    const refused = validation?.refused === true ||
      (operations.some((item) => item.tool === 'validate_backup' && item.status === 'failed') &&
        !operations.some((item) => item.tool === 'restore_snapshot' && item.status === 'committed'));
    const qualityValue = nodeContent(events, 'quality');
    const quality = qualityValue && typeof qualityValue === 'object' && !Array.isArray(qualityValue)
      ? qualityValue as Record<string, unknown> : { state: 'unknown', reason: 'Quality gate was not run' };
    const candidatePath = resolveInside(runDir, 'artifacts', 'candidate.sql');
    const candidate = existsSync(candidatePath) ? readFileSync(candidatePath, 'utf8') : undefined;
    const out = safeOut;
    if (existsSync(out)) throw new Error(`Output already exists: ${out}`);
    mkdirSync(dirname(out), { recursive: true });
    stage = mkdtempSync(join(dirname(out), `.${basename(out)}-`));

    const report = createRunReport({
      run, spec, checks, events, operations, quality, candidate, discrepancy: priceDiscrepancy(runDir),
      spendUsdMicros: journal.totalSpendUsdMicros({ runId }),
    });
    const rendered = renderRunReport(report);
    writeCanonical(join(stage, 'spec.json'), { runId, specHash: run.specHash, spec });
    writeCanonical(join(stage, 'run.json'), { runId, specHash: run.specHash, run });
    writeNdjson(join(stage, 'timeline.ndjson'), events.map((event) => ({ ...event, runId, specHash: run.specHash, data: JSON.parse(redact(canonicalJson(event.data))) as object })));
    writeCanonical(join(stage, 'checkpoints.json'), {
      runId, specHash: run.specHash, checkpoints: checkpoints.map((entry) => ({ ...entry, specHash: run.specHash, dataHash: digestJson(entry.data) })),
    });
    writeNdjson(join(stage, 'effects.ndjson'), operations.map((entry) => ({ ...entry, runId, specHash: run.specHash })));
    writeCanonical(join(stage, 'checks.json'), { runId, specHash: run.specHash, checks, refused });
    writeCanonical(join(stage, 'quality.json'), { runId, specHash: run.specHash, result: JSON.parse(redact(canonicalJson(quality))) as object,
      candidatePresent: candidate !== undefined, replay: nodeContent(events, 'replay') ?? { state: 'unknown' } });
    mkdirSync(join(stage, 'patches'), { mode: 0o700 });
    if (candidate !== undefined) writeFileSync(join(stage, 'patches', 'candidate.sql'), redact(candidate), { mode: 0o600 });
    const diffPath = resolveInside(runDir, 'artifacts', 'candidate.diff');
    if (existsSync(diffPath)) writeFileSync(join(stage, 'patches', 'candidate.diff'), redact(readFileSync(diffPath, 'utf8')), { mode: 0o600 });
    mkdirSync(join(stage, 'logs'), { mode: 0o700 });
    const stdoutPath = resolveInside(runDir, 'artifacts', 'stdout.log');
    const stderrPath = resolveInside(runDir, 'artifacts', 'stderr.log');
    const stdout = existsSync(stdoutPath) ? readFileSync(stdoutPath, 'utf8') : '';
    const stderr = existsSync(stderrPath) ? readFileSync(stderrPath, 'utf8') : '';
    writeFileSync(join(stage, 'logs', 'stdout.log'), redact(stdout), { mode: 0o600 });
    writeFileSync(join(stage, 'logs', 'stderr.log'), redact(stderr), { mode: 0o600 });
    writeNdjson(join(stage, 'logs', 'events.ndjson'), events.map((event) => ({ runId, specHash: run.specHash, seq: event.seq, ts: event.ts, kind: event.kind, data: JSON.parse(redact(canonicalJson(event.data))) as object })));
    writeFileSync(join(stage, 'report.md'), redact(rendered.markdown), { mode: 0o600 });
    writeCanonical(join(stage, 'report.json'), JSON.parse(redact(canonicalJson(rendered.json))) as object);

    const manifest: Manifest = {
      bundleVersion: 1, runId, specHash: run.specHash, mode: run.mode, revision: run.revision,
      graphVersion: run.graphVersion, artifacts: bundleArtifacts(stage),
    };
    writeCanonical(join(stage, 'manifest.json'), manifest);
    const receipt = {
      receiptVersion: 1, runId, scope: 'synthetic reference workload only', specHash: run.specHash,
      revision: run.revision, mode: run.mode, startedAt: run.createdAt, endedAt: run.endedAt,
      checkpoints: checkpoints.length, manifestSha256: sha256(readFileSync(join(stage, 'manifest.json'))),
      checks: { pass: checks.filter((item) => item.outcome === 'pass').length, fail: checks.filter((item) => item.outcome === 'fail').length,
        unknown: checks.filter((item) => item.outcome === 'unknown').length },
      verdict: refused || deriveVerdict(checks) === 'unknown' ? 'blocked' : run.verdict ?? 'unknown', limitations: report.limitations,
    };
    writeCanonical(join(stage, 'receipt.json'), receipt);
    const leaks = scanForSecrets(stage);
    if (leaks.length) throw new Error(`Refusing to export bundle containing secrets: ${leaks.join(', ')}`);
    renameSync(stage, out);
    stage = undefined;
  } finally {
    journal.close();
    if (stage) rmSync(stage, { recursive: true, force: true });
  }
}
