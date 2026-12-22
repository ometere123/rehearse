# Task 07 — web interface and HTTP API

`rehearse serve [--port 3000] [--home dir] [--evidence dir]` (also `npm start`; default port 3000) — `node:http` only, server-rendered
HTML with a tiny escaping template helper, one stylesheet, a few lines of progressive-enhancement
JS (timeline polling). No framework, no external assets, no CDN.

## Data
Reads live runs from the journal at `--home` (read-only) and recorded bundles from `--evidence`
(default `runs/`, including `runs/*/cycles/*`). Every page labels the mode/source prominently:
`LIVE` (this server's journal), `RECORDED REPLAY` (verified bundle, with verify result), or
`LOCAL DETERMINISTIC TEST`; data is always labelled synthetic. Never invent numbers, traction or
progress. Show loading, stale (no heartbeat > 30 s), unauthorized, unavailable, error and empty
states.

## Pages
- `/` one sentence on restore confidence; CTA "Try the reference rehearsal"; Live vs Replay clearly
  separate; scope; a sample from a real recorded report with its source (or an honest empty state).
- `/workspace` form: scenario (S0–S3), seed, RTO/RPO objectives, budget display, the generated
  manifest preview; validates server-side before launch. The LIVE run button is enabled only when
  `OPENAI_API_KEY`, `tirion` and a writable home are actually present AND the request carries the
  operator token; otherwise disabled with the reason. No arbitrary targets or paths.
- `/runs` and `/runs/:id` timeline: planned, active, checkpointed, retry, resumed, failed,
  verifying, terminal; per agent/node: actor, attempt, last heartbeat, dependency, elapsed time,
  errors, checkpoint sequence. State shown by TEXT and shape, never colour alone.
- `/runs/:id/evidence` provenance, scope, revision, input hashes, manifest, checkpoint ids, backup
  digest, check outputs, patch diff, Sonar status and link, exit codes, redacted artifacts with
  download; mismatches and unknowns highlighted.
- `/reports/:id` morning report; download JSON and Markdown.
- `/reports/shift/:id` whole-night report.
- `/judge` one-click: open the recorded reference run; "Verify this evidence" runs `verifyBundle`
  server-side; "Run a fresh sandbox rehearsal" runs local deterministic S0 or S2 (no paid calls;
  concurrency 1, rate limited, temp home); copyable CLI commands. No account needed.
- `/docs` install, manifest and CLI/HTTP schema, safety model, quickstart, architecture,
  constraints, verification.

## API
`POST /api/runs` (validated bounded fixture only; `local` mode for guests; `live` requires
`Authorization: Bearer <REHEARSE_OPERATOR_TOKEN>`), `GET /api/runs/:id`,
`GET /api/runs/:id/events?after=seq`, `GET /api/runs/:id/report`, `GET /api/runs/:id/receipt`.
Optional guest read keys: if `REHEARSE_READ_KEY` is set, reads require it; keys may carry an expiry
(`key@ISO`), expired or wrong -> 401. A read key can never write (403). Run ids must match
`^[a-z0-9-]{6,64}$`; unknown id -> 404. Body limit 4 kB, at most 2 concurrent runs, binds
127.0.0.1 unless `--host` given. Security headers: CSP `default-src 'self'`, nosniff, frame deny,
referrer no-referrer. CSRF: POST forms require same-origin (`Origin`/`Sec-Fetch-Site`).

## Design
Original neutral light theme with a dark theme via `prefers-color-scheme`; restrained system
typography; the timeline is central (not a chat window); no decorative charts or AI badges. Mobile:
collapsible details, one primary action per state, no horizontal page scroll at 360 px. Visible
focus, skip link, landmarks, labelled controls, `aria-live` for status.

## Tests
`test/web.test.ts` (start the server on port 0: every page 200 with correct labels, escaping of
hostile strings, auth/expiry/cross-run/body-limit refusals, headers) and `scripts/browser-check.mjs`
using Playwright (desktop 1280x800 and mobile 390x844): keyboard-only walk of `/` -> `/judge` ->
verify -> sandbox run; assert no horizontal overflow; save screenshots to `evidence/browser/` and a
JSON result.

Finish with `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` passing.
