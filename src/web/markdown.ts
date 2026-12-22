import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { confinePath } from '../sandbox/paths.ts';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '../../docs/site');
const INLINE = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]*`|\[[^[\]\n]*\]\([^\s)[]*\))/g;
const LIST = /^(\s*)([-+*]|\d+[.)])\s+(\S.*)?/;
const BLOCK = /^(#{1,3}\s|>\s?|\s*```|\s*([-+*]|\d+[.)])\s+|\|.*\|\s*$)/;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
}

function escapeText(value: string): string {
  const hashes = /(?<![0-9a-f])(?:sha256:)?[0-9a-f]{64}(?![0-9a-f])/gi;
  let output = '';
  let cursor = 0;
  for (let match = hashes.exec(value); match; match = hashes.exec(value)) {
    const full = match[0];
    output += escapeHtml(value.slice(cursor, match.index));
    output += `<code title="${escapeHtml(full)}">${escapeHtml(`${full.slice(0, 15)}…${full.slice(-12)}`)}</code>`;
    cursor = match.index + full.length;
  }
  return output + escapeHtml(value.slice(cursor));
}

function safeHref(value: string): string | undefined {
  if (value.startsWith('/') && !value.startsWith('//') && !value.includes(String.fromCharCode(92))) return value;
  if (value.startsWith('#')) return value;
  if (!value.startsWith('https://')) return undefined;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? value : undefined;
  } catch { return undefined; }
}

function inline(source: string): string {
  let output = '';
  let cursor = 0;
  INLINE.lastIndex = 0;
  for (let match = INLINE.exec(source); match; match = INLINE.exec(source)) {
    output += escapeText(source.slice(cursor, match.index));
    const token = match[0];
    if (token.startsWith('**')) output += `<strong>${escapeHtml(token.slice(2, -2))}</strong>`;
    else if (token.startsWith('*')) output += `<em>${escapeHtml(token.slice(1, -1))}</em>`;
    else if (token.startsWith('`')) output += `<code>${escapeHtml(token.slice(1, -1))}</code>`;
    else output += inlineLink(token);
    cursor = match.index + token.length;
  }
  return output + escapeText(source.slice(cursor));
}

function inlineLink(token: string): string {
  const match = /^\[([^\]]*)\]\(([^)]*)\)$/.exec(token);
  if (!match) return escapeHtml(token);
  const href = safeHref(match[2] ?? '');
  return href ? `<a href="${escapeHtml(href)}">${escapeHtml(match[1] ?? '')}</a>` : escapeHtml(match[1] ?? '');
}

function diagram(caption: string, name: string): string {
  if (!/^[a-z]+$/.test(name)) return `<p>${inline(caption)}</p>`;
  try {
    const path = confinePath(join(SITE, 'diagrams', `${name}.svg`), 'documentation diagram');
    const image = readFileSync(path, 'utf8');
    return `<figure class="docs-figure"><div class="docs-diagram">${image}</div><figcaption>${inline(caption)}</figcaption></figure>`;
  } catch { return `<p>${inline(caption)}</p>`; }
}

export function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-');
}

function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? '';
    if (char === '\\' && line[index + 1] === '|') { cell += '|'; index += 1; }
    else if (char === '|') { cells.push(cell.trim()); cell = ''; }
    else cell += char;
  }
  cells.push(cell.trim());
  if (cells[0] === '') cells.shift();
  if (cells.at(-1) === '') cells.pop();
  return cells;
}

function isTable(lines: string[], index: number): boolean {
  return (lines[index] ?? '').includes('|') && /^\|?\s*:?-{3,}/.test((lines[index + 1] ?? '').trimStart());
}

function renderTable(lines: string[], start: number): { html: string; next: number } {
  const headers = splitRow(lines[start] ?? '');
  const rows: string[][] = [];
  let next = start + 2;
  while (next < lines.length && (lines[next] ?? '').includes('|')) rows.push(splitRow(lines[next++] ?? ''));
  const heading = headers.map((cell) => `<th scope="col">${inline(cell)}</th>`).join('');
  const body = rows.map((row) => `<tr>${headers.map((header, column) => `<td data-label="${escapeHtml(header)}">${inline(row[column] ?? '')}</td>`).join('')}</tr>`).join('');
  return { html: `<div class="docs-table"><table><thead><tr>${heading}</tr></thead><tbody>${body}</tbody></table></div>`, next };
}

