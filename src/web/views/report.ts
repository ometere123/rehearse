import type { ReportDocument } from '../../report/report.ts';
import { renderRunReport } from '../../report/report.ts';
import { renderMarkdown } from '../markdown.ts';
import { page } from './shared.ts';

export function reportView(report: ReportDocument, source: string): string {
  const id = encodeURIComponent(report.runId);
  const markdown = renderRunReport(report).markdown.replace(/^# Morning report[^\n]*\n+/, '');
  const body = `<article class="report-markdown">${renderMarkdown(markdown)}</article>
    <p><a href="/runs/${id}">Open the run</a> · <a href="/runs/${id}/evidence">Check the evidence</a> ·
    <a href="/reports/${id}.json">Download JSON</a> · <a href="/reports/${id}.md">Download Markdown</a></p>`;
  const scenario = /scenario (S[0-3])/.exec(report.restored)?.[1] ?? 'S?';
  const names: Record<string, string> = { S0: 'Baseline restore', S1: 'Schema migration', S2: 'Invalid backup', S3: 'Interrupted recovery' };
  return page(`${scenario} · ${names[scenario] ?? 'Unknown scenario'} · ${report.runId.slice(0, 8)}`, source, body, false, `/reports/${report.runId}`);
}
