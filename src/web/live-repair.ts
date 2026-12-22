import { accessSync, constants } from 'node:fs';
import { join } from 'node:path';
import { priceDiscrepancy, type PriceDiscrepancy } from '../report/discrepancy.ts';
import { confinePath } from '../sandbox/paths.ts';

/** Of the $0.01 a public run may spend, Tirion may use at most this much. */
export const LIVE_REPAIR_CAP_USD = 0.007;
export const REPAIR_UNAVAILABLE = 'S1 needs Tirion and SonarQube on this server. See the recorded S1 run below.';

export interface LiveRepair {
  example: PriceDiscrepancy | null;
  changedFiles: string[]; diff: string; costUsd: number | null;
  replay: { passed: number; total: number } | null;
  gate: string | null; needsApproval: boolean;
}
type Fields = Record<string, unknown>;

export function liveTirionPath(home: string, env: NodeJS.ProcessEnv): string | undefined {
  const path = env.TIRION_BIN ?? confinePath(join(home, 'bin', 'tirion'), 'Tirion path');
  try { accessSync(path, constants.X_OK); return path; } catch { return undefined; }
}
export function liveRepairReady(home: string, env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.SONAR_TOKEN) && liveTirionPath(home, env) !== undefined;
}
function replayCount(replay: Fields | undefined): LiveRepair['replay'] {
  if (!Array.isArray(replay?.checks)) return null;
  const checks = replay.checks as Array<{ outcome?: string }>;
  return { passed: checks.filter((check) => check.outcome === 'pass').length, total: checks.length };
}
export function liveRepair(runDir: string, content: (node: string) => Fields | undefined, verdict: string | null): LiveRepair {
  const repair = content('repair');
  const quality = content('quality');
  return {
    example: priceDiscrepancy(runDir) ?? null,
    changedFiles: Array.isArray(repair?.changedPaths) ? repair.changedPaths.map(String) : [],
    diff: typeof repair?.diff === 'string' ? repair.diff.slice(0, 6000) : '',
    costUsd: typeof repair?.costUsd === 'number' ? repair.costUsd : null,
    replay: replayCount(content('replay')),
    gate: quality ? String(quality.gate ?? quality.state ?? 'unknown') : null,
    needsApproval: verdict === 'passed_with_candidate',
  };
}
