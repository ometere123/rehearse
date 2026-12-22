# Remove the five super-linear regular expressions SonarQube reports (S8786)

Files: `src/web/markdown.ts` (lines 7, 8, 90, 139), `src/web/views/docs.ts` (line 26), `test/markdown.test.ts`. Read only these. Rendered output for normal Markdown must not change. Do not suppress the rule.

1. `INLINE`: the link part must not rescan: use `\[[^[\]\n]*\]\([^\s()]*\)`. Leave the other alternatives.
2. `LIST`: use `/^(\s*)([-+*]|\d+[.)])\s+(\S.*)?/`. Callers already use `item[3] ?? ''`.
3. `isTable`: call `trimStart()` on the separator line, then test `/^\|?\s*:?-{3,}/`.
4. Headings: export `parseHeading(line: string): { level: number; text: string } | undefined` from `markdown.ts`. Match only `/^(#{1,3})\s/`; take the rest of the line with `slice` and `trim()`; drop trailing `#` characters with a `while (text.endsWith('#'))` loop, then `trimEnd()`; return undefined if the text is empty. Use it in `renderBlocks`, and in `tableOfContents` in `docs.ts` for level 2 only.
5. In `test/markdown.test.ts` add one test: `parseHeading('## Title ##')` gives level 2 and `Title`; `parseHeading('#### x')` and `parseHeading('##')` give undefined; and rendering each of these takes under 1 second: `'['.repeat(50000)`, `'[]('.repeat(20000)`, `'- ' + ' '.repeat(50000)`, `'## a' + ' '.repeat(50000) + 'b'`, `'a|b\n' + ' '.repeat(50000)`.

Run `node --test test/markdown.test.ts` once and stop. Answer in two short sentences.
