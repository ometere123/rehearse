import type { EventRecord, OperationRecord } from '../../journal/types.ts';
import { esc } from './shared.ts';

export function timeline(events: EventRecord[], runId?: string): string {
  const rows = events.map((event) => {
    const data = event.data as { actor?: unknown; nodeId?: unknown };
    const actor = data?.actor ?? 'workflow';
    const step = data?.nodeId ?? '—';
    return `<tr><td data-label="Time">${esc(event.ts)}</td><td data-label="Event">${esc(event.kind)}</td><td data-label="Step">${esc(step)}</td><td data-label="Actor">${esc(actor)}</td></tr>`;
  }).join('');
  const latest = events.at(-1)?.seq ?? 0;
  const attributes = runId ? ` data-run-id="${esc(runId)}" data-after="${latest}"` : '';
  const empty = events.length ? '' : '<p class="panel">Loading or no events recorded.</p>';
  return `${empty}<div class="table-wrap"><table aria-label="Raw recorded events"><thead><tr><th>Time</th><th>Event</th><th>Step</th><th>Actor</th></tr></thead><tbody class="timeline" data-run-events${attributes}>${rows}</tbody></table></div>`;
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
