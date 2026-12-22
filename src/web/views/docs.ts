import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderMarkdown } from '../markdown.ts';
import { esc, page } from './shared.ts';

const GROUPS = [
  { label: 'Start', pages: ['overview', 'quickstart'] },
  { label: 'Understand', pages: ['architecture', 'scenarios', 'safety'] },
  { label: 'Check', pages: ['evidence', 'limits', 'reference'] },
] as const;
const TITLES: Record<string, string> = {
  overview: 'Overview', quickstart: 'Quickstart', architecture: 'Architecture', scenarios: 'Scenarios',
  safety: 'Safety', evidence: 'Evidence', limits: 'Limits', reference: 'Reference',
};
const ORDER = Object.keys(TITLES);
const DOCS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../docs/site');

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-');
}

function sidebar(selected: string): string {
  return GROUPS.map((group) => `<section><h2>${group.label}</h2><ul>${group.pages.map((name) =>
    `<li><a href="/docs/${name}"${selected === name ? ' aria-current="page"' : ''}>${TITLES[name]}</a></li>`).join('')}</ul></section>`).join('');
}

function tableOfContents(markdown: string): string {
  const headings = markdown.split('\n').flatMap((line) => {
    const match = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    return match ? [{ text: match[1] ?? '', id: slug(match[1] ?? '') }] : [];
  });
  if (!headings.length) return '';
  return `<nav class="docs-toc" aria-label="On this page"><h2>On this page</h2><ul>${headings.map((item) =>
    `<li><a href="#${esc(item.id)}">${esc(item.text)}</a></li>`).join('')}</ul></nav>`;
}

function pageLinks(selected: string): string {
  const index = ORDER.indexOf(selected);
  const previous = index > 0 ? ORDER[index - 1] : undefined;
  const next = index < ORDER.length - 1 ? ORDER[index + 1] : undefined;
  return `<nav class="docs-pager" aria-label="Documentation pages">${previous ? `<a rel="prev" href="/docs/${previous}">← ${TITLES[previous]}</a>` : '<span></span>'}${next ? `<a rel="next" href="/docs/${next}">${TITLES[next]} →</a>` : ''}</nav>`;
}

export const DOCS_CSS = `.docs-layout{display:grid;grid-template-columns:11rem minmax(0,46rem) 10rem;gap:1.5rem;align-items:start}.docs-sidebar{position:sticky;top:5rem}.docs-sidebar h2,.docs-toc h2{font-size:.85rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}.docs-sidebar ul,.docs-toc ul{list-style:none;padding:0}.docs-sidebar li,.docs-toc li{margin:.35rem 0}.docs-sidebar a[aria-current=page]{font-weight:700;color:var(--ink)}.docs-article{min-width:0;max-width:46rem;overflow-wrap:anywhere}.docs-article table{min-width:36rem}.docs-article .docs-table,.docs-article .docs-code{max-width:100%;overflow:auto}.docs-figure{margin:1.5rem 0}.docs-diagram{max-width:100%;overflow:auto}.docs-diagram svg{display:block;width:100%;height:auto;min-width:28rem}.docs-figure figcaption{overflow-x:auto;white-space:nowrap;color:var(--muted);padding:.4rem 0}.docs-copy{float:right;margin:.5rem}.docs-code pre{clear:both;white-space:pre;overflow-wrap:normal}.docs-pager{display:flex;justify-content:space-between;gap:1rem;border-top:1px solid var(--line);padding-top:1rem;margin-top:2rem}.docs-toc{position:sticky;top:5rem;font-size:.9rem}.docs-menu{display:none}@media(max-width:1199px){.docs-layout{grid-template-columns:11rem minmax(0,46rem)}.docs-toc{display:none}}@media(max-width:799px){.docs-layout{display:block;min-width:0}.docs-sidebar{position:static}.docs-sidebar-wide{display:none}.docs-menu{display:block;margin:0 0 1rem}.docs-menu summary{font-weight:700;cursor:pointer}.docs-menu[open] section{display:block}.docs-article{width:100%;min-width:0}.docs-article table{min-width:36rem}.docs-article .docs-table,.docs-article .docs-code{overflow-x:auto}.docs-diagram{overflow-x:auto}.docs-figure figcaption{max-width:100%}}`;

export const DOCS_JS = `document.addEventListener('click',async(event)=>{const button=event.target.closest('.docs-copy');if(!button)return;const code=button.parentElement.querySelector('code');try{await navigator.clipboard.writeText(code.textContent);button.textContent='Copied';setTimeout(()=>button.textContent='Copy',1200)}catch{button.textContent='Copy unavailable'}});`;

export function docsView(selected = 'overview'): string | undefined {
  const title = TITLES[selected];
  if (!title) return undefined;
  const markdown = readFileSync(join(DOCS_DIR, `${selected}.md`), 'utf8').replace(/^# [^\n]*\n+/, '');
  const sections = sidebar(selected);
  const menu = `<details class="docs-menu"><summary>Documentation menu</summary>${sections}</details>`;
  const content = `<div class="docs-layout"><nav class="docs-sidebar" aria-label="Documentation"><div class="docs-sidebar-wide">${sections}</div>${menu}</nav><article class="docs-article">${renderMarkdown(markdown)}${pageLinks(selected)}</article>${tableOfContents(markdown)}</div>`;
  return page(title, 'LOCAL DETERMINISTIC TEST · synthetic workloads', content, false, `/docs/${selected}`);
}

