# Task 01 — durable operation journal with fencing (src/journal/)

Build the durable store REHEARSE uses to guarantee "exactly-once outcome" across crashes, using
`node:sqlite` (`DatabaseSync`) in WAL mode. This is separate from, and complements, Omega's own
checkpoints and tool journal.

## Files
- `src/domain/canonical.ts`: `canonicalJson(value: unknown): string` (object keys sorted at every
  depth, no whitespace, rejects `undefined`, functions, non-finite numbers, BigInt and cycles with a
  `TypeError`; `undefined`-valued object properties are omitted) and
  `sha256(data: string | Uint8Array): string` returning `sha256:<64 hex>`;
  `digestJson(value) = sha256(canonicalJson(value))`.
- `src/journal/schema.ts`: SQL schema and `PRAGMA` setup.
- `src/journal/journal.ts`: the API below. `src/journal/types.ts`: record types and errors.

## API (exact names)
```ts
openJournal(path: string, options?: { now?: () => Date }): Journal
class LeaseHeldError, StaleLeaseError, JournalConflictError  // extend Error, set .name

operationId(parts: { runId; scenarioId; planVersion; logicalStep; target }): string
  // digestJson of exactly these five string fields

Journal:
  createRun(input: { runId; specHash; graphVersion; mode; scenarioId; timeBudgetMs; revision }): RunRecord
     // idempotent for identical input; JournalConflictError if runId exists with different
     // specHash, graphVersion or scenarioId
  getRun(runId): RunRecord | undefined
  listRuns(): RunRecord[]                      // newest first
  acquireLease(runId, holder, ttlMs): Lease    // { runId, holder, epoch, expiresAt }
     // LeaseHeldError if an unexpired lease is held (even by the same holder name);
     // epoch increases by 1 on every successful acquire
  heartbeat(lease, ttlMs): Lease
  releaseLease(lease): void
  setRunStatus(lease, status: RunStatus, options?: { verdict?: string }): RunRecord
     // RunStatus: created|validated|running|diagnosing|patch_draft|quality_pending|verifying|
     //            interrupted|resuming|passed|failed|blocked|unknown
     // a terminal run (passed|failed|blocked|unknown) rejects further status changes
     // (JournalConflictError); terminal status sets endedAt
  appendEvent(lease, kind: string, data?: object): EventRecord   // { seq, runId, ts, kind, data }
     // seq starts at 1 per run, strictly +1, never reused
  eventsAfter(runId, afterSeq?: number, limit?: number): EventRecord[]
  beginOperation(lease, intent: { operationId; logicalStepId; actor; tool; target; intentDigest }):
     { state: 'new' | 'pending' | 'committed' | 'failed'; record: OperationRecord }
     // records intent atomically BEFORE the effect. Existing record with a different intentDigest
     // -> JournalConflictError. 'pending' means intent exists with no outcome (ambiguous; caller
     // must reconcile). 'failed' -> a new attempt is allowed: attempt count is incremented and the
     // record returns to intent state, returned as state 'new'.
  commitOperation(lease, operationId, outputs: object): OperationRecord
  reconcileOperation(lease, operationId, outputs: object, note: string): OperationRecord
     // like commit, marks disposition 'reconciled'
  failOperation(lease, operationId, error: string): OperationRecord
  listOperations(runId): OperationRecord[]     // insertion order
     // record: operationId, runId, logicalStepId, actor, tool, target, intentDigest, attempt,
     // status 'intent'|'committed'|'failed', disposition 'executed'|'reconciled'|null, outputs,
     // error, leaseEpoch, createdAt, updatedAt
  saveCheckpoint(lease, input: { checkpointId; graphVersion; data: unknown }): CheckpointRecord
     // { runId, checkpointId, seq, graphVersion, hash, data, createdAt }; hash = digestJson(data)
  latestCheckpoint(runId): CheckpointRecord | undefined   // verifies hash, JournalConflictError if corrupt
  listCheckpoints(runId): CheckpointRecord[]
  recordSpend(entry: { runId; source: string; model: string; inputTokens; outputTokens; costUsdMicros }): void
  totalSpendUsdMicros(filter?: { runId?: string }): number
  close(): void
```

## Invariants
- Every write runs inside `BEGIN IMMEDIATE ... COMMIT` (roll back on throw). Set `busy_timeout`.
- Fencing: every method taking a `lease` verifies INSIDE that same transaction that the stored
  lease has the same holder and epoch and has not expired; otherwise `StaleLeaseError`. So an old
  worker cannot commit after another worker took over.
- Two processes may open the same file concurrently.
- Timestamps are UTC ISO-8601 from the injected clock.

## Tests (`test/journal.test.ts`, `test/canonical.test.ts`)
Cover: idempotent createRun and conflicts, lease held/expired/takeover and stale-writer rejection
(use the injected clock), event sequence, operation lifecycle incl. pending-after-reopen (simulate
a crash by closing without commit and reopening), checkpoint hash verification (tamper the row),
spend totals, canonical JSON edge cases.

Finish with `npm run lint`, `npm run typecheck`, `npm test` all passing.
