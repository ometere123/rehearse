import type { VerifyResult } from '../../evidence/verify.ts';
import type { ReportDocument } from '../../report/report.ts';
import { definitionList, esc, page, shortValue, table, tagStatus, valueMarkup } from './shared.ts';

export interface EvidenceViewData {
  id: string;
  source: string;
  manifest?: Record<string, unknown>;
  receipt?: Record<string, unknown>;
  verify?: VerifyResult;
  spec?: Record<string, unknown>;
  revision?: string;
  specHash?: string;
  graphVersion?: string;
  report?: ReportDocument;
  checkpoints: unknown[];
  quality?: Record<string, unknown>;
  patch?: string;
  downloads: boolean;
}

function entries(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> =>
    entry !== null && typeof entry === 'object' && !Array.isArray(entry)) : [];
}

function manifestTable(data: EvidenceViewData): string {
  const artifacts = entries(data.manifest?.artifacts);
  if (!artifacts.length) return '<p class="error">Unknown: no artifact manifest is available.</p>';
  return table(['File', 'SHA-256', 'Bytes', 'Download'], artifacts.map((item) => {
    const path = typeof item.path === 'string' ? item.path : '';
    const href = `/runs/${encodeURIComponent(data.id)}/evidence/download?file=${encodeURIComponent(path)}`;
    return [esc(path || 'unknown'), shortValue(item.sha256), esc(item.bytes ?? 'unknown'),
      data.downloads && path ? `<a href="${href}">Download</a>` : 'Unavailable'];
  }));
}

function patchView(patch: string | undefined): string {
  if (patch === undefined) return '<p>Patch diff unavailable or not recorded.</p>';
  const lines = patch.split('\n').map((line) => {
    let kind = 'context';
    if (line.startsWith('+') && !line.startsWith('+++')) kind = 'added';
    if (line.startsWith('-') && !line.startsWith('---')) kind = 'removed';
    return `<span class="diff-${kind}">${esc(line)}</span>`;
  });
  return `<pre class="diff">${lines.join('\n')}</pre>`;
}

function qualityView(data: EvidenceViewData): string {
  const quality = data.quality ?? {};
  const link = quality.dashboardUrl ?? quality.link ?? quality.url ?? data.report?.sonar.link;
  const href = typeof link === 'string' && link.startsWith('https://')
    ? `<p><a href="${esc(link)}" rel="noreferrer">Open recorded SonarQube result</a></p>` : '';
  return `<p>State: ${tagStatus(quality.state ?? data.report?.sonar.result ?? 'unknown')}</p>
    <p>Analysis: ${shortValue(quality.analysisId)} · Revision: ${shortValue(quality.revision)}</p>${href}`;
}

export function evidenceView(data: EvidenceViewData): string {
  const verification = data.verify
    ? `<p>Bundle verification: ${tagStatus(data.verify.ok ? 'passed' : 'failed')} · verdict ${esc(data.verify.verdict)}</p>
       ${data.verify.problems.map((problem) => `<p class="error">${esc(problem)}</p>`).join('')}`
    : '<p class="error">Unknown: no exported bundle has been verified.</p>';
  const checks = data.report?.checks ?? [];
  const checkTable = checks.length ? table(['Check', 'Outcome', 'Expected', 'Observed'], checks.map((check) => [
    esc(check.checkId), tagStatus(check.outcome), valueMarkup(check.expected, 'expected'), valueMarkup(check.observed, 'observed'),
  ])) : '<p class="error">Unknown: no business checks recorded.</p>';
  const receipt = data.receipt ? definitionList(data.receipt) : '<p class="error">Receipt unavailable.</p>';
  const checkpointRows = entries(data.checkpoints).map((item) => [esc(item.seq ?? 'unknown'), shortValue(item.hash), esc(item.created_at ?? item.createdAt ?? 'unknown')]);
  const checkpointTable = checkpointRows.length ? table(['Sequence', 'SHA-256', 'Created'], checkpointRows) : '<p>No checkpoint details recorded.</p>';
  const body = `<section><h2>Provenance and scope</h2>${verification}
    <p>Revision: ${shortValue(data.manifest?.revision ?? data.revision)} · Spec hash: ${shortValue(data.manifest?.specHash ?? data.specHash)}</p>
    <p>Graph version: ${esc(data.manifest?.graphVersion ?? data.graphVersion ?? 'unknown')} ·
    Backup digest: ${shortValue(data.spec?.backupDigest)}</p></section>
    <section><h2>Receipt</h2>${receipt}</section><section><h2>Manifest</h2>${manifestTable(data)}</section>
    <section><h2>Business checks</h2>${checkTable}</section>
    <section><h2>Checkpoints</h2>${checkpointTable}</section>
    <section><h2>Patch diff</h2>${patchView(data.patch)}</section>
    <section><h2>SonarQube</h2>${qualityView(data)}</section>`;
  return page(`Evidence · ${data.id}`, data.source, body, false, `/runs/${data.id}/evidence`);
}
