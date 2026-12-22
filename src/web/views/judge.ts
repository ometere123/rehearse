import type { CheckResult } from '../../verify/oracle.ts';
import { REPAIR_UNAVAILABLE } from '../live-repair.ts';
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
  const orderedBundles = [...bundles].sort((left, right) => (left.scenario === 'S1' ? 0 : 1) - (right.scenario === 'S1' ? 0 : 1));
  const recorded = orderedBundles.length ? orderedBundles.map((bundle) => {
    const payload = esc(JSON.stringify({ runId: bundle.id }));
    const passes = bundle.checks.filter((check) => check.outcome === 'pass').length;
    const failingChecks = bundle.checks.filter((check) => check.outcome !== 'pass').map((check) => check.checkId);
    return `<section class="panel"><h3>${esc(bundle.scenario)} · ${esc(bundle.scenarioName)} <span class="source">RECORDED</span>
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
  const scenarios = [
    { id: 'S1', title: 'Wrong prices, exit 0', description: 'The migration succeeds and turns $19.99 into $0.19. Checks catch it, Tirion repairs it, SonarQube inspects the fix. About 2 minutes.' },
    { id: 'S0', title: 'Clean restore', description: 'Real agents restore the backup, check the data and write the report.' },
    { id: 'S2', title: 'Corrupt backup', description: 'One byte is wrong. Watch it get refused before any agent runs.' },
    { id: 'S3', title: 'Pull the plug', description: 'We really kill the process mid-run. A new one finishes the job.' },
  ];
  const liveCards = scenarios.map((scenario) => `<article class="live-card"><p class="live-card-id">${scenario.id}</p><h3>${scenario.title}</h3><p>${scenario.description}</p><button data-live-scenario="${scenario.id}"${disabled}>Run it live</button></article>`).join('');
  const content = `<p class="judge-intro">Real agents, real kill, no password. Pick one.</p><section class="live-showcase" data-public-live><h2>Run it live</h2><div class="live-cards">${liveCards}</div><p data-live-repair hidden>${esc(REPAIR_UNAVAILABLE)}</p><p class="live-caps" data-live-caps>Loading today's usage…</p><p data-live-reason${liveAvailable ? ' hidden' : ''}>${esc(unavailableReason)}</p><div data-live-progress role="status" aria-live="polite"></div><div data-live-result></div></section>
    <section><h2>Recorded reference runs</h2>${recorded}</section>
    <section class="panel"><h2>Fresh sandbox rehearsal <span class="source">LOCAL DETERMINISTIC TEST · synthetic workloads</span></h2>
    <p>Local deterministic fixtures only; no paid calls. Two concurrent runs maximum, five seconds between
    judge starts. Temporary inputs are removed. S3 interrupts a child after an effect and resumes it;
    its operation ledger is shown on the run page.</p><div class="actions">${buttons}</div>
    <p role="status" aria-live="polite" data-live-status>Ready. No result is claimed until observed.</p></section>${shift}`;
  return page('Judge it yourself', '', content, true, '/judge');
}
