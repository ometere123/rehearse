# Task 04b — defects found by running live S1 (real Tirion CLI, real SonarQube)

1. `src/repair/tirion.ts`: `input.recipeSql` is the SQL TEXT, not a path (ENAMETOOLONG in the live
   run). Type and name stay; use it as `original`.
2. Tirion's result JSON is larger than 20 000 characters; keeping only the tail made every result
   unparsable (outcome/cost read as unknown). Keep full stdout up to 8 MB (fail if larger); only the
   stored log tails stay short.
3. `--max-model-requests` 14 (a normal repair used all 8).
4. The workspace never explains how the recipe is executed, so the agent copied from a `v1_meta`
   table that does not exist. SCHEMA.md and TASK.md must state the true contract: before the recipe
   runs, ONLY `items`, `orders`, `order_lines` are renamed to `v1_items`, `v1_orders`,
   `v1_order_lines`; empty v2 `items`, `orders`, `order_lines` exist; `meta` and `idempotency` must
   not be touched (the runner sets the schema version); the recipe runs once in one transaction and
   the `v1_*` tables are dropped afterwards. Money must be converted exactly, preserving stored
   historical values. Generate SCHEMA.md's DDL section so it matches `applyRecipe` exactly.
5. Second attempt on replay failure as well as on a failed gate (still at most TWO Tirion calls per
   run). Feedback contains only failed check ids and the recipe execution error message — never
   expected values, digests or held-out data. Keep attempt 1 artifacts.
6. `src/quality/sonar.ts`: persist the scanner cache across scans: set `SONAR_USER_HOME` to
   `<rehearse home>/sonar-cache` (the home that already holds `sonar.lock`).

Do not weaken any check. Extend tests (offline doubles) for items 1, 2, 4 and 5. Finish with
`npm run lint`, `npm run typecheck`, `timeout 250 npm test`, `npm run build` passing.
