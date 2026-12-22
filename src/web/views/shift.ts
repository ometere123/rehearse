import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { definitionList, esc, page, table } from './shared.ts';

type RecordValue = Record<string, unknown>;

function readText(path: string): string | undefined {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) return undefined;
    return readFileSync(path, 'utf8');
  } catch { return undefined; }
}

function record(value: unknown): RecordValue | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;
}

function readRecord(path: string): RecordValue | undefined {
  try { return record(JSON.parse(readText(path) ?? '') as unknown); } catch { return undefined; }
}

/** A summary with an end time and no stop signal covers a shift that nobody cut short. */
function shiftState(summary: RecordValue): string {
  if (summary.stopped) return `Stopped: ${esc(summary.stopped)}`;
  if (typeof summary.endedAt !== 'string') return 'In progress';
  return `Not stopped early · recorded until ${esc(summary.endedAt.slice(0, 16).replace('T', ' '))} UTC`;
}

export function shiftView(directory: string, id: string): string | undefined {
  try {
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return undefined;
  } catch { return undefined; }
  const summary = readRecord(join(directory, 'shift-summary.json'));
  const audit = readRecord(join(directory, 'audit.json'));
  const notes = readText(join(directory, 'NOTES.md'));
  const text = readText(join(directory, 'shift.ndjson'));
  if (!summary || text === undefined) return undefined;
  let cycles: RecordValue[];
  try {
    cycles = text.split('\n').filter(Boolean).map((line) => {
      const cycle = record(JSON.parse(line) as unknown);
      if (!cycle) throw new Error('Invalid cycle');
      return cycle;
    });
  } catch { return undefined; }
  const rows = cycles.map((cycle) => [
    esc(cycle.index), esc(cycle.scenario), esc(cycle.runId), esc(cycle.status),
    esc(`${cycle.checksPassed ?? 'unknown'}/${cycle.checksTotal ?? 'unknown'}`),
    esc(cycle.duplicateEffects ?? 'unknown'),
  ]);
  const state = shiftState(summary);
  const content = `<section class="panel"><h2>Shift status</h2><p>${state}</p>
    <p>Segments: ${esc(summary.segments ?? 'unknown')} · consecutive seconds:
    ${esc(summary.consecutiveSeconds ?? 'unknown')}</p>
    <p>False passes: ${esc(summary.falsePasses ?? 'unknown')} · duplicate effects:
    ${esc(summary.duplicateCommittedEffects ?? 'unknown')} · interventions:
    ${esc(summary.humanInterventions ?? 'unknown')}</p>${audit ? `<p>Independent audit: ${esc(record(audit.totals)?.duplicates ?? 'unknown')} repeated effects across ${esc(record(audit.totals)?.ordersAdded ?? 'unknown')} orders and ${esc(record(audit.totals)?.committedRestoreSnapshots ?? 'unknown')} restores.</p>${record(audit.totals)?.duplicates !== summary.duplicateCommittedEffects ? '<p>The supervisor&#39;s counter overstates reconciled orders; the audit reads the ledgers and databases.</p>' : ''}` : '<p>The supervisor&#39;s counter is unaudited.</p>'}</section>
    <section><h2>Cycles</h2>${table(['Cycle', 'Scenario', 'Run', 'Status', 'Checks', 'Duplicates'], rows)}</section>
    ${audit ? `<section><h2>Independent audit totals</h2>${definitionList(record(audit.totals) ?? audit)}</section>` : ''}
    ${notes !== undefined ? `<section><h2>Supervisor notes</h2><pre>${esc(notes)}</pre></section>` : ''}
    <section><h2>Recorded shift summary</h2>${definitionList(summary)}</section>`;
  return page(`Shift report · ${id}`, 'RECORDED REPLAY · synthetic', content, false, `/reports/shift/${id}`);
}
