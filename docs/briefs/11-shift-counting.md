# Task 11 — fix the duplicate-effect count and audit a finished shift

Found in a real night shift (see `runs/night-shift-01/NOTES.md`):
1. `businessEffectExcess` in `src/shift/shift.ts` expects one added order only when the ledger output
   has `ok: true`. A reconciled `order_flow` (killed after the effect) has no `ok` field, so the one
   legitimate order is counted as a duplicate. Expect one whenever `order_flow` is `committed`,
   whatever its disposition. Test executed, reconciled and genuinely duplicated cases.
2. `asExpected` must be false when `duplicateEffects` is not exactly 0 (including unknown) for any
   cycle that restored data, or when `falsePass` or `unverifiedPass` is true.
3. Add `scripts/audit-shift.mjs <shiftDir> [--out file]`: independently of the shift's own figures,
   for every `runtime/<nn>/runs/<runId>` read `backup/backup.db`, `sandbox/restored.db` and
   `runtime/<nn>/journal.db` read-only and report orders added, idempotency rows added, committed
   `restore_snapshot` / `order_flow` counts, dispositions, duplicates (added beyond committed
   order_flow), and totals; compare with `shift.ndjson` and list every disagreement. Missing or
   unreadable data is `unknown`, never 0. Exit 1 if any duplicate or unknown. Plain JavaScript (no
   type syntax), confined paths, tested with a small fixture.
Finish with `npm run lint`, `npm run typecheck`, `timeout 280 npm test` passing. Keep SonarQube clean.
