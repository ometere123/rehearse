import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { generateFixture } from '../src/reference/fixtures.ts';
import { SpecError, specHash, validateSpec } from '../src/domain/spec.ts';

const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });
function folder(): string { const path = mkdtempSync(join(tmpdir(), 'rehearse-spec-')); folders.push(path); return path; }

test('fixture recovery specs validate and hash deterministically', () => {
  const generated = generateFixture({ seed: 17, scenarioId: 'S0', dir: folder(), referenceClock: '2025-02-01T12:00:00.000Z' });
  assert.deepEqual(validateSpec(generated.spec), generated.spec);
  assert.match(specHash(generated.spec), /^sha256:[a-f0-9]{64}$/);
  assert.equal(generated.spec.expected.orders, generated.groundTruth.orders);
});

test('spec validation rejects unknown fields, path-like identifiers, and invalid policy hashes', () => {
  const spec = generateFixture({ seed: 3, scenarioId: 'S0', dir: folder(), referenceClock: '2025-02-01T12:00:00.000Z' }).spec;
  assert.throws(() => validateSpec({ ...spec, extra: true }), (error: unknown) => error instanceof SpecError && error.field === 'spec');
  assert.throws(() => validateSpec({ ...spec, scenarioId: '../outside' }), SpecError);
  assert.throws(() => validateSpec({ ...spec, policyHash: 'sha256:' + '0'.repeat(64) }), SpecError);
  assert.throws(() => validateSpec({ ...spec, deadlineMs: Number.NaN }), SpecError);
});
