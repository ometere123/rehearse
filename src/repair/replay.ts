import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RecoverySpec } from '../domain/spec.ts';
import { generateFixture } from '../reference/fixtures.ts';
import { restoreSnapshot } from '../reference/restore.ts';
import { applyRecipe } from '../recipe/apply.ts';
import { startService } from '../reference/service.ts';
import { deriveVerdict, verifyRestore, type CheckResult } from '../verify/oracle.ts';
import type { ReplayResult } from '../crew/ports.ts';

function seedFor(runId: string, index: number): number {
  const digest = createHash('sha256').update(`${runId}:heldout:${index}`).digest();
  return digest.readUInt32BE(0) || index;
}

async function verifyCandidate(input: { sql: string; spec: RecoverySpec; backupPath: string; target: string; seed?: number; runId: string }): Promise<{ state: string; checks: CheckResult[]; seed: number }> {
  const fixture = input.seed === undefined ? undefined : generateFixture({ seed: input.seed, scenarioId: 'S1', dir: join(input.target, `fixture-${input.seed}`), referenceClock: input.spec.referenceClock });
  const spec = fixture?.spec ?? input.spec;
  const backupPath = fixture?.backupPath ?? input.backupPath;
  const targetDir = join(input.target, `restore-${input.seed ?? 'original'}`);
  const restored = restoreSnapshot({ backupPath, expectedDigest: spec.backupDigest, targetDir });
  const applied = applyRecipe(restored.path, input.sql);
  if (!applied.ok) return { state: 'failed', checks: [{ checkId: 'candidate_apply', oracleVersion: '1.0.0', expected: 'successful recipe', observed: applied.error ?? 'failed', units: '', outcome: 'fail', artifactRefs: [] }], seed: input.seed ?? 0 };
  const service = await startService(restored.path, { port: 0 });
  try {
    const now = Date.now();
    const checks = await verifyRestore({ spec, dbPath: restored.path, serviceUrl: service.url, outageStartedAt: now - 1, now });
    return { state: deriveVerdict(checks), checks, seed: input.seed ?? 0 };
  } finally { await service.close(); }
}

export function createReplayPort() {
  return {
    async replay(candidate: string, input: { spec: RecoverySpec; runDir: string; runId: string }): Promise<ReplayResult> {
      let work: string | undefined;
      try {
        work = await mkdtemp(join(tmpdir(), 'rehearse-replay-'));
        const backupPath = join(input.runDir, 'backup', 'backup.db');
        const results = [await verifyCandidate({ sql: candidate, spec: input.spec, backupPath, target: work, runId: input.runId })];
        for (let index = 1; index <= 2; index += 1) {
          results.push(await verifyCandidate({ sql: candidate, spec: input.spec, backupPath, target: work, runId: input.runId, seed: seedFor(input.runId, index) }));
        }
        const checks = results.flatMap((entry) => entry.checks);
        const passed = results.every((entry) => entry.state === 'passed' && entry.checks.every((check) => check.outcome === 'pass'));
        return { state: passed ? 'passed' : 'failed', ...(passed ? {} : { reason: 'Candidate failed one or more original or held-out oracle checks' }), checks,
          fixtures: results.map((entry) => ({ seed: entry.seed, checks: entry.checks, state: entry.state })) };
      } catch (error) {
        return { state: 'failed', reason: error instanceof Error ? error.message.slice(0, 300) : 'Candidate replay failed', checks: [], fixtures: [] };
      } finally { if (work) await rm(work, { recursive: true, force: true }); }
    },
  };
}
