import { esc, json, page, shortValue, tagStatus, table } from './shared.ts';
import type { CheckResult } from '../../verify/oracle.ts';
import type { ReportDocument } from '../../report/report.ts';

export interface HomeSample {
  runId: string; verdict: string; checks: CheckResult[]; scenario: string; source: string;
  rto: ReportDocument['rto']; rpo: ReportDocument['rpo']; duplicateEffects: number | 'unknown'; shiftHref?: string;
}
export interface RunRow { id: string; status: string; scenario: string; source: string; updated: string }
export interface RunFilter { status: string; scenario: string; source: string; search: string; page: number; pages: number; rows: RunRow[]; total: number; shiftHref?: string }

export function homeView(sample?: HomeSample, shiftHref?: string): string {
  const ledger = sample ? `<p>Source: ${esc(sample.source)}</p><p>Scenario: ${esc(sample.scenario)} · Verdict: ${tagStatus(sample.verdict)}</p>
    <p>Checks: ${sample.checks.filter((check) => check.outcome === 'pass').length}/${sample.checks.length}</p>
    <p>Synthetic RTO: ${esc(sample.rto.value)} ${esc(sample.rto.units)} ·
    RPO: ${esc(sample.rpo.value)} ${esc(sample.rpo.units)}</p>
    <p>Duplicate committed restore / order effects: ${esc(sample.duplicateEffects)}</p>
    <p><a href="/runs/${encodeURIComponent(sample.runId)}">Open verified recorded run</a></p>`
    : '<p>No verified recorded run is available. No sample is invented.</p>';
  const content = `<div class="grid home-grid"><section class="hero"><p>A restore rehearsal independently checks
    business-correct state. Exit 0 only says a process ended; it does not establish correct orders, inventory or
    recovery objectives.</p><p><a href="/workspace">Configure a rehearsal</a> ·
    <a href="/judge">Verify reference evidence</a></p></section><section class="panel">
    <h2>Latest verified recorded run</h2>${ledger}${(sample?.shiftHref ?? shiftHref) ? `<p><a href="${esc(sample?.shiftHref ?? shiftHref)}">Open shift report</a></p>` : ''}</section></div>
    <section><h2>Five-step method</h2><ol class="steps"><li>Define a synthetic scenario and recovery objectives.</li>
    <li>Restore the known backup into an isolated fixture.</li><li>Execute the workflow with checkpoints.</li>
    <li>Check business invariants and reconcile operations.</li><li>Verify provenance and retain evidence.</li>
    </ol></section><p><a href="/runs">Browse run history</a></p>`;
  return page('Restore confidence from observed evidence', '', content);
}

export function workspaceView(ready: boolean, reasons: string[], preview: string, budget: string, publicMode = false): string {
  const prerequisite = reasons.length ? `<ul>${reasons.map((reason) => `<li>${esc(reason)}</li>`).join('')}</ul>` : '<p>Live prerequisites are detected. An operator token is still required with a live request.</p>';
  return page('Workspace', 'REHEARSAL WORKSPACE', `<p>Choose a synthetic scenario and measurable recovery objectives. The server validates every submitted value and selects all fixture paths.</p><div class="grid"><section class="panel"><h2>Scenario and objectives</h2><form ${publicMode ? '' : 'data-live-form'} data-ready="${ready}"><label for="scenario">Scenario</label><select id="scenario" name="scenario"><option>S0</option><option>S1</option><option>S2</option><option>S3</option></select><label for="seed">Deterministic seed</label><input id="seed" name="seed" type="number" min="-1000000" max="1000000" value="1" required><label for="rto">RTO objective (milliseconds)</label><input id="rto" name="rtoMs" type="number" min="0" max="600000" value="60000" required><label for="rpo">RPO objective (seconds)</label><input id="rpo" name="rpoSeconds" type="number" min="0" max="600" value="600" required>${publicMode ? '<p>Public mode: live runs and operator input are disabled.</p>' : '<label for="operator">Operator token (sent only with a LIVE request)</label><input id="operator" name="operatorToken" type="password" autocomplete="off"><button type="submit" disabled>Start LIVE run</button>'}<p role="status" aria-live="polite" data-live-status></p></form></section><section class="panel"><h2>Capability and budget</h2><p>Live execution requires all prerequisites and is unavailable when any prerequisite is missing.</p>${prerequisite}<p>${esc(budget)}</p><p class="muted">Unknown spend is not represented as zero.</p></section></div><section><h2>Manifest preview</h2><p>Preview is generated and validated by the server.</p><pre data-preview>${esc(preview)}</pre></section><p><a href="/judge">Use the local deterministic sandbox</a></p>`, true, '/workspace');
}

