import type { ReportDocument } from '../../report/report.ts';
import { esc, json, page, table, tagStatus } from './shared.ts';

function list(values: string[], empty: string): string {
  return values.length ? `<ul>${values.map((value) => `<li>${esc(value)}</li>`).join('')}</ul>` : `<p>${esc(empty)}</p>`;
}

export function reportView(report: ReportDocument, source: string): string {
  const checks = report.checks.length ? table(['Check', 'Outcome', 'Expected', 'Observed'], report.checks.map((check) => [
    esc(check.checkId), tagStatus(check.outcome), `<code class="json-value">${esc(json(check.expected))}</code>`, `<code class="json-value">${esc(json(check.observed))}</code>`,
  ])) : '<p class="error">Unknown: no checks recorded.</p>';
  const id = encodeURIComponent(report.runId);
  const body = `<section class="panel verdict"><h2>Outcome</h2><p>${esc(report.headline)}</p>
    <p>${esc(report.restored)}</p><p>Synthetic RTO: ${esc(report.rto.value)} ${esc(report.rto.units)} ·
    RPO: ${esc(report.rpo.value)} ${esc(report.rpo.units)}</p></section>
    <section><h2>Business checks</h2>${checks}</section>
    <section><h2>Interruptions and recoveries</h2>${list(report.interruptions, 'No interruptions recorded.')}
    ${list(report.recoveries, 'No committed operations recorded.')}</section>
    <section><h2>Changes and quality gate</h2>${list(report.changedFiles, 'No changed files recorded.')}
    <p>${esc(report.candidateState)} · SonarQube: ${tagStatus(report.sonar.result)}</p></section>
    <section><h2>Spend</h2><p>$${esc(report.spendUsd)} · ${esc(report.modelCalls)} model calls recorded.</p></section>
    <section><h2>Recommended actions</h2>${list(report.actions, 'No action recorded.')}</section>
    <section><h2>Agent narrative (not an oracle)</h2><p>${esc(report.narrative)}</p></section>
    <section><h2>Limitations</h2>${list(report.limitations, 'No limitations recorded.')}</section>
    <p><a href="/reports/${id}.json">Download JSON</a> · <a href="/reports/${id}.md">Download Markdown</a></p>`;
  const scenario = /scenario (S[0-3])/.exec(report.restored)?.[1] ?? 'S?';
  const names: Record<string, string> = { S0: 'Baseline restore', S1: 'Schema migration', S2: 'Invalid backup', S3: 'Interrupted recovery' };
  return page(`${scenario} · ${names[scenario] ?? 'Unknown scenario'} · ${report.runId.slice(0, 8)}`, source, body, false, `/reports/${report.runId}`);
}
