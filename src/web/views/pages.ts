import { definitionList, esc, page, shortValue, tagStatus, table, valueMarkup } from './shared.ts';
import type { CheckResult } from '../../verify/oracle.ts';
import type { ReportDocument } from '../../report/report.ts';

export interface HomeStory {
  runId: string; restore: string; runStatus: string; health: string; failingChecks: string[];
  removedLines: string[]; addedLines: string[]; changedLinesMore?: number; replay: string; sonar: string; approval: string;
}
export interface HomeFigures { shiftCycles: number | 'unknown'; duplicateEffects: number | 'unknown' | '—'; verifiedBundles: number }
export interface RunRow { id: string; status: string; scenario: string; source: string; updated: string }
export interface RunFilter { status: string; scenario: string; source: string; search: string; page: number; pages: number; rows: RunRow[]; total: number; shiftHref?: string }

function storyMarkup(story?: HomeStory): string {
  if (!story) return '<p>No verified recorded S1 bundle is available. No run story is invented.</p>';
  const diff = story.removedLines.length || story.addedLines.length
    ? `<div class="story-diff">${story.removedLines.map((line) => `<code class="diff-removed">− ${esc(line)}</code>`).join('')}${story.addedLines.map((line) => `<code class="diff-added">+ ${esc(line)}</code>`).join('')}${story.changedLinesMore ? `<span>+${story.changedLinesMore} more changed lines in this patch</span>` : ''}</div>`
    : '<p>Patch lines unavailable in this recorded bundle.</p>';
  const failures = story.failingChecks.length ? story.failingChecks.map(esc).join(', ') : 'No failing checks recorded';
  return `<ol class="story-line"><li><strong>Restore and health</strong><p>${esc(story.restore)} · ${esc(story.runStatus)} · health ${esc(story.health)}</p></li>
    <li><strong>Original failing checks</strong><p>${failures}</p></li>
    <li><strong>Changed SQL from the patch</strong>${diff}</li>
    <li><strong>Replay</strong><p>${esc(story.replay)}</p></li>
    <li><strong>SonarQube</strong><p>${esc(story.sonar)}</p></li>
    <li><strong>Approval</strong><p>${esc(story.approval)}</p></li></ol>
    <p><a href="/runs/${encodeURIComponent(story.runId)}">Open this verified recorded run</a></p>`;
}

export function homeView(story: HomeStory | undefined, figures: HomeFigures, shiftHref?: string): string {
  const repairHref = story ? `/runs/${encodeURIComponent(story.runId)}` : '/judge';
  const content = `<section class="home-hero"><div class="home-hero-copy">
    <p class="home-eyebrow">Overnight recovery crew</p><h1 class="home-title">A backup you haven't restored<br><span class="accent-line">is only a guess.</span></h1>
    <p class="home-intro">REHEARSE restores it overnight, checks business data rather than the exit code, repairs a broken recipe through Tirion behind a SonarQube gate, and survives being killed.</p>
    <div class="home-actions"><a class="button" href="${esc(repairHref)}">See a real repair →</a><a class="button button-soft" href="/judge">Run it live</a></div>
    </div><section class="panel story-card"><h2>What happened on a real run</h2>${storyMarkup(story)}</section></section>
    <section class="section figures" aria-label="Recorded evidence figures">
      <div class="figure"><strong>${esc(figures.shiftCycles)}</strong><span>shift cycles recorded</span>${shiftHref ? `<p><a href="${esc(shiftHref)}">Open shift report</a></p>` : ''}</div>
      <div class="figure"><strong>${esc(figures.duplicateEffects)}</strong><span>${figures.duplicateEffects === '—' ? 'effects repeated (audit pending)' : 'effects repeated'}</span></div>
      <div class="figure"><strong>${esc(figures.verifiedBundles)}</strong><span>recorded bundles that verify</span></div>
    </section>
    <section class="section"><h2>Four situations it rehearses</h2><div class="situations">
      <div class="situation"><h3>S0 · Baseline restore</h3><p>Prove a known-good backup restores expected business state.</p></div>
      <div class="situation"><h3>S1 · Schema migration</h3><p>Catch broken migration recipes and validate a narrow repair.</p></div>
      <div class="situation"><h3>S2 · Invalid backup</h3><p>Refuse an unusable backup instead of claiming recovery.</p></div>
      <div class="situation"><h3>S3 · Interrupted recovery</h3><p>Resume a stopped workflow from durable checkpoints.</p></div>
    </div></section>
    <section class="section"><h2>How a night goes</h2><ol class="steps"><li>Define a synthetic scenario and recovery objectives.</li>
      <li>Restore the backup into an isolated fixture.</li><li>Execute the workflow with durable checkpoints.</li>
      <li>Check business invariants and reconcile effects.</li><li>Verify provenance and retain evidence.</li></ol></section>
    <section class="section"><h2>Why exit 0 is not proof</h2><p>A process can finish successfully while the restored business data is still wrong. The recorded S1 repair began with failed business checks; the actual failures are shown above.</p>
      ${story?.failingChecks.length ? `<p class="failure-list">${story.failingChecks.map(esc).join(' · ')}</p>` : '<p>No recorded S1 failures are available to name.</p>'}</section>
    <section class="section closing-band"><div><h2>Make recovery observable</h2><p>Explore the evidence or run the bounded local rehearsal.</p></div><div class="home-actions"><a class="button" href="${esc(repairHref)}">See a real repair →</a><a class="button button-soft" href="/judge">Run it live</a></div></section>`;
  return page('Overnight recovery crew', '', content);
}

