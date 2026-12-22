import type { CheckResult } from '../verify/oracle.ts';

import type { RecoverySpec } from '../domain/spec.ts';

export interface RepairResult {
  state: 'blocked' | 'candidate'; reason?: string; candidate?: string; patchId?: string;
  inputRevision?: string; changedPaths?: string[]; diff?: string; diffHash?: string;
  sessionId?: string; exitCode?: number | null; costUsd?: number; stdoutTail?: string; stderrTail?: string; durationMs?: number;
}
export interface ReplayResult { state: 'blocked' | 'passed' | 'failed'; reason?: string; checks?: CheckResult[]; fixtures?: Array<{ seed: number; checks: CheckResult[]; state: string }> }
export interface QualityResult {
  state: 'blocked' | 'passed' | 'failed' | 'unknown'; reason?: string; gate?: string; gateStatus?: string;
  conditions?: unknown[]; issues?: unknown[]; ceTaskId?: string; analysisId?: string;
  revision?: string; diffHash?: string; dashboardUrl?: string; checkedAt?: string;
  retryReplay?: ReplayResult; retryAttempt?: number;
}
export interface RepairPort { propose(input: { spec: RecoverySpec; checks: CheckResult[]; hypothesis: string; recipeSql: string; recipeExecutionError?: string; runDir: string; runId: string }): Promise<RepairResult> | RepairResult }
export interface QualityPort {
  replay(candidate: string, input: { spec: RecoverySpec; runDir: string; runId: string }): Promise<ReplayResult> | ReplayResult;
  quality(candidate: string, input: { runDir: string; runId: string }): Promise<QualityResult> | QualityResult;
}
export const defaultRepairPort: RepairPort = { propose: () => ({ state: 'blocked', reason: 'No repair port configured' }) };
export const defaultQualityPort: QualityPort = {
  replay: () => ({ state: 'blocked', reason: 'No replay port configured' }),
  quality: () => ({ state: 'blocked', reason: 'No quality port configured' }),
};
