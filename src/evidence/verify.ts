import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { canonicalJson, compareCodeUnits, digestJson, sha256 } from '../domain/canonical.ts';
import { validateSpec, specHash as calculateSpecHash } from '../domain/spec.ts';
import { deriveVerdict, type CheckResult } from '../verify/oracle.ts';
import { confinePath } from '../sandbox/paths.ts';

export interface VerifyExpectation { runId?: string; specHash?: string; revision?: string; receiptDigest?: string }
export interface VerifyResult { ok: boolean; verdict: string; problems: string[] }
interface Manifest { bundleVersion: number; runId: string; specHash: string; mode: string; revision: string; graphVersion: string; artifacts: { path: string; sha256: string; bytes: number }[] }

function parseJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function filesUnder(root: string, current = root): string[] {
  const files: string[] = [];
  for (const name of readdirSync(current)) {
    const path = join(current, name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error(`symlink is not allowed: ${relative(root, path)}`);
    if (stat.isDirectory()) files.push(...filesUnder(root, path));
    else if (stat.isFile()) files.push(relative(root, path).split(sep).join('/'));
    else throw new Error(`unsupported filesystem entry: ${relative(root, path)}`);
  }
  return files.sort(compareCodeUnits);
}

function safeArtifactPath(root: string, name: string): string | undefined {
  if (!name || name.includes('\\') || isAbsolute(name) || name.split('/').some((part) => !part || part === '.' || part === '..')) return undefined;
  const path = resolve(root, name);
  const rel = relative(root, path);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined;
  let parent = root;
  for (const part of name.split('/')) {
    parent = join(parent, part);
    try { if (lstatSync(parent).isSymbolicLink()) return undefined; }
    catch { return undefined; }
  }
  return path;
}

function parseNdjson(path: string, problems: string[], label: string): Record<string, unknown>[] {
  const text = readFileSync(path, 'utf8');
  if (!text) return [];
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const rows: Record<string, unknown>[] = [];
  lines.forEach((line, index) => {
    try {
      const value = JSON.parse(line) as unknown;
      if (!isRecord(value)) throw new TypeError('line is not an object');
      if (canonicalJson(value) !== line) problems.push(`${label} line ${index + 1} is not canonical JSON`);
      rows.push(value);
    } catch { problems.push(`${label} line ${index + 1} is invalid JSON`); }
  });
  return rows;
}

function requireBundleIdentity(value: unknown, runId: string, specHash: string, label: string, problems: string[]): void {
  if (!isRecord(value) || value.runId !== runId) problems.push(`${label} runId does not match the bundle`);
  if (!isRecord(value) || value.specHash !== specHash) problems.push(`${label} specHash does not match the bundle`);
}

function equalJson(left: unknown, right: unknown): boolean {
  try { return canonicalJson(left) === canonicalJson(right); }
  catch { return false; }
}

function rederiveVerdict(
  checks: CheckResult[], refused: boolean, quality: Record<string, unknown>, scenarioId: string,
): string {
  const base = deriveVerdict(checks);
  const replay = quality.replay;
  const candidatePresent = quality.candidatePresent === true;
  const qualityResult = quality.result;
  const qualityPassed = isRecord(qualityResult) && qualityResult.state === 'passed';
  const replayPassed = isRecord(replay) && replay.state === 'passed';
  const accepted = scenarioId === 'S1' && candidatePresent && replayPassed && qualityPassed;
  if (refused || base === 'unknown') return 'blocked';
  if (base === 'passed' || accepted) return accepted ? 'passed_with_candidate' : 'passed';
  return 'failed';
}

export function verifyBundle(dir: string, expected: VerifyExpectation = {}): VerifyResult {
  const problems: string[] = [];
  let verdict = 'unknown';
  let root: string;
  try { root = confinePath(dir, 'evidence bundle directory'); }
  catch (error) { return { ok: false, verdict, problems: [error instanceof Error ? error.message : 'Invalid bundle path'] }; }
  try {
    if (lstatSync(root).isSymbolicLink() || !lstatSync(root).isDirectory()) throw new Error('bundle root must be a real directory');
    const manifestPath = join(root, 'manifest.json');
    const receiptPath = join(root, 'receipt.json');
    const manifestText = readFileSync(manifestPath, 'utf8');
    const manifest = parseJson(manifestPath) as Manifest;
    const receipt = parseJson(receiptPath);
    if (!isRecord(manifest) || manifest.bundleVersion !== 1 || typeof manifest.runId !== 'string' || !Array.isArray(manifest.artifacts)) {
      throw new Error('manifest structure is invalid');
    }
    requireBundleIdentity(manifest, manifest.runId, manifest.specHash, 'manifest', problems);
    requireBundleIdentity(receipt, manifest.runId, manifest.specHash, 'receipt', problems);
    if (manifest.runId !== expected.runId && expected.runId !== undefined) problems.push('runId does not match expected value');
    if (manifest.specHash !== expected.specHash && expected.specHash !== undefined) problems.push('specHash does not match expected value');
    if (manifest.revision !== expected.revision && expected.revision !== undefined) problems.push('revision does not match expected value');
    if (!isRecord(receipt)) throw new Error('receipt structure is invalid');
    if (expected.receiptDigest !== undefined && digestJson(receipt) !== expected.receiptDigest) {
      problems.push('canonical receipt digest does not match expected value');
    }

    const listed = new Set<string>();
    for (const entry of manifest.artifacts) {
      if (!isRecord(entry) || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string' || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) {
        problems.push('manifest contains an invalid artifact entry');
        continue;
      }
      if (listed.has(entry.path)) { problems.push(`duplicate manifest path: ${entry.path}`); continue; }
      listed.add(entry.path);
      const path = safeArtifactPath(root, entry.path);
      if (!path) { problems.push(`unsafe artifact path: ${entry.path}`); continue; }
      try {
        const bytes = readFileSync(path);
        if (bytes.byteLength !== entry.bytes) problems.push(`artifact size mismatch: ${entry.path}`);
        if (sha256(bytes) !== entry.sha256) problems.push(`artifact hash mismatch: ${entry.path}`);
      } catch { problems.push(`artifact is missing or unreadable: ${entry.path}`); }
    }
    const actual = filesUnder(root);
    const expectedFiles = [...listed, 'manifest.json', 'receipt.json'].sort(compareCodeUnits);
    for (const name of expectedFiles) if (!actual.includes(name)) problems.push(`missing file: ${name}`);
    for (const name of actual) if (!expectedFiles.includes(name)) problems.push(`unexpected file: ${name}`);
    if (sha256(readFileSync(manifestPath)) !== receipt.manifestSha256) problems.push('receipt manifest hash mismatch');

    const byPath = (name: string): string | undefined => listed.has(name) ? safeArtifactPath(root, name) : undefined;
    const jsonValues = new Map<string, unknown>();
    for (const name of listed) {
      if (!name.endsWith('.json')) continue;
      const path = byPath(name);
      if (!path) continue;
      try {
        const text = readFileSync(path, 'utf8');
        const value = JSON.parse(text) as unknown;
        if (`${canonicalJson(value)}\n` !== text) problems.push(`${name} is not canonical JSON`);
        requireBundleIdentity(value, manifest.runId, manifest.specHash, name, problems);
        jsonValues.set(name, value);
      } catch { problems.push(`${name} is invalid JSON`); }
    }
    const specArtifact = jsonValues.get('spec.json');
    const specValue = isRecord(specArtifact) ? specArtifact.spec : undefined;
    try {
      const spec = validateSpec(specValue);
      const actualSpecHash = calculateSpecHash(spec);
      if (actualSpecHash !== manifest.specHash) problems.push('spec hash does not match manifest');
    } catch { problems.push('spec.json contains an invalid recovery spec'); }

    for (const name of listed) {
      if (!name.endsWith('.ndjson')) continue;
      const path = byPath(name);
      if (!path) continue;
      for (const [index, row] of parseNdjson(path, problems, name).entries()) {
        requireBundleIdentity(row, manifest.runId, manifest.specHash, `${name} line ${index + 1}`, problems);
      }
    }
    const reportMarkdownPath = byPath('report.md');
    if (reportMarkdownPath) {
      const markdown = readFileSync(reportMarkdownPath, 'utf8');
      if (!markdown.includes(manifest.runId) || !markdown.includes(manifest.specHash)) problems.push('report.md identity does not match bundle');
    }
    const timelinePath = byPath('timeline.ndjson');
    const events = timelinePath ? parseNdjson(timelinePath, problems, 'timeline') : [];
    let previousTime = Number.NEGATIVE_INFINITY;
    events.forEach((event, index) => {
      if (event.runId !== manifest.runId) problems.push(`timeline event ${index + 1} runId does not match`);
      if (event.seq !== index + 1) problems.push(`timeline sequence is not contiguous at ${index + 1}`);
      const time = typeof event.ts === 'string' ? Date.parse(event.ts) : Number.NaN;
      if (!Number.isFinite(time) || time < previousTime) problems.push(`timeline timestamp is invalid or decreasing at ${index + 1}`);
      previousTime = time;
    });
    const checkpointsValue = jsonValues.get('checkpoints.json');
    const checkpoints = isRecord(checkpointsValue) && Array.isArray(checkpointsValue.checkpoints) ? checkpointsValue.checkpoints : [];
    checkpoints.forEach((entry, index) => {
      if (!isRecord(entry) || entry.seq !== index + 1) problems.push(`checkpoint sequence is not contiguous at ${index + 1}`);
      else if (entry.dataHash !== digestJson(entry.data) || entry.hash !== digestJson(entry.data)) problems.push(`checkpoint data hash mismatch at ${index + 1}`);
    });
    const effectsPath = byPath('effects.ndjson');
    const effects = effectsPath ? parseNdjson(effectsPath, problems, 'effects') : [];
    const committedRestore = effects.filter((item) => item.status === 'committed' && item.tool === 'restore_snapshot').length;
    const committedFlow = effects.filter((item) => item.status === 'committed' && item.tool === 'order_flow').length;
    if (committedRestore > 1) problems.push('more than one committed restore effect');
    if (committedFlow > 1) problems.push('more than one committed order-flow effect');
    if (effects.some((item) => item.runId !== manifest.runId || item.specHash !== manifest.specHash)) problems.push('effect identity does not match bundle');

    const checksValue = jsonValues.get('checks.json');
    const checks = isRecord(checksValue) && Array.isArray(checksValue.checks) ? checksValue.checks as CheckResult[] : [];
    const refused = (isRecord(checksValue) && checksValue.refused === true) ||
      (effects.some((item) => item.tool === 'validate_backup' && item.status === 'failed') &&
        !effects.some((item) => item.tool === 'restore_snapshot' && item.status === 'committed'));
    const qualityValue = jsonValues.get('quality.json');
    const quality = isRecord(qualityValue) ? qualityValue : {};
    const reportValue = jsonValues.get('report.json');
    const runValue = jsonValues.get('run.json');
    const runRecord = isRecord(runValue) && isRecord(runValue.run) ? runValue.run : {};
    const specId = isRecord(specValue) && typeof specValue.scenarioId === 'string' ? specValue.scenarioId : '';
    verdict = rederiveVerdict(checks, refused, quality, specId);
    if (receipt.verdict !== verdict) problems.push('receipt verdict differs from the verdict re-derived from checks and quality evidence');
    const expectedStatus = verdict === 'passed_with_candidate' ? 'passed' : verdict;
    if (runRecord.status !== expectedStatus) problems.push('run status differs from the verdict re-derived from checks and quality evidence');
    const expectedRunVerdict = verdict === 'blocked' ? deriveVerdict(checks) : verdict;
    if (runRecord.verdict !== expectedRunVerdict) problems.push('run verdict differs from the verdict re-derived from checks and quality evidence');
    if (receipt.runId !== manifest.runId || receipt.specHash !== manifest.specHash || receipt.revision !== manifest.revision || receipt.mode !== manifest.mode) {
      problems.push('receipt identity fields do not match manifest');
    }
    const receiptKeys = ['receiptVersion', 'runId', 'scope', 'specHash', 'revision', 'mode', 'startedAt', 'endedAt', 'checkpoints', 'manifestSha256', 'checks', 'verdict', 'limitations'];
    if (!equalJson(Object.keys(receipt).sort(compareCodeUnits), receiptKeys.sort(compareCodeUnits))) problems.push('receipt fields are invalid');
    if (receipt.receiptVersion !== 1 || receipt.scope !== 'synthetic reference workload only') problems.push('receipt metadata is invalid');
    if (receipt.manifestSha256 !== sha256(manifestText)) problems.push('receipt manifest hash mismatch');
    if (receipt.startedAt !== runRecord.createdAt || receipt.endedAt !== runRecord.endedAt) problems.push('receipt timestamps do not match run record');
    if (receipt.checkpoints !== checkpoints.length) problems.push('receipt checkpoint count does not match bundle');
    const counts = { pass: checks.filter((item) => item.outcome === 'pass').length, fail: checks.filter((item) => item.outcome === 'fail').length, unknown: checks.filter((item) => item.outcome === 'unknown').length };
    if (!equalJson(receipt.checks, counts)) problems.push('receipt check summary does not match checks.json');
    if (isRecord(reportValue) && !equalJson(receipt.limitations, reportValue.limitations)) problems.push('receipt limitations do not match report');
    if (runRecord.runId !== manifest.runId || runRecord.specHash !== manifest.specHash || runRecord.revision !== manifest.revision || runRecord.mode !== manifest.mode) {
      problems.push('run record identity does not match manifest');
    }
    if (manifest.specHash !== digestJson(specValue)) problems.push('canonical spec digest mismatch');
    if (manifest.graphVersion !== runRecord.graphVersion) problems.push('graph version does not match run record');
    return { ok: problems.length === 0, verdict, problems };
  } catch (error) {
    problems.push(error instanceof Error ? error.message : 'bundle verification failed');
    return { ok: false, verdict, problems };
  }
}
