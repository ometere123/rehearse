import { digestJson } from '../domain/canonical.ts';
import { operationId as makeOperationId, type Journal } from '../journal/journal.ts';
import type { Lease } from '../journal/types.ts';
import { faultPoint } from './fault.ts';

export class BlockedError extends Error {
  constructor(message: string) { super(message); this.name = 'BlockedError'; }
}
export interface OperationContext {
  journal: Journal;
  lease: Lease;
  runDir: string;
  scenarioId: string;
  planVersion: string;
  actor?: string;
}
export type ReconcileResult<T extends object> = { state: 'done'; outputs: T; note?: string } | { state: 'not_done' } | { state: 'ambiguous'; reason: string };
export interface OperationHandlers<T extends object> {
  execute(operationId: string): Promise<T> | T;
  reconcile(operationId: string): Promise<ReconcileResult<T>> | ReconcileResult<T>;
}

export async function runOperation<T extends object>(ctx: OperationContext, step: string, handlers: OperationHandlers<T>): Promise<T> {
  const operationId = makeOperationId({ runId: ctx.lease.runId, scenarioId: ctx.scenarioId, planVersion: ctx.planVersion, logicalStep: step, target: step });
  const intent = ctx.journal.beginOperation(ctx.lease, {
    operationId, logicalStepId: step, actor: ctx.actor ?? 'recovery', tool: step, target: step,
    intentDigest: digestJson({ runId: ctx.lease.runId, scenarioId: ctx.scenarioId, planVersion: ctx.planVersion, step }),
  });
  if (intent.state === 'committed') {
    ctx.journal.appendEvent(ctx.lease, 'operation.replayed', { operationId, tool: step });
    return intent.record.outputs as T;
  }
  if (intent.state === 'pending') {
    const reconciled = await handlers.reconcile(operationId);
    if (reconciled.state === 'ambiguous') throw new BlockedError(`Operation ${step} is ambiguous: ${reconciled.reason}`);
    if (reconciled.state === 'done') {
      return ctx.journal.reconcileOperation(ctx.lease, operationId, reconciled.outputs, reconciled.note ?? 'Effect found during resume').outputs as T;
    }
  }
  try {
    const outputs = await handlers.execute(operationId);
    faultPoint(ctx.runDir, step);
    ctx.journal.commitOperation(ctx.lease, operationId, outputs);
    return outputs;
  } catch (error) {
    if (error instanceof BlockedError) throw error;
    ctx.journal.failOperation(ctx.lease, operationId, error instanceof Error ? error.message : String(error));
    throw error;
  }
}
