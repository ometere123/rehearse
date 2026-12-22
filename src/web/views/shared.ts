import { redact } from '../../evidence/redact.ts';

export function esc(value: unknown): string {
  const entities: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  };
  return redact(String(value ?? '')).replace(/[&<>"']/g, (char) => entities[char] ?? char);
}

export function json(value: unknown): string { return JSON.stringify(value, null, 2); }

export function valueMarkup(value: unknown, key = ''): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? 'unknown');
  if ((/(hash|digest)/i.test(key) || /^(?:sha256:)?[0-9a-f]{64}$/i.test(text)) && text.length > 32) {
    return `<code title="${esc(text)}">${esc(`${text.slice(0, 15)}…${text.slice(-12)}`)}</code>`;
  }
  return `<code class="json-value">${esc(text)}</code>`;
}

function definitionValue(value: unknown, key: string): string {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const nested = Object.entries(value as Record<string, unknown>).map(([name, entry]) => `<dt>${esc(name)}</dt><dd>${definitionValue(entry, name)}</dd>`).join('');
    return `<dl>${nested}</dl>`;
  }
  if (Array.isArray(value)) return `<ul>${value.map((entry) => `<li>${valueMarkup(entry)}</li>`).join('')}</ul>`;
  return valueMarkup(value, key);
}

export function definitionList(value: Record<string, unknown>): string {
  const items = Object.entries(value).map(([key, entry]) => `<dt>${esc(key)}</dt><dd>${definitionValue(entry, key)}</dd>`).join('');
  return `<dl class="definitions">${items}</dl>`;
}

export function shortValue(value: unknown): string {
  const text = String(value ?? 'unknown');
  if (text.length <= 32) return `<code>${esc(text)}</code>`;
  const short = `${text.slice(0, 15)}…${text.slice(-12)}`;
  return `<button type="button" class="copy-value" data-copy-value="${esc(text)}" title="${esc(text)}" ` +
    `aria-label="Copy full value"><code>${esc(short)}</code></button>`;
}

export function tagStatus(value: unknown): string {
  const status = String(value ?? 'unknown').toLowerCase();
  const aliases: Record<string, string> = { pass: 'passed', fail: 'failed', completed: 'passed', passed_with_candidate: 'passed' };
  const normalized = aliases[status] ?? status;
  const known = ['passed', 'failed', 'blocked', 'unknown', 'running', 'skipped'].includes(normalized)
    ? normalized : 'unknown';
  return `<span class="status ${known}"><svg viewBox="0 0 12 12" aria-hidden="true">` +
    `<circle cx="6" cy="6" r="4" fill="currentColor"/></svg>${esc(value)}</span>`;
}

function navigation(pathname: string): string {
  const links = [['/', 'Overview'], ['/workspace', 'Workspace'], ['/runs', 'Runs'],
    ['/judge', 'Judge'], ['/docs', 'Docs']];
  return links.map(([href, label]) => {
    const active = pathname === href || (href === '/runs' && pathname.startsWith('/runs/')) || (href === '/docs' && pathname.startsWith('/docs/'));
    return `<a href="${href}"${active ? ' aria-current="page"' : ''}>${label}</a>`;
  }).join('');
}

function mark(): string {
  return `<svg class="mark" viewBox="0 0 32 32" role="img" aria-label="REHEARSE mark">
    <path d="M7 8a12 12 0 1 1-1 14" fill="none" stroke="currentColor" stroke-width="2.5"/>
    <path d="M4 7h7v7M16 8v8l6 4" fill="none" stroke="currentColor" stroke-width="2"/>
  </svg>`;
}

export function page(title: string, source: string, content: string, script = false, pathname = '/', eyebrow = '', headingAside = ''): string {
  const isHome = pathname === '/';
  const isDetail = /^\/(runs|reports)\/[^/]+/.test(pathname);
  const crumbs = isDetail ? '<p class="breadcrumb"><a href="/runs">Runs</a> / Details</p>' : '';
  const sourceBadge = source ? `<span class="source">${esc(source)}</span>` : '';
  const heading = isHome ? '' : `<div class="page-heading">${eyebrow ? `<p class="docs-eyebrow">${esc(eyebrow)}</p>` : ''}<h1>${esc(title)}</h1>${headingAside ? `<span class="heading-aside">${esc(headingAside)}</span>` : ''}${sourceBadge}</div>`;
  const scripts = '<script src="/app.js" defer></script>' + (script
    ? '<script src="/timeline.js" defer></script><script src="/preview.js" defer></script>' : '') +
    (pathname === '/judge' ? '<script src="/live.js" defer></script>' : '') +
    (pathname.startsWith('/docs') ? '<script src="/docs.js" defer></script>' : '');
  const footer = isHome
    ? '<footer class="home-footer muted"><span>Synthetic data only · built with Tirion and Omega · supervised by Claude Code</span><span><a href="https://github.com/ometere123/rehearse">GitHub repository</a><a href="https://sonarcloud.io/dashboard?id=ometere123_rehearse">SonarQube dashboard</a></span></footer>'
    : '<footer class="muted">REHEARSE · Synthetic data only · unknown evidence is not success</footer>';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#245f9e"><title>${esc(title)} · REHEARSE</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css"></head><body><a class="skip" href="#main">Skip to content</a>
<header><div class="headrow"><a class="brand" href="/" aria-label="REHEARSE overview">
${mark()}<span>REHEARSE</span></a><nav class="desktop-nav" aria-label="Main navigation">${navigation(pathname)}</nav>
<a class="header-action" href="/judge">Open the evidence</a></div></header>
<main id="main" class="${isHome ? 'home-main' : ''}">${crumbs}${heading}${content}</main>
${footer}${scripts}</body></html>`;
}

export function htmlError(status: number, title: string, message: string, pathname = '/'): string {
  return page(`${status} · ${title}`, 'REQUEST STATE',
    `<section class="panel error" role="alert"><p>${esc(message)}</p>
    <p>Unknown or unavailable evidence is not treated as success.</p>
    <p><a href="/">Return to overview</a></p></section>`, false, pathname);
}

export function emptyState(title: string, detail: string): string {
  return `<section class="panel"><h2>${esc(title)}</h2><p>${esc(detail)}</p></section>`;
}

export function table(headers: string[], rows: string[][]): string {
  if (!rows.length) {
    return emptyState('No matching records', 'Change the filters or search again after a run is recorded.');
  }
  const head = headers.map((item) => `<th scope="col">${esc(item)}</th>`).join('');
  const body = rows.map((row) => `<tr>${row.map((cell, index) =>
    `<td data-label="${esc(headers[index] ?? '')}">${cell}</td>`).join('')}</tr>`).join('');
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
