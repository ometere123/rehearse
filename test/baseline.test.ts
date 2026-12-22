import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { runBaseline } from '../src/baseline/baseline.ts';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

test('baseline comparison records the S1 health-only false pass and denominators', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rehearse-baseline-test-'));
  roots.push(root);
  const out = join(root, 'out');
  const result = await runBaseline({ seeds: 1, out });
  assert.equal(result.denominator, 4);
  assert.ok(result.rows.filter((row) => row.scenario === 'S3').every((row) => row.duplicateEffectsAfterInterruption === 1));
  assert.ok(result.rows.filter((row) => row.scenario !== 'S3').every((row) => row.duplicateEffectsAfterInterruption === 0));
  assert.ok(result.rows.some((row) => row.scenario === 'S1' && row.falsePass));
  assert.equal(result.counts.falsePasses, 1);
  assert.ok(result.rows.some((row) => row.scenario === 'S1' && row.detectedFailure));
  const markdown = readFileSync(join(out, 'baseline.md'), 'utf8');
  assert.match(markdown, /False passes.*1 \/ 4/);
  assert.match(markdown, /no checkpoints or independent business oracle/);
});
