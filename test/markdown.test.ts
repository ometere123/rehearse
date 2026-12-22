import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHeading, renderMarkdown } from '../src/web/markdown.ts';

test('Markdown escapes text and allows only supported link schemes', () => {
  const html = renderMarkdown('<script>alert(1)</script> [bad](javascript:alert(1)) [good](/runs/id) [web](https://example.test/path)');
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /javascript:/);
  assert.match(html, /<a href="\/runs\/id">good<\/a>/);
  assert.match(html, /<a href="https:\/\/example\.test\/path">web<\/a>/);
});

test('Markdown renders formatting, wrapped and nested lists, and block quotes', () => {
  const html = renderMarkdown('**bold** and *italic* and `code`\n\n- first item\n  wrapped text\n  - nested item\n- second item\n\n> quoted\n> **words**');
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<code>code<\/code>/);
  assert.match(html, /<li><p>first item wrapped text<\/p>\s*<ul><li><p>nested item<\/p><\/li><\/ul><\/li>/);
  assert.match(html, /<blockquote><p>quoted <strong>words<\/strong><\/p><\/blockquote>/);
});

test('Markdown renders tables with escaped-pipe separators and fenced copyable code', () => {
  const html = renderMarkdown('| Name | Value |\n|---|---|\n| one | left \\| right |\n\n```sql\nselect <value>;\n```');
  assert.match(html, /<th scope="col">Name<\/th>/);
  assert.match(html, /left \| right/);
  assert.match(html, /class="docs-copy">Copy<\/button>/);
  assert.match(html, /select &lt;value&gt;;/);
});

test('diagram names are confined to lowercase names and known SVGs are inlined', () => {
  const valid = renderMarkdown('![Restore flow](diagram:flow)');
  assert.match(valid, /<figure class="docs-figure">/);
  assert.match(valid, /<svg /);
  const invalid = renderMarkdown('![Do not read](diagram:../flow)');
  assert.doesNotMatch(invalid, /<svg /);
  assert.match(invalid, /Do not read/);
});

test('heading parsing is bounded and rendering handles long adversarial input quickly', () => {
  assert.deepEqual(parseHeading('## Title ##'), { level: 2, text: 'Title' });
  assert.equal(parseHeading('#### x'), undefined);
  assert.equal(parseHeading('##'), undefined);
  for (const input of ['['.repeat(50000), '[]('.repeat(20000), '- ' + ' '.repeat(50000), '## a' + ' '.repeat(50000) + 'b', 'a|b\n' + ' '.repeat(50000)]) {
    const start = performance.now();
    renderMarkdown(input);
    assert.ok(performance.now() - start < 1000);
  }
});

test('Markdown headings receive stable slug ids and unsupported heading levels stay text', () => {
  const html = renderMarkdown('# Hello, World!\n\n#### not a heading');
  assert.match(html, /<h1 id="hello-world">Hello, World!<\/h1>/);
  assert.match(html, /#### not a heading/);
});
