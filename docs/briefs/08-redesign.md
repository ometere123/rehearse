# Task 08 — professional multipage frontend (presentation layer only)

Refine the existing `rehearse serve` UI into a finished recovery-engineering product. Keep the
runtime, CLI, journal, evidence formats, safety boundaries and every HTTP API route and response
shape unchanged. No framework, no new runtime dependency, no external assets, fonts or CDN.

## Originality
Create an original REHEARSE identity (a small inline SVG mark you design: e.g. a closed rehearsal
loop with a checkpoint notch, wordmark in system sans). Do not look at or reuse code, assets,
branding or layouts from any other project.

## Structure
Split `src/web/server.ts` (565 lines) into `server.ts` (routing, API, auth, limits),
`data.ts` (read journal and bundles), `views/` (one module per page plus shared layout/components)
and `assets.ts` (stylesheet and small progressive-enhancement scripts). Escape every dynamic value.

## Design system
Neutral slate/charcoal with one blue accent; semantic status colours only for status (passed,
failed, blocked, unknown, running) and always with a text label and a shape. CSS custom properties,
4 px spacing scale, one type scale, tabular figures for numbers, 1 px borders, no gradients, no
decorative badges, cards only where they group real content, no marketing filler and no statistics
that are not computed from data on the page. Dark theme via `prefers-color-scheme`. Consistent
header with responsive navigation (works without JS), current-page marking, breadcrumbs on detail
pages, tables that reflow on mobile, visible focus, skip link, labelled controls, `dialog` only if
needed, designed empty, loading, stale, unauthorized, unavailable and error (404, 401) states.

## Pages (distinct URLs)
1. `/` — what a restore rehearsal proves and why exit 0 is not proof; the five-step method; a real
   excerpt of the latest verified recorded run (checks table + provenance) or an honest empty state;
   entry points to workspace and judge.
2. `/workspace` — scenario cards in plain language (S0–S3), seed, RTO/RPO objectives with server-side
   validation and inline errors, manifest preview, capability panel (which prerequisites are
   present, why live is unavailable), budget visibility from the journal (spent vs cap).
3. `/runs` — history of live-journal runs AND recorded bundles with server-side filters (status,
   scenario, source) and search by run id, pagination, source column (LIVE / RECORDED REPLAY /
   LOCAL DETERMINISTIC).
4. `/runs/:id` — headline verdict and the failing checks first; then the Omega workflow as ONE row per
   node in graph order (agent or tool, plain-language name, status, attempts, duration, checkpoint
   sequence, skipped branches marked skipped), an operations ledger (intent → committed,
   executed / reconciled / replayed), recovery events (interrupted, resumed) called out, raw events
   only inside a collapsed section. Live runs keep polling.
5. `/runs/:id/evidence` — provenance (revision, spec hash, graph version, backup digest), receipt,
   manifest with per-file sha256 and download, offline verification result, business checks,
   patch diff with line highlighting, SonarQube gate result, analysis id, revision and link,
   mismatches and unknowns highlighted.
6. `/reports/:id` and `/reports/shift/:id` — readable morning report: outcome, what was checked,
   RTO/RPO with units and "synthetic", interruptions, changes, gate, spend, recommended actions,
   limitations; agent narrative clearly marked as narrative; JSON/Markdown download. Shift report:
   segments, consecutive duration, per-cycle table, false passes, duplicates, interventions.
7. `/judge` — no account: open the recorded reference runs, verify evidence server-side (show each
   check of the verification, and a "tamper a copy and verify again" button that shows rejection),
   and run bounded local sandbox rehearsals for S0, S1, S2 and an interrupted S3 (child process
   killed by the built-in fault hook, then resumed; show the ledger proving one restore, one order).
   No paid calls; concurrency and rate limits; temp directory removed afterwards.
8. `/docs` (with sub-sections or sub-pages) — install, CLI reference, HTTP API, manifest schema,
   safety model, reproducibility, limitations, sponsor tools used (Tirion, Omega, SonarQube) and
   that Claude Code supervised. Only document what exists.

## Deployment readiness
`serve` honours `PORT` and `--host`; new `--public` flag (or `REHEARSE_PUBLIC=1`) disables live runs
and operator input entirely. Recorded evidence is read from `--evidence` (default `evidence/recorded`
then `runs`). Never send any credential or environment value to the browser.

## Tests
Extend `test/web.test.ts` (every page, filters, search, 404/401, escaping, public mode refuses live,
tamper demo rejected). `scripts/browser-check.mjs`: Playwright at 1280x800 and 390x844 for every
page — screenshots to `evidence/browser/<page>-<desktop|mobile>.png`, no horizontal overflow, no
console errors, keyboard-only journey home → judge → verify → sandbox run → report, and an error
state. JSON result in `evidence/browser/result.json`.

Finish with `npm run lint`, `npm run typecheck`, `timeout 280 npm test`, `npm run build` and
`node scripts/browser-check.mjs` passing. Keep functions small and SonarQube-clean: confined paths,
no bare sort(), no duplicated blocks, no nested ternaries.
