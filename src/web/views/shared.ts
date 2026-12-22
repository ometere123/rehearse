import { redact } from '../../evidence/redact.ts';

export function esc(value: unknown): string {
  return redact(String(value ?? '')).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
}
export function json(value: unknown): string { return JSON.stringify(value, null, 2); }
export function tagStatus(value: unknown): string {
  const status = String(value ?? 'unknown').toLowerCase();
  const normalized = status === 'pass' ? 'passed' : status === 'fail' ? 'failed' : status;
  const known = ['passed', 'failed', 'blocked', 'unknown', 'running', 'skipped'].includes(normalized) ? normalized : 'unknown';
  const mark = known === 'passed' ? '✓' : known === 'failed' ? '×' : known === 'blocked' ? '!' : known === 'running' ? '◷' : known === 'skipped' ? '–' : '?';
  return `<span class="status ${known === 'skipped' ? 'unknown' : known}">${mark} ${esc(value)}</span>`;
}
export function page(title: string, source: string, content: string, script = false, pathname = '/'): string {
  const links = [['/', 'Overview'], ['/workspace', 'Workspace'], ['/runs', 'Runs'], ['/judge', 'Judge'], ['/docs', 'Docs']];
  const nav = links.map(([href, label]) => `<a href="${href}"${pathname === href || (href === '/runs' && pathname.startsWith('/runs/')) ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const isDetail = /^\/(runs|reports)\/[^/]+/.test(pathname);
  const crumbs = isDetail ? `<p class="muted"><a href="/runs">Runs</a> / ${esc(title)}</p>` : '';
  const scripts = script ? '<script src="/app.js" defer></script><script src="/timeline.js" defer></script><script src="/preview.js" defer></script>' : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#245f9e"><title>${esc(title)} · REHEARSE</title><link rel="stylesheet" href="/style.css"></head><body><a class="skip" href="#main">Skip to content</a><header><div class="headrow"><a class="brand" href="/" aria-label="REHEARSE overview"><svg class="mark" viewBox="0 0 32 32" role="img" aria-label="REHEARSE mark"><path d="M7 8a12 12 0 1 1-1 14" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="M4 7h7v7" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="M16 8v8l6 4" fill="none" stroke="currentColor" stroke-width="2"/></svg><span>REHEARSE</span></a><span class="identity">Recovery rehearsal engineering</span></div><nav aria-label="Main navigation">${nav}</nav><p class="muted">${esc(source)} · Synthetic reference workloads only</p></header><main id="main">${crumbs}<h1>${esc(title)}</h1>${content}</main><footer class="muted">REHEARSE · synthetic data · unknown evidence is not success</footer>${scripts}</body></html>`;
}
export function htmlError(status: number, title: string, message: string, pathname = '/'): string {
  const code = status === 404 ? '404' : status === 401 ? '401' : String(status);
  return page(`${code} · ${title}`, 'REQUEST STATE', `<section class="panel error" role="alert"><p>${esc(message)}</p><p>Unknown or unavailable evidence is not treated as success.</p><p><a href="/">Return to overview</a></p></section>`, false, pathname);
}
export function emptyState(title: string, detail: string): string {
  return `<section class="panel"><h2>${esc(title)}</h2><p>${esc(detail)}</p></section>`;
}
export function table(headers: string[], rows: string[][]): string {
  if (!rows.length) return emptyState('No matching records', 'Change the filters or search terms, or check again after a run is recorded.');
  return `<div class="table-wrap"><table><thead><tr>${headers.map((item) => `<th scope="col">${esc(item)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell, index) => `<td data-label="${esc(headers[index] ?? '')}">${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
