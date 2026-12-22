# Task 08b — finish the product: design quality plus the remaining pages

Specification: `docs/briefs/08-redesign.md`. Part one (shell, `/`, `/workspace`, `/runs`,
`/runs/:id`) exists but looks like an unfinished prototype. Fix that and deliver the other pages.

## Supervisor review of part one (fix all)
- Code is crammed into lines up to 3400 characters. Reformat `src/web/**` so no line exceeds 120
  characters (split CSS into readable rules, templates into small functions) and add an ESLint
  `max-len` 140 rule for `src/web/**`. `server.ts` (580 lines) must really be split: routing only,
  no HTML, no inline client scripts.
- Run pages are titled with a raw UUID; recorded runs show "Scenario unknown · created recorded"
  (read scenario, time and revision from the bundle's run/spec/report files).
- Status shows two markers ("◆ ✓ passed"): one SVG shape plus one word.
- The header prints an all-caps string under the navigation; remove it. Show the data source
  (LIVE / RECORDED REPLAY / LOCAL DETERMINISTIC) as a small labelled tag beside the page title.
- A fresh home directory is reported "unavailable or not writable": it is creatable; say so.
- Long digests and ids overflow the reading rhythm: monospace, truncated middle with full value in
  `title` and a copy-on-click enhancement.

## Visual direction (original; keep it restrained)
- Desktop >= 960px: fixed left sidebar (240px, charcoal/slate in both themes) with mark, grouped
  navigation and a footer note "Synthetic data only"; content column max 1120px. Below 960px: top bar
  with a CSS-only disclosure menu.
- Type scale 30/20/16/14/12; headings tight; body 15–16px; uppercase 12px muted labels for table
  heads and field groups only.
- Page header: breadcrumb, title, one-line description, primary action on the right.
- Real button styles (primary blue, secondary outlined), consistent form controls (full width in
  their grid cell), dense tables with row hover and right-aligned numbers.
- Home: two columns: headline + two buttons on the left; on the right a "latest verified run" ledger
  (scenario, verdict, checks n/n, RTO, RPO, duplicate effects) computed from evidence. Then the
  method as a horizontal numbered strip, then the failing-vs-passing example only if real data for a
  defective S1 candidate exists.
- Run detail: title "<scenario id> · <plain scenario name>", short run id; verdict banner with a
  4px status-coloured left border; a metrics row (checks passed, RTO, RPO, duplicate effects, spend);
  the workflow as a vertical rail with connectors, one step per node, skipped steps muted.

## Remaining pages
`/runs/:id/evidence`, `/reports/:id`, `/reports/shift/:id`, `/judge`, `/docs` as specified in 08,
including the tamper-a-copy demonstration, the interrupted S3 sandbox rehearsal and `--public` /
`REHEARSE_PUBLIC=1` mode. The shift report reads `shift-summary.json` / `shift.ndjson` under the
evidence directory and must say "in progress" when the shift has not stopped.

## Verification
Update `test/web.test.ts`. Extend `scripts/browser-check.mjs` to screenshot every page at 1280x800
and 390x844 into `evidence/browser/`, assert no horizontal overflow and no console errors, and walk
home → judge → verify → sandbox → report by keyboard. Run it and look at your screenshots' result
JSON before finishing. `npm run lint`, `npm run typecheck`, `timeout 280 npm test`, `npm run build`
must pass. Keep SonarQube clean: confined paths, no bare sort(), no duplication, no nested ternaries,
small functions. Work page by page and keep the tree passing: the session has a 25 minute limit.
