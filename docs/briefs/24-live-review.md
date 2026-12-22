# Task 24 — review fixes for the public live runs

Fix these in `src/web/live.ts`, `src/web/quota.ts`, `src/web/live-client.ts`, `src/web/server.ts`,
`src/budget/meter.ts`, `src/web/views/pages.ts`. Add a focused test for each of 1–6.

1. Race: `POST /api/judge/live` checks `liveBusy`, then awaits before setting it, so two requests can
   both start. Set it synchronously before any await and clear it on every refusal path.
2. `quota.ts` `decode` throws inside the socket `data` handler (crashes the server): catch and reject.
   A socket that closes before the reply leaves the promise pending for ever: reject on `close`.
3. `reserve()` returns the UTC day it reserved on and `settle(actual, day)` adjusts that day's key, so
   a run that crosses midnight cannot make a counter negative.
4. Delete `pruneLiveRuns` and the unused `REHEARSE_PUBLIC_TOTAL_USD` line.
5. Status (`publicLiveRunStatus`) must be derived correctly:
   - each workflow step carries `process: 1 | 2` (2 = events after the `run.resumed` event), and the
     same node in both processes is two entries, in journal order;
   - the S3 resume phase names the last checkpoint seq saved BEFORE the resume (add a `checkpoint`
     lookup by comparing checkpoint `created_at` with the `run.resumed` event time);
   - "No agent and no restore ran" only when the run has finished AND no step for planner, recovery,
     diagnoser, repair_brief or reporter exists AND no restore committed;
   - `reporterNote` is the reporter result's `content` string (empty if absent), never JSON;
   - if the launch failed (server's `launchFailures`) or the process ended without a terminal journal
     status, return `state: "failed"` with a plain phase saying so, not 404 for ever.
6. `live.js`: show a short summary block when finished (verdict, checks passed/total, agent calls,
   cost as $0.000000, reporter note); for S3 group steps under "Process 1 (killed)" and "Process 2
   (resumed)" and show committed restore and order counts; show "Starting the run…" until the first
   status arrives; stop polling after 6 minutes with a plain message; refresh availability every 5 s,
   not every second, and not while a run is being polled.
7. Public `/workspace` note must read exactly: "Live runs on this public site start from the Judge
   page." with "Judge page" linking to `/judge`.
8. `BudgetMeter` error text: say "run" when run-scoped instead of "journal-wide".

`npm run lint`, `npm run typecheck`, `timeout 280 npm test` must pass. Keep functions small
(cognitive complexity ≤ 15), no nested ternaries, no bare sort(). Read only what you need.