export function runsView(filter: RunFilter): string {
  const query = (key: string, value: string) => `${key}=${encodeURIComponent(value)}`;
  const filterForm = `<form method="get" action="/runs" class="panel"><label for="search">Search by run id</label><input id="search" name="search" type="search" value="${esc(filter.search)}"><label for="status">Status</label><select id="status" name="status"><option value="">All statuses</option>${['passed','failed','blocked','unknown','running','recorded'].map((s) => `<option value="${s}"${filter.status === s ? ' selected' : ''}>${s}</option>`).join('')}</select><label for="scenario-filter">Scenario</label><select id="scenario-filter" name="scenario"><option value="">All scenarios</option>${['S0','S1','S2','S3'].map((s) => `<option${filter.scenario === s ? ' selected' : ''}>${s}</option>`).join('')}</select><label for="source">Source</label><select id="source" name="source"><option value="">All sources</option>${['LOCAL DETERMINISTIC · sandbox fixture','LIVE · this server journal','UNKNOWN SOURCE'].map((s) => `<option value="${esc(s)}"${filter.source === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select><button type="submit">Apply filters</button></form>`;
  const rows = filter.rows.map((run) => [`<a href="/runs/${encodeURIComponent(run.id)}">${esc(run.id)}</a>`, tagStatus(run.status), esc(run.scenario), esc(run.source), esc(run.updated)]);
  const pageLinks = `<p>Showing ${filter.rows.length ? (filter.page - 1) * 25 + 1 : 0}–${Math.min(filter.page * 25, filter.total)} of ${filter.total}</p><nav aria-label="Run history pages">${filter.page > 1 ? `<a href="/runs?${query('page', String(filter.page - 1))}&${query('search', filter.search)}&${query('status', filter.status)}&${query('scenario', filter.scenario)}&${query('source', filter.source)}">Previous</a>` : ''} ${filter.page < filter.pages ? `<a href="/runs?${query('page', String(filter.page + 1))}&${query('search', filter.search)}&${query('status', filter.status)}&${query('scenario', filter.scenario)}&${query('source', filter.source)}">Next</a>` : ''}</nav>`;
  return page('Run history', 'LIVE JOURNAL + RECORDED EVIDENCE', `${filterForm}${table(['Run id', 'Status', 'Scenario', 'Source', 'Updated'], rows)}${pageLinks}${filter.shiftHref ? `<p><a href="${esc(filter.shiftHref)}">Open shift report</a></p>` : ''}`, false, '/runs');
}

export interface RunDetail { id: string; source: string; status: string; verdict: string; scenario: string; created: string; revision: string; stale: string; checks: CheckResult[]; nodes: Array<{ name: string; actor: string; status: string; attempts: string; duration: string; checkpoint: string }>; operations: string; events: string; live: boolean; report?: ReportDocument; headline?: string }
export function runView(run: RunDetail): string {
  const failing = run.checks.filter((check) => check.outcome !== 'pass');
  const checks = run.checks.length ? table(['Business check', 'Outcome', 'Observed'], (failing.length ? failing : run.checks).map((check) => [esc(check.checkId), tagStatus(check.outcome), `<code class="json-value">${esc(json(check.observed))}</code>`])) : '<p class="panel">Business-check results are unavailable; no pass is inferred.</p>';
  const nodes = run.nodes.length ? `<ol class="workflow-nodes">${run.nodes.map((item) => `<li><span><strong>${esc(item.name)}</strong> · ${esc(item.actor)}</span><span>${tagStatus(item.status)} · ${esc(item.attempts)} attempt(s) · ${esc(item.duration)} · Checkpoint: ${esc(item.checkpoint)}</span></li>`).join('')}</ol>` : '<p>No workflow nodes recorded.</p>';
  const polling = run.live ? `<div aria-live="polite">${run.events}</div>` : run.events;
  const names: Record<string, string> = {
    S0: 'Baseline restore', S1: 'Schema migration', S2: 'Invalid backup', S3: 'Interrupted recovery',
  };
  const title = `${run.scenario} · ${names[run.scenario] ?? 'Unknown scenario'}`;
  const passed = run.checks.filter((check) => check.outcome === 'pass').length;
  const metrics = `<p>Checks ${passed}/${run.checks.length} · RTO ${esc(run.report?.rto?.value ?? 'unknown')} ` +
    `${esc(run.report?.rto?.units ?? '')} · RPO ${esc(run.report?.rpo?.value ?? 'unknown')} ` +
    `${esc(run.report?.rpo?.units ?? '')} · Spend ${esc(run.report?.spendUsd ?? 'unknown')} USD</p>`;
  return page(title, run.source, `<section class="panel verdict"><h2>Verdict</h2><p>${tagStatus(run.status)}${run.status.toLowerCase() === run.verdict.toLowerCase() ? '' : ` · ${esc(run.verdict)}`}</p>${run.headline ? `<p>${esc(run.headline)}</p>` : ''}<p>Run <code title="${esc(run.id)}">${esc(run.id.slice(0, 8))}</code> · created ${esc(run.created)} · revision ${shortValue(run.revision)}</p>${metrics}${run.stale}</section><section><h2>Business checks${failing.length ? ' · failures and unknowns first' : ''}</h2>${checks}</section><section><h2>Workflow</h2>${nodes}</section><section><h2>Operations ledger</h2>${run.operations}</section><p><a href="/runs/${encodeURIComponent(run.id)}/evidence">Evidence provenance</a> · <a href="/reports/${encodeURIComponent(run.id)}">Morning report</a></p><details><summary>Raw recorded events</summary>${polling}</details>`, run.live, `/runs/${run.id}`);
}