export function workspaceView(ready: boolean, reasons: string[], preview: string, budget: string, publicMode = false): string {
  if (publicMode) return page('Workspace', 'PUBLIC WORKSPACE', '<section class="panel"><p>Live runs on this public site start from the <a href="/judge">Judge page</a>.</p></section>', true, '/workspace');
  const prerequisite = reasons.length ? `<ul>${reasons.map((reason) => `<li>${esc(reason)}</li>`).join('')}</ul>` : '<p>Live prerequisites are detected. An operator token is still required with a live request.</p>';
  let previewMarkup: string;
  try { previewMarkup = definitionList(JSON.parse(preview) as Record<string, unknown>); }
  catch { previewMarkup = `<p>${esc(preview)}</p>`; }
  return page('Workspace', 'REHEARSAL WORKSPACE', `<p>Choose a synthetic scenario and measurable recovery objectives. The server validates every submitted value and selects all fixture paths.</p><div class="grid"><section class="panel"><h2>Scenario and objectives</h2><form ${publicMode ? '' : 'data-live-form'} data-ready="${ready}"><label for="scenario">Scenario</label><select id="scenario" name="scenario"><option>S0</option><option>S1</option><option>S2</option><option>S3</option></select><label for="seed">Deterministic seed</label><input id="seed" name="seed" type="number" min="-1000000" max="1000000" value="1" required><label for="rto">RTO objective (milliseconds)</label><input id="rto" name="rtoMs" type="number" min="0" max="600000" value="60000" required><label for="rpo">RPO objective (seconds)</label><input id="rpo" name="rpoSeconds" type="number" min="0" max="600" value="600" required>${publicMode ? '<p>Public mode: live runs and operator input are disabled.</p>' : '<label for="operator">Operator token (sent only with a LIVE request)</label><input id="operator" name="operatorToken" type="password" autocomplete="off"><button type="submit" disabled>Start LIVE run</button>'}<p role="status" aria-live="polite" data-live-status></p></form></section><section class="panel"><h2>Capability and budget</h2><p>Live execution requires all prerequisites and is unavailable when any prerequisite is missing.</p>${prerequisite}<p>${esc(budget)}</p><p class="muted">Unknown spend is not represented as zero.</p></section></div><section><h2>Manifest preview</h2><p>Preview is generated and validated by the server.</p><div data-preview>${previewMarkup}</div></section><p><a href="/judge">Use the local deterministic sandbox</a></p>`, true, '/workspace');
}

