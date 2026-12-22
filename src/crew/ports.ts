import type { CheckResult } from '../verify/oracle.ts';

export interface RepairResult { state: 'blocked' | 'candidate'; reason?: string; candidate?: string }
export interface ReplayResult { state: 'blocked' | 'passed' | 'failed'; reason?: string; checks?: CheckResult[] }
export interface QualityResult { state: 'blocked' | 'passed' | 'failed'; reason?: string; gate?: string }
export interface RepairPort { propose(input: { spec: unknown; checks: CheckResult[]; hypothesis: string }): Promise<RepairResult> | RepairResult }
export interface QualityPort { replay(candidate: string, input: { spec: unknown }): Promise<ReplayResult> | ReplayResult; quality(candidate: string): Promise<QualityResult> | QualityResult }
export const defaultRepairPort: RepairPort = { propose: () => ({ state: 'blocked', reason: 'No repair port configured' }) };
export const defaultQualityPort: QualityPort = {
  replay: () => ({ state: 'blocked', reason: 'No replay port configured' }),
  quality: () => ({ state: 'blocked', reason: 'No quality port configured' }),
};
