import { esc, page } from './shared.ts';

export function judgeView(runIds: string[]): string {
  const recorded = runIds.length ? runIds.map((id) => {
    const payload = esc(JSON.stringify({ runId: id }));
    return `<section class="panel"><h3>Recorded run ${esc(id)}</h3>
      <p><a href="/runs/${encodeURIComponent(id)}">Open recorded reference run</a></p>
      <button data-action="verify" data-endpoint="/api/judge/verify" data-payload="${payload}">Verify this evidence</button>
      <button data-action="verify" data-endpoint="/api/judge/tamper" data-payload="${payload}">
        Tamper a copy and verify again</button></section>`;
  }).join('') : '<p>No recorded reference run is available. No example has been fabricated.</p>';
  const buttons = ['S0', 'S1', 'S2', 'S3'].map((scenario) =>
    `<button data-action="run" data-endpoint="/api/judge/run"
      data-payload="${esc(JSON.stringify({ scenario, seed: 1 }))}">Run ${scenario} sandbox rehearsal</button>`).join('');
  const content = `<section><h2>Recorded reference runs</h2>${recorded}</section>
    <section class="panel"><h2>Fresh sandbox rehearsal</h2>
    <p>Local deterministic fixtures only; no paid calls. Two concurrent runs maximum, five seconds between
    judge starts. Temporary inputs are removed. S3 interrupts a child after an effect and resumes it;
    its operation ledger is shown on the run page.</p><div class="actions">${buttons}</div>
    <p role="status" aria-live="polite" data-live-status>Ready. No result is claimed until observed.</p></section>`;
  return page('Evidence judge', 'LOCAL DETERMINISTIC TEST · synthetic workloads', content, true, '/judge');
}