export function runsView(filter: RunFilter): string {
  const query = (key: string, value: string) => `${key}=${encodeURIComponent(value)}`;
  const filterForm = `<form method="get" action="/runs" class="panel"><label for="search">Search by run id</label><input id="search" name="search" type="search" value="${esc(filter.search)}"><label for="status">Status</label><select id="status" name="status"><option value="">All statuses</option>${['passed','failed','blocked','unknown','pending','running','recorded'].map((s) => `<option value="${s}"${filter.status === s ? ' selected' : ''}>${s}</option>`).join('')}</select><label for="scenario-filter">Scenario</label><select id="scenario-filter" name="scenario"><option value="">All scenarios</option>${['S0','S1','S2','S3'].map((s) => `<option${filter.scenario === s ? ' selected' : ''}>${s}</option>`).join('')}</select><label for="source">Source</label><select id="source" name="source"><option value="">All sources</option>${['LOCAL DETERMINISTIC · sandbox fixture','LIVE · this server journal','RECORDED · live agents','UNKNOWN SOURCE'].map((s) => `<option value="${esc(s)}"${filter.source === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select><button type="submit">Apply filters</button></form>`;
  const rows = filter.rows.map((run) => [`<a href="/runs/${encodeURIComponent(run.id)}">${esc(run.id)}</a>`, tagStatus(run.status), esc(run.scenario), esc(run.source), esc(run.updated)]);
  const pageLinks = `<p>Showing ${filter.rows.length ? (filter.page - 1) * 25 + 1 : 0}–${Math.min(filter.page * 25, filter.total)} of ${filter.total}</p><nav aria-label="Run history pages">${filter.page > 1 ? `<a href="/runs?${query('page', String(filter.page - 1))}&${query('search', filter.search)}&${query('status', filter.status)}&${query('scenario', filter.scenario)}&${query('source', filter.source)}">Previous</a>` : ''} ${filter.page < filter.pages ? `<a href="/runs?${query('page', String(filter.page + 1))}&${query('search', filter.search)}&${query('status', filter.status)}&${query('scenario', filter.scenario)}&${query('source', filter.source)}">Next</a>` : ''}</nav>`;
  return page('Run history', 'LIVE JOURNAL + RECORDED EVIDENCE', `${filterForm}${table(['Run id', 'Status', 'Scenario', 'Source', 'Updated'], rows)}${pageLinks}${filter.shiftHref ? `<p><a href="${esc(filter.shiftHref)}">Open shift report</a></p>` : ''}`, false, '/runs');
}

export interface RunDetail { id: string; source: string; status: string; verdict: string; scenario: string; created: string; revision: string; stale: string; checks: CheckResult[]; nodes: Array<{ name: string; actor: string; status: string; attempts: string; duration: string; checkpoint: string }>; operations: string; events: string; live: boolean; report?: ReportDocument; headline?: string }
export function runView(run: RunDetail): string {
  const failing = run.checks.filter((check) => check.outcome !== 'pass');
  const checks = run.checks.length ? table(['Business check', 'Outcome', 'Observed'], (failing.length ? failing : run.checks).map((check) => [esc(check.checkId), tagStatus(check.outcome), valueMarkup(check.observed, 'observed')])) : '<p class="panel">Business-check results are unavailable; no pass is inferred.</p>';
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
  return page(title, run.source, `<section class="panel verdict ${esc(run.status.toLowerCase())}"><h2>Verdict</h2><p class="verdict-banner">${tagStatus(run.status)}${run.status.toLowerCase() === run.verdict.toLowerCase() ? '' : ` · ${esc(run.verdict)}`}</p>${run.headline ? `<p>${esc(run.headline)}</p>` : ''}<p>Run <code title="${esc(run.id)}">${esc(run.id.slice(0, 8))}</code> · created ${esc(run.created)} · revision ${shortValue(run.revision)}</p>${metrics}${run.stale}</section><section><h2>Business checks${failing.length ? ' · failures and unknowns first' : ''}</h2>${checks}</section><section><h2>Workflow</h2>${nodes}</section><section><h2>Operations ledger</h2>${run.operations}</section><p><a href="/runs/${encodeURIComponent(run.id)}/evidence">Evidence provenance</a> · <a href="/reports/${encodeURIComponent(run.id)}">Morning report</a></p><details><summary>Raw recorded events</summary>${polling}</details>`, run.live, `/runs/${run.id}`);
}
