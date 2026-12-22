import type { CheckResult } from '../../verify/oracle.ts';
import { esc, page, tagStatus } from './shared.ts';

export interface JudgeBundle {
  id: string;
  scenario: string;
  scenarioName: string;
  verdict: string;
  checks: CheckResult[];
  demonstrates: string;
}

export function judgeView(bundles: JudgeBundle[], shiftHref?: string, liveAvailable = false, unavailableReason = 'Live runs are not switched on yet.', publicMode = false): string {
  const recorded = bundles.length ? bundles.map((bundle) => {
    const payload = esc(JSON.stringify({ runId: bundle.id }));
    const passes = bundle.checks.filter((check) => check.outcome === 'pass').length;
    const failingChecks = bundle.checks.filter((check) => check.outcome !== 'pass').map((check) => check.checkId);
    return `<section class="panel"><h3>${esc(bundle.scenario)} · ${esc(bundle.scenarioName)} <span class="status">recorded</span>
      <code>${esc(bundle.id.slice(0, 8))}</code></h3><p>Verdict: ${tagStatus(bundle.verdict)} ·
      Checks: ${passes}/${bundle.checks.length} passed${failingChecks.length ? ` · failing: ${esc(failingChecks.join(', '))}` : ''}</p>
      <p>Demonstrates: ${esc(bundle.demonstrates)}</p>
      <p><a href="/runs/${encodeURIComponent(bundle.id)}">Run</a> ·
      <a href="/runs/${encodeURIComponent(bundle.id)}/evidence">Evidence</a> ·
      <a href="/reports/${encodeURIComponent(bundle.id)}">Report</a></p>
      <button data-action="verify" data-endpoint="/api/judge/verify" data-payload="${payload}">Verify this evidence</button>
      <button class="button-soft" data-action="verify" data-endpoint="/api/judge/tamper" data-payload="${payload}">Tamper a copy and verify again</button>
      <p role="status" aria-live="polite" data-live-status>Not yet verified.</p></section>`;
  }).join('') : '<p>No recorded reference run is available. No example has been fabricated.</p>';
  const sandboxScenarios = publicMode ? ['S0', 'S2', 'S3'] : ['S0', 'S1', 'S2', 'S3'];
  const buttons = sandboxScenarios.map((scenario) =>
    `<button data-action="run" data-endpoint="/api/judge/run"
      data-payload="${esc(JSON.stringify({ scenario, seed: 1 }))}">Run ${scenario} sandbox rehearsal</button>`).join('');
  const shift = shiftHref ? `<p><a href="${esc(shiftHref)}">Open shift report</a></p>` : '';
  const disabled = liveAvailable ? '' : ' disabled';
  const liveButtons = [['S0', 'clean restore'], ['S2', 'corrupt backup'], ['S3', 'pull the plug']].map(([scenario, label]) =>
    `<button data-live-scenario="${scenario}"${disabled}>${scenario} ${label}</button>`).join('');
  const content = `<section class="panel" data-public-live><h2>Run it live</h2><p data-live-caps>Loading today's usage…</p><p data-live-reason${liveAvailable ? ' hidden' : ''}>${esc(unavailableReason)}</p><div class="actions">${liveButtons}</div><ol data-live-progress role="status" aria-live="polite"></ol><p data-live-result></p></section>
    <section><h2>Recorded reference runs</h2>${recorded}<p>S1 (Tirion repair) is recorded because it needs Tirion.</p></section>${shift}
    <section class="panel"><h2>Fresh sandbox rehearsal <span class="source">LOCAL DETERMINISTIC TEST · synthetic workloads</span></h2>
    <p>Local deterministic fixtures only; no paid calls. Two concurrent runs maximum, five seconds between
    judge starts. Temporary inputs are removed. S3 interrupts a child after an effect and resumes it;
    its operation ledger is shown on the run page.</p><div class="actions">${buttons}</div>
    <p role="status" aria-live="polite" data-live-status>Ready. No result is claimed until observed.</p></section>`;
  return page('Evidence judge', '', content, true, '/judge');
}