function listBlock(lines: string[], start: number, first: RegExpExecArray): { html: string; next: number } {
  const baseIndent = (first[1] ?? '').length;
  const ordered = /^\d/.test(first[2] ?? '');
  const tag = ordered ? 'ol' : 'ul';
  const items: string[] = [];
  let index = start;
  while (index < lines.length) {
    const item = LIST.exec(lines[index] ?? '');
    if (!item || (item[1] ?? '').length !== baseIndent || /^\d/.test(item[2] ?? '') !== ordered) break;
    const contents = [item[3] ?? ''];
    index += 1;
    while (index < lines.length) {
      const line = lines[index] ?? '';
      const nextItem = LIST.exec(line);
      if (nextItem && (nextItem[1] ?? '').length === baseIndent) break;
      if (!line.trim()) { index += 1; break; }
      if (nextItem && (nextItem[1] ?? '').length > baseIndent) contents.push(line.slice(baseIndent + 2));
      else if (BLOCK.test(line) && !(nextItem && (nextItem[1] ?? '').length > baseIndent)) break;
      else contents.push(line.trimStart());
      index += 1;
    }
    items.push(`<li>${renderBlocks(contents)}</li>`);
  }
  return { html: `<${tag}>${items.join('')}</${tag}>`, next: index };
}

export function parseHeading(line: string): { level: number; text: string } | undefined {
  const match = /^(#{1,3})\s/.exec(line);
  if (!match) return undefined;
  let text = line.slice(match[0].length).trim();
  while (text.endsWith('#')) text = text.slice(0, -1);
  text = text.trimEnd();
  return text ? { level: match[1]?.length ?? 1, text } : undefined;
}

function renderBlocks(lines: string[]): string {
  const blocks: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (!line.trim()) { index += 1; continue; }
    const image = /^!\[([^\]]*)\]\(diagram:([^)]*)\)$/.exec(line);
    if (image) { blocks.push(diagram(image[1] ?? '', image[2] ?? '')); index += 1; continue; }
    const fence = /^\s*```([^\s`]*)\s*$/.exec(line);
    if (fence) { const result = codeBlock(lines, index, fence[1] ?? ''); blocks.push(result.html); index = result.next; continue; }
    const heading = parseHeading(line);
    if (heading) { blocks.push(`<h${heading.level} id="${slug(heading.text)}">${inline(heading.text)}</h${heading.level}>`); index += 1; continue; }
    if (/^>\s?/.test(line)) { const quote: string[] = []; while (index < lines.length && /^>\s?/.test(lines[index] ?? '')) quote.push((lines[index++] ?? '').replace(/^>\s?/, '')); blocks.push(`<blockquote>${renderBlocks(quote)}</blockquote>`); continue; }
    const list = LIST.exec(line);
    if (list) { const result = listBlock(lines, index, list); blocks.push(result.html); index = result.next; continue; }
    if (isTable(lines, index)) { const result = renderTable(lines, index); blocks.push(result.html); index = result.next; continue; }
    const paragraph = [line]; index += 1;
    while (index < lines.length && (lines[index] ?? '').trim() && !BLOCK.test(lines[index] ?? '') && !/^!\[/.test(lines[index] ?? '')) paragraph.push(lines[index++] ?? '');
    blocks.push(`<p>${inline(paragraph.join(' '))}</p>`);
  }
  return blocks.join('\n');
}

function codeBlock(lines: string[], start: number, language: string): { html: string; next: number } {
  const content: string[] = [];
  let index = start + 1;
  while (index < lines.length && !/^\s*```\s*$/.test(lines[index] ?? '')) content.push(lines[index++] ?? '');
  if (index < lines.length) index += 1;
  const className = language ? ` class="language-${escapeHtml(language)}"` : '';
  const label = escapeHtml(language || 'Code');
  return { html: `<div class="docs-code"><div class="docs-code-header"><span>${label}</span><button type="button" class="docs-copy">Copy</button></div><pre><code${className}>${escapeHtml(content.join('\n'))}</code></pre></div>`, next: index };
}

export function renderMarkdown(markdown: string): string {
  return renderBlocks(markdown.replace(/\r\n?/g, '\n').split('\n'));
}
