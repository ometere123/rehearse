# Task 23 — public "Run it live" for S0, S2, S3

Judges must be able to start a real live run from `/judge` with no password. The operator path,
custom input and S1 stay closed publicly (keep `POST /api/runs` live → 403 in public mode).

## Server (new files `src/web/live.ts`, `src/web/quota.ts`; small edits in `server.ts`)
- `POST /api/judge/live` body exactly `{"scenario":"S0"|"S2"|"S3"}` (any other key or value → 400;
  keep the existing same-origin and 4 kB checks). Seed is fixed by the server. 202 `{runId}`.
- Runs execute as child processes of `src/cli.ts`, `--mode live --home <server home> --id <uuid>`:
  `start` for S0/S2; for S3 `start` with `REHEARSE_FAULT=after-effect:restore_snapshot` (the child
  SIGKILLs itself mid-run), confirm SIGKILL and the `fault-fired` marker, then `resume <id>`.
  `src/shift/shift.ts` already has child env allow-list, spawn and resume-after-lease helpers:
  export and reuse them, do not duplicate. No Tirion, Sonar or operator token needed.
  Child timeout 4 minutes; kill children on server close.
- One live run at a time (429 "A live run is already in progress. Try again in a minute.").
- Caps, all hard: per run `$0.01` (child env `REHEARSE_BUDGET_USD`, plus `REHEARSE_BUDGET_SCOPE=run`
  so `BudgetMeter` in `src/budget/meter.ts`/`meterProvider` sums only this run's spend via
  `journal.totalSpendUsdMicros({runId})`); 25 runs and `$0.05` per UTC day; `$0.25` lifetime
  (`REHEARSE_PUBLIC_TOTAL_USD`). Before starting, reserve the per-run cap against day and lifetime;
  after, settle to the run's actual journal spend (a crash leaves the reservation counted). Each
  refusal is a 429 with a plain sentence naming the cap and when it resets.
- Counter store (`quota.ts`): if `REHEARSE_KV_URL` (`redis://[:password@]host:port`) is set, speak
  minimal RESP over `node:net` (AUTH, GET, INCRBY, EXPIRE) with a 3 s timeout; else a JSON file in
  home. If `RENDER` is set and `REHEARSE_KV_URL` is not, or the store is unreachable, refuse (503):
  fail closed. No new dependencies.
- Live is available only with `OPENAI_API_KEY`; otherwise 503 "Live runs are not switched on yet".
- `GET /api/judge/live` → availability, reason, runs used today and limit, spend today and caps, busy.
- `GET /api/judge/live/<runId>` → everything the UI shows, derived only from the journal: state,
  phases, workflow steps (node, actor, status, ms), agent calls, cost, verdict, checks passed/total,
  operation ledger counts and dispositions, reporter note. S3 phases: process 1 started; killed
  (SIGKILL) after the restore took effect; process 2 resumed from checkpoint N; finished; plus
  committed restore and order counts with "no action repeated" only if both are exactly 1. S2: say
  "No agent and no restore ran" only if there are zero agent calls and no committed restore.
- Live runs do not count toward the 50-run sandbox limit; keep only the newest 15 live run dirs.
- Logs must never contain keys.

## Pages
- `/judge`: top section "Run it live" with three buttons (S0 clean restore, S2 corrupt backup, S3
  pull the plug), one line stating the caps and today's usage, disabled with the reason when
  unavailable, and a step-by-step progress list updated every second (script file `/live.js`, DOM
  APIs only, textContent, `role="status"`), ending with a link to the run page. Recorded cards get a
  "recorded" tag; say S1 (Tirion repair) is recorded because it needs Tirion. Keep the sandbox below.
- `/workspace` in public mode: no capability list; a short neutral note "Live runs on this public
  site start from the Judge page" with a link. Elsewhere keep the form, and fix the budget line: the
  cap is always enforced (default $0.50, `REHEARSE_BUDGET_USD`); never say "not configured".
- `/` hero second button becomes "Run it live" → `/judge`.

## Tests (no network, no model)
Caps (count, daily, lifetime, per-run scope), 400/403/429/503 paths, a tiny fake RESP server for
the KV store, fail-closed, and end-to-end progress for S2 and S3 through an injectable server option
that runs the children in local mode (option only, never an env var or request field).

`npm run lint`, `npm run typecheck`, `timeout 280 npm test` must pass. Functions small (cognitive
complexity ≤ 15), no bare sort(), no nested ternaries, paths confined with `confinePath`, spawn
`process.execPath` only. Read only what you need; do not print large files.
