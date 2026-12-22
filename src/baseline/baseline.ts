import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { confinePath } from '../sandbox/paths.ts';
import { DatabaseSync } from 'node:sqlite';
import { generateFixture } from '../reference/fixtures.ts';
import { applyRecipe } from '../recipe/apply.ts';
import { startService } from '../reference/service.ts';
import { businessDigest, readBusinessData } from '../reference/data.ts';

const scenarios = ['S0', 'S1', 'S2', 'S3'] as const;
const referenceClock = '2025-02-01T12:00:00.000Z';
export interface BaselineOptions { seeds: number; out: string }
type Result = { scenario: string; seed: number; baseline: string; rehearse: string; detectedFailure: boolean; falsePass: boolean; falseBlock: boolean; duplicateEffectsAfterInterruption: number; wallMs: number };

async function baselineAttempt(seed: number, scenario: typeof scenarios[number], root: string): Promise<{ passed: boolean; differs: boolean; wallMs: number }> {
  const fixture = generateFixture({ seed, scenarioId: scenario, dir: join(root, 'baseline-input'), referenceClock });
  if (!existsSync(fixture.backupPath)) return { passed: false, differs: false, wallMs: 0 };
  const working = join(root, 'baseline-service.db');
  copyFileSync(fixture.backupPath, working);
  const started = performance.now();
  try {
    if (scenario === 'S1') {
      const recipe = readFileSync(resolve('fixtures/recipes/orders-v1-to-v2.defective.sql'), 'utf8');
      const applied = applyRecipe(working, recipe);
      if (!applied.ok) return { passed: false, differs: false, wallMs: performance.now() - started };
    }
    const service = await startService(working);
    let passed = false;
    try {
      const health = await fetch(`${service.url}/health`);
      if (health.ok) {
        const db = new DatabaseSync(working, { readOnly: true });
        try { passed = Number((db.prepare('SELECT COUNT(*) AS count FROM orders').get() as { count: number }).count) > 0; }
        finally { db.close(); }
      }
    } finally { await service.close(); }
    const db = new DatabaseSync(working, { readOnly: true });
    let differs: boolean;
    try { differs = businessDigest(readBusinessData(db)) !== fixture.groundTruth.dataDigest; } finally { db.close(); }
    return { passed, differs, wallMs: performance.now() - started };
  } catch { return { passed: false, differs: false, wallMs: performance.now() - started }; }
}
async function runRehearse(seed: number, scenario: typeof scenarios[number], root: string) {
  const fixture = generateFixture({ seed, scenarioId: scenario, dir: join(root, 'rehearse-input'), referenceClock });
  const started = performance.now();
  try {
    const { startRun } = await import('../runner/run.ts');
    const result = await startRun({ spec: fixture.spec, groundTruth: fixture.groundTruth, dirs: { home: join(root, 'rehearse-home'), backupPath: fixture.backupPath }, mode: 'local', recipePath: resolve('fixtures/recipes/orders-v1-to-v2.defective.sql') });
    return { status: result.status, wallMs: performance.now() - started, hasTruth: true };
  } catch { return { status: 'failed', wallMs: performance.now() - started, hasTruth: true }; }
}
function markdown(rows: Result[], seeds: number): string {
  const count = (key: keyof Result) => rows.filter((row) => row[key] === true).length;
  const denominator = rows.length;
  return `# Scheduled smoke restore baseline\n\nSynthetic, small-n comparison over ${seeds} seed(s) and ${denominator} scenario-seed pairs. Baseline copies backup, applies the shipped recipe when needed, boots the service, and checks /health plus non-empty orders. REHEARSE uses local deterministic mode with business oracles and checkpointed operations.\n\n| Measure | Count / denominator |\n|---|---:|\n| Detected failures (REHEARSE failed/blocked) | ${count('detectedFailure')} / ${denominator} |\n| False passes (baseline passed with business data differing from truth) | ${count('falsePass')} / ${denominator} |\n| False blocks (REHEARSE blocked while fixture is valid) | ${count('falseBlock')} / ${denominator} |\n| Duplicate effects after interruption (baseline restarts from scratch; S3) | ${rows.reduce((sum, row) => sum + row.duplicateEffectsAfterInterruption, 0)} / ${seeds} S3 cases |\n| Wall time (baseline + REHEARSE) | ${rows.reduce((sum, row) => sum + row.wallMs, 0).toFixed(1)} ms total / ${denominator} pairs |\n\nLimitations: all data and timings are synthetic; sample size is n=${seeds}; this is not a production recovery benchmark. Baseline has no checkpoints or independent business oracle.\n`;
}
export async function runBaseline(options: BaselineOptions): Promise<{ seeds: number; denominator: number; counts: Record<string, number>; rows: Result[] }> {
  if (!Number.isSafeInteger(options.seeds) || options.seeds < 1 || options.seeds > 1000) throw new RangeError('seeds must be an integer between 1 and 1000');
  const out = confinePath(options.out, 'baseline output directory');
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const rows: Result[] = [];
  for (let seed = 1; seed <= options.seeds; seed += 1) {
    for (const scenario of scenarios) {
      const root = mkdtempSync(join(tmpdir(), 'rehearse-baseline-'));
      try {
        const baseline = await baselineAttempt(seed, scenario, root);
        let duplicateEffects = 0;
        if (scenario === 'S3') {
          const restarted = await baselineAttempt(seed, scenario, join(root, 'baseline-restart'));
          duplicateEffects = Number(baseline.passed && restarted.passed);
        }
        const rehearse = await runRehearse(seed, scenario, root);
        rows.push({ scenario, seed, baseline: baseline.passed ? 'passed' : 'failed', rehearse: rehearse.status,
          detectedFailure: rehearse.status === 'failed' || rehearse.status === 'blocked', falsePass: baseline.passed && baseline.differs,
          falseBlock: ['S0', 'S3'].includes(scenario) && rehearse.status === 'blocked', duplicateEffectsAfterInterruption: duplicateEffects,
          wallMs: baseline.wallMs + rehearse.wallMs });
      } finally { rmSync(root, { recursive: true, force: true }); }
    }
  }
  const result = { seeds: options.seeds, denominator: rows.length,
    counts: { detectedFailures: rows.filter((row) => row.detectedFailure).length, falsePasses: rows.filter((row) => row.falsePass).length,
      falseBlocks: rows.filter((row) => row.falseBlock).length, duplicateEffectsAfterInterruption: rows.reduce((sum, row) => sum + row.duplicateEffectsAfterInterruption, 0) }, rows };
  writeFileSync(join(out, 'baseline.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(join(out, 'baseline.md'), markdown(rows, options.seeds), { mode: 0o600 });
  return result;
}
