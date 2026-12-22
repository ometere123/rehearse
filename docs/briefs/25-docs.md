# Task 25 — docs site and readable evidence

The content is already written in `docs/site/*.md` and `docs/site/diagrams/*.svg`. Do not edit it.

1. `src/web/markdown.ts`: small dependency-free Markdown renderer, everything escaped first. Support
   `#`–`###` headings (slug ids), paragraphs, `**bold**`, `*italic*`, `` `code` ``, links (only `/…`,
   `#…`, `https://…`), ordered and unordered lists with wrapped lines, block quotes, tables (with
   `\|` escapes), fenced code blocks, and `![caption](diagram:name)` which inlines
   `docs/site/diagrams/<name>.svg` (`[a-z]+` names only, `confinePath`) in a `<figure>` with a caption
   that scrolls sideways on small screens. Each code block gets a Copy button. Linear-time regexes.
2. `src/web/views/docs.ts`: `/docs` and `/docs/<page>` from a fixed ordered list: overview,
   quickstart, architecture, scenarios, safety, evidence, limits, reference. Unknown page → the
   normal 404. Layout: left sidebar grouped "Start" (overview, quickstart), "Understand"
   (architecture, scenarios, safety), "Check" (evidence, limits, reference) with `aria-current`;
   article max width about 46rem; previous/next links; "On this page" links from the `##` headings on
   screens ≥ 1200px. Under 800px the sidebar becomes a `<details>` menu above the article, code and
   tables scroll inside their own box, and the page never scrolls sideways at 360px. Keep the site's
   existing colours and fonts. Remove the old docs text.
3. Reports: render `report.md` content through the same renderer wherever it is shown as raw text.
4. No raw JSON dumps on `/judge`, `/runs/<id>`, `/runs/<id>/evidence`, `/reports/*`, `/workspace`:
   - judge verify/tamper results: one plain sentence (valid, or which files failed and why) plus a
     short list; no JSON text;
   - receipt, expected/observed values and workspace preview: definition lists or tables; hashes
     shortened with the full value in `title`;
   - raw recorded events: a table (time, event, step, actor), not JSON blocks; keep the links to
     download the original JSON files.
5. The home page `<title>` repeats "REHEARSE"; fix.
6. Tests: renderer (escaping, `javascript:` links dropped, tables, nesting edge cases, diagram names
   confined), every docs page 200 with sidebar, unknown page 404, no `<pre>` starting with `{` on the
   pages in 4. Update existing tests only where they assert the replaced markup.

`npm run lint`, `npm run typecheck`, `timeout 280 npm test` must pass. Cognitive complexity ≤ 15 per
function, no nested ternaries, no bare sort(), no new dependencies. Read only what you need.

Also, in `src/web/live.ts` and `src/web/live-client.ts`:

7. `publicLiveRunStatus` is far above the complexity limit. Split it into small named helpers (path
   guard, run row, workflow steps, operations, checks, phases, reporter note) with one shared
   terminal-status set and no nested ternaries. Behaviour stays the same. Same for the nested
   ternary in `src/web/quota.ts` and the live status handler in `src/web/server.ts`.
8. The S3 page lists restore and order counts twice; keep them once. Leave the reporter note line out
   when it is empty. Write steps as plain words (`Planner · completed · 1.2 s`), not `ms` and ids.
9. In the live summary, show `Result: blocked (backup refused)` for S2, not the internal verdict
   `unknown`. Use the run state as the result for every scenario.
