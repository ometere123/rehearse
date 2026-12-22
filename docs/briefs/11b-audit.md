# Task 11b — two false "unknown"s in scripts/audit-shift.mjs

Run on a real shift it reports unknown where the answer is known:
1. A readable database without an `idempotency` table (old v1 schema backup) has 0 idempotency rows.
2. A run with no committed `restore_snapshot`, no committed `order_flow` and no `sandbox/restored.db`
   (refused corrupt backup, S2) has 0 orders added and 0 rows added; the backup need not be readable.
Everything else unreadable stays unknown. Add tests for both and keep the existing ones.
Finish with `npm run lint`, `npm run typecheck`, `timeout 280 npm test` passing.
