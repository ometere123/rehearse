# Task 03b — repair the Omega crew (supervisor review of Task 03)

The Task 03 session was cancelled at its time limit. `test/crew.test.ts` hangs. Fix exactly the
defects below, found by the supervisor by running S0, S1 and S2. Keep changes small; do not
redesign. Run tests with `timeout 120 npm test`.

## Verified Omega facts (do not re-investigate)
A tool step's output is `{ id, name, ok, content, metadata }`. Edge conditions are evaluated on
`{ output }`, so paths must be `output.content.<field>`. Fallback edges are taken only when no other
edge matched; a node with several incoming edges runs when any taken edge reaches it.

## Defects
1. **Branch paths.** All conditions use `output.<field>`; so they never match. Observed: S0 ran
   diagnose/repair/replay/quality although checks passed; S2 attempted `restore_snapshot` after the
   backup was refused (violates "block before effect"); S1 skipped `apply_recipe`.
2. **S1 is fake.** `src/ops/tools.ts` hardcodes the CORRECT migration. The shipped recipe must be
   read from `fixtures/recipes/orders-v1-to-v2.defective.sql` (override: `startRun` option
   `recipePath`, persisted as `<runDir>/recipe.sql` and reused on resume). Run it through
   `checkRecipe` first. No correct recipe may exist anywhere under `src/`.
3. **Order flow must not abort S1.** A rejected or failed order flow on restored data is evidence:
   commit the operation with `{ ok: false, status }` and add a `order_flow` check with outcome
   `fail` to the verify result. Transport errors to our own service may still throw.
4. **Services leak** (the hang). Every service started by a run must be closed in `executeRun`'s
   `finally` (close `tools.service`, whoever started it).
5. **Oracle snapshot.** Take it inside `startServiceOperation`, before the service starts, only if
   it does not exist yet — the recovery agent's tool call must not bypass it. `order_flow` must
   start the service itself if this process has none (needed after resume).
6. **Resume loses results.** `checks`, `candidate`, `replayPassed`, `qualityPassed` live in memory.
   Persist each workflow node result as a journal event `node.result {nodeId, result}` and have
   diagnose/repair/replay/quality/finalize read them from the journal. Candidate SQL goes to
   `<runDir>/artifacts/candidate.sql`.
7. `waitForExpiredLease` uses `/^(\\d+)-/` (a literal backslash). Use `/^(\d+)-/` and test that a
   dead holder is waited out and a live holder is rejected.
8. `outageStartedAt` must be the run's `createdAt` from the journal (RTO must survive resume).
9. `revision` must be `process.env.REHEARSE_REVISION`, else `git rev-parse HEAD` via `execFile` on
   `/usr/bin/git` in the source root, else `unknown`.
10. Live model handling: the planner input must state scenarioId, schemaVersion, the allowed
    operation names and the required order (apply_recipe only when schemaVersion is 1, never
    cleanup). Accept planner JSON wrapped in one code fence (no backtracking regex). A tool error
    inside the recovery agent step must not decide the run; the deterministic steps do.
11. `BudgetMeter`: do not add `reasoningTokens` to `outputTokens` (already included).

## Tests required (each must close all handles; no `process.exit`)
- S0 passed, and no diagnose/repair/replay/quality node ran.
- S1 with no repair port: `apply_recipe` committed, verify has failing `data_digest`, diagnose and
  repair ran, final status `failed` or `blocked`, never `passed`.
- S1 with fake ports whose candidate is the correct SQL (define it inside the test only) and a
  `replay` that really applies it to a fresh restore and runs `verifyRestore`: status passed,
  verdict `passed_with_candidate`. A `quality` port returning `blocked` must not pass.
- S2: blocked, and the journal holds no `restore_snapshot` operation at all.
- Crash/resume in a child process with `REHEARSE_FAULT=after-effect:order_flow`: child dies by
  SIGKILL, `resumeRun` passes, exactly one extra order exists, one committed `order_flow`.

## Done means
`npm run lint`, `npm run typecheck`, `timeout 120 npm test`, `npm run build` all pass.
