import type { EventRecord, OperationRecord } from '../../journal/types.ts';
import { esc, json } from './shared.ts';

function timelineState(kind: string, data: object): { label: string; marker: string } {
  const nodeId = (data as { nodeId?: unknown }).nodeId;
  if (kind === 'run.created') return { label: 'planned', marker: '□' };
  if (kind === 'run.resumed') return { label: 'resumed', marker: '↻' };
  if (kind === 'run.finished') return { label: 'terminal', marker: '■' };
  if (kind === 'run.failed' || kind === 'workflow.step.failed') return { label: 'failed', marker: '×' };
  if (kind === 'workflow.step.retrying') return { label: 'retry', marker: '↻' };
  if (kind === 'workflow.step.started' && nodeId === 'verify') return { label: 'verifying', marker: '◇' };
  if (kind === 'workflow.step.started' || kind === 'run.started') return { label: 'active', marker: '●' };
  if (kind === 'workflow.step.finished' || kind === 'workflow.checkpointed') return { label: 'checkpointed', marker: '⬡' };
  return { label: kind, marker: '◇' };
}

export function timeline(events: EventRecord[], runId?: string): string {
  const rows = events.map((event) => {
    const data = event.data as { actor?: unknown; nodeId?: unknown };
    const actor = data?.actor ?? data?.nodeId ?? 'workflow';
    const state = timelineState(event.kind, event.data);
    return `<li data-state="${esc(state.label)}" data-marker="${esc(state.marker)}">
      <strong>${esc(state.label)}</strong> · ${esc(event.kind)} · ${esc(actor)} · ${esc(event.ts)}
      <details><summary>Recorded event data</summary><pre>${esc(json(event.data))}</pre></details></li>`;
  }).join('');
  const latest = events.at(-1)?.seq ?? 0;
  const attributes = runId ? ` data-run-id="${esc(runId)}" data-after="${latest}"` : '';
  const empty = events.length ? '' : '<p class="panel">Loading or no events recorded.</p>';
  return `${empty}<ol class="timeline" aria-label="Run event timeline" data-run-events${attributes}>${rows}</ol>`;
}

export function operationLedger(operations: OperationRecord[]): string {
  if (!operations.length) return '<p>No operation ledger entries are available; this is not evidence of zero operations.</p>';
  return `<ol>${operations.map((item) => `<li data-operation-tool="${esc(item.tool)}" data-operation-status="${esc(item.status)}" data-operation-disposition="${esc(item.disposition ?? 'unknown')}">${esc(item.actor)} → ${esc(item.tool)} ·
    ${esc(item.disposition)} / ${esc(item.status)} · attempt ${esc(item.attempt)} · ${esc(item.logicalStepId)} ·
    ${esc(item.error ?? 'no error recorded')}</li>`).join('')}</ol>`;
}

export function heartbeat(active: boolean, leaseExpiresAt?: string): string {
  if (!active) return '';
  const last = leaseExpiresAt ? Date.parse(leaseExpiresAt) - 15_000 : Number.NaN;
  const message = Number.isFinite(last) && Date.now() - last <= 30000
    ? 'Run is active; journal lease heartbeat is current.' : 'STALE · heartbeat unavailable or older than 30 seconds.';
  const style = message.startsWith('STALE') ? 'error' : 'info';
  return `<p class="${style}">${esc(message)}</p>`;
}
