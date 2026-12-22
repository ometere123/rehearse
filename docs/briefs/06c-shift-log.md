# Task 06c — three small accuracy fixes found in a live shift rehearsal

`src/shift/shift.ts` (+ its test) and the shift options in `src/cli.ts`.
1. Live rehearsal logged `modelCalls=0` although money was spent: Omega provider spend rows use
   source `live` (see `providerFor` in `src/runner/run.ts`), not `omega`. Count every spend row whose
   source is not `tirion` as a model call. Add a test with spend rows of both sources.
2. An S2 cycle logged `duplicateEffects=unknown`: when no restore was committed and no restored.db
   exists there are no business effects, so report 0. Keep `unknown` for unreadable databases.
3. Add `verdict=<verdict>` to the text log line, rename `checks=` to `restoreChecks=` (it is the
   verification of the restore itself), and when a candidate was replayed add
   `candidateChecks=<passed>/<total>` from the replay fixtures.
4. `shift` must accept positive decimal `--hours` and `--interval-min` again (bounded: hours <= 48,
   interval >= 0.05); keep strict validation (finite numbers only).

Keep it minimal. Finish with `npm run lint`, `npm run typecheck`, `timeout 280 npm test`,
`npm run build` passing. Keep the SonarQube findings at zero: no unconfined paths, no bare sort().
