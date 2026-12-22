# Task 02 — reference service, synthetic fixtures, restore and independent verifier

Uses `src/domain/canonical.ts`. All data is synthetic. Every read/write stays inside a run-owned
sandbox directory.

## Data model
Current schema (version 2, served by service version `2.0.0`):
`items(sku TEXT PRIMARY KEY, name, unit_price_cents INTEGER, initial_stock INTEGER, on_hand INTEGER)`,
`orders(id TEXT PRIMARY KEY, created_at TEXT, customer_ref TEXT, status TEXT, total_cents INTEGER)`,
`order_lines(order_id TEXT, sku TEXT, quantity INTEGER, unit_price_cents INTEGER)`,
`idempotency(key TEXT PRIMARY KEY, order_id TEXT)`, `meta(key TEXT PRIMARY KEY, value TEXT)`
(`meta.schema_version='2'`).
Old schema (version 1, prices are REAL dollars):
`items(sku, name, price REAL, stock INTEGER, on_hand INTEGER)`,
`orders(id, created_at, customer, total REAL)`, `order_lines(order_id, sku, qty, price REAL)`, `meta`.
Business invariants: every order total equals the sum of quantity*unit price of its lines; each
item `on_hand = initial_stock - ordered quantity`; every line references an existing order and item.

## Files
- `src/reference/schema.ts`: both DDLs.
- `src/reference/fixtures.ts`: `generateFixture({ seed, scenarioId, dir, referenceClock })` —
  deterministic (seeded PRNG, no `Math.random`, no wall clock) fictional inventory and ~40 orders
  with prices including values that are inexact in binary floating point (e.g. 19.99, 0.29, 4.35,
  1.15). Writes `<dir>/backup.db` (the backup lags the source by 30–600 simulated seconds: the last
  few source orders are not in it) and returns a `RecoverySpec` plus `groundTruth` (expected canonical
  digest of the BACKED-UP data in v2 form, counts, latest order id and created_at, source latest
  created_at). Scenarios: `S0` clean (schema 2), `S1` valid OLD schema 1 backup (schema drift),
  `S2` corrupt or missing backup (odd seed: flip bytes so digest differs; even seed: delete file),
  `S3` same data as S0 (used for the interruption test).
- `src/domain/spec.ts`: `RecoverySpec` v1 and `validateSpec(value: unknown): RecoverySpec`, throwing
  `SpecError { code, field }`. Fields: specVersion=1, serviceId (only `reference-orders`), scenarioId,
  fixtureType, snapshotId (`^snap-[a-f0-9]{8,32}$`), backupDigest, schemaVersion (1|2),
  serviceVersion, referenceClock, expected {orders, lines, items, dataDigest, latestOrderId},
  objectives {rtoLimitMs, rpoLimitSeconds}, allowedOperations (subset of
  `validate_backup, restore_snapshot, start_service, order_flow, apply_recipe, cleanup`),
  deadlineMs (1000..600000), maxAttempts (1..5), policyHash (= digestJson of
  {allowedOperations, objectives, deadlineMs, maxAttempts}). Reject unknown keys, wrong types,
  NaN, path-like ids. Export `specHash(spec)`.
- `src/sandbox/paths.ts`: `resolveInside(root, ...parts)` — canonicalise, reject `..` escapes,
  absolute parts and symlinks anywhere under root (`PathError`).
- `src/recipe/policy.ts`: `checkRecipe(sql: string): { ok: boolean; reasons: string[] }` — split
  statements respecting quotes and comments; allow only statements starting with CREATE TABLE,
  CREATE INDEX, INSERT INTO, UPDATE, ALTER TABLE, DROP TABLE; forbid ATTACH, DETACH, PRAGMA, VACUUM,
  load_extension, RECURSIVE, more than 50 statements or 20 kB.
- `src/recipe/apply.ts`: `applyRecipe(dbPath, sql)`: check policy; in ONE transaction rename the v1
  tables to `v1_items, v1_orders, v1_order_lines`, create the v2 tables, run the recipe statements,
  drop the `v1_*` tables, set `schema_version=2`. Any error rolls back and returns
  `{ ok: false, exitStatus: 1, error }`.
- `fixtures/recipes/orders-v1-to-v2.defective.sql`: the historical restore recipe shipped with the
  reference service. It INSERTs from the `v1_*` tables and contains a realistic defect: it converts
  dollars to cents with `CAST(price AS INTEGER)` (drops cents). Executes without error.
- `src/reference/restore.ts`: `validateBackup(backupPath, expectedDigest)` (missing/corrupt ->
  typed refusal before any effect) and `restoreSnapshot({ backupPath, expectedDigest, targetDir })`
  which copies to `targetDir/restored.db` via temp file + atomic rename, never touching the source,
  and is idempotent (same digest already present -> `{ reused: true }`, different content ->
  error). Export `inspectRestore(targetDir)` for reconciliation.
- `src/reference/service.ts`: `startService(dbPath, { port: 0 })` — `node:http` server:
  `GET /health` (200 when the DB opens and meta is readable — deliberately shallow),
  `GET /inventory`, `GET /orders`, `GET /orders/:id`, `POST /orders` `{ sku, quantity }` with
  required `Idempotency-Key` header (same key returns the original order, never a second mutation).
  Bound bodies to 4 kB, localhost only. Returns `{ url, close() }`.
- `src/verify/oracle.ts`: `ORACLE_VERSION`, and
  `verifyRestore({ spec, dbPath, serviceUrl?, outageStartedAt, now }) : Promise<CheckResult[]>`.
  CheckResult: `{ checkId, oracleVersion, expected, observed, units, outcome: 'pass'|'fail'|'unknown',
  artifactRefs: string[] }`. Checks: http_health; schema_version; row_counts; data_digest
  (canonical, order-independent digest over v2 business data in the backup, excluding orders created
  by the verification order flow itself); order_total_invariant; inventory_invariant;
  latest_order; order_flow_idempotent (POST twice with one key → one order, stock decremented once;
  run it on a COPY of the restored DB so verification does not mutate evidence); rpo (reference
  latest created_at minus restored latest, seconds, vs limit); rto (now - outageStartedAt ms vs
  limit). If something cannot be computed independently the outcome is `unknown`, never pass/0.
  `deriveVerdict(checks): 'passed'|'failed'|'unknown'` — passed only if every required check passes.
  A passing /health alone must never yield `passed`.

## Tests
`test/spec.test.ts`, `test/reference.test.ts`, `test/verify.test.ts`: S0 passes end to end; S1 with
the defective recipe applies with exit 0 and healthy /health but data_digest/invariants FAIL; a
correct recipe (`ROUND(price*100)`) written inside the test passes on several seeds; S2 refused
before restore (no restored.db created); reordering rows does not change the verdict; path and
policy rejections; idempotent restore and order flow.

Finish with `npm run lint`, `npm run typecheck`, `npm test` all passing.
