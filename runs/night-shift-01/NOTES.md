# night-shift-01 — supervisor notes

These notes are written by the supervising coding agent while the shift runs. The shift itself is not
touched: it runs from a frozen worktree of `6b6a635`, and its logs are copied here unedited.

## Cycle 7 reports `duplicateEffects=1` — this is a counting defect, not a duplicate order

Noticed 2026-12-22 about 04:36 UTC. Run `c4970d17-44d8-42d1-a766-df45bde6175e` (S3).

Read directly from the run's databases:

| | orders | idempotency rows |
|---|---|---|
| backup | 36 | 0 |
| restored database after resume | 37 | 1 |

The operation ledger holds one `restore_snapshot` (executed) and one `order_flow` (**reconciled**).
The process was killed after the order was placed; the resumed process found it and did not place
another. The shift's counter expects an order only when the ledger output has `ok: true`, which a
reconciled output does not carry, so it counted the single legitimate order as excess.

Consequences for this run's own reports: `duplicateEffects`, and the morning report's duplicate total,
overstate by one for each S3 cycle that was reconciled this way. The same defect also shows that
`asExpected` does not take `duplicateEffects` into account. Both are fixed for later runs; this run is
left as recorded. An independent per-cycle recount is added as `audit.json` after the shift ends.

## Update, about 08:00 UTC: the defect affects every S3 cycle, not only cycle 7

A read-only run of `scripts/audit-shift.mjs` against the live shift found the same pattern in cycles
7, 15, 23, 31, 39 and 47 (all S3): the shift's counter reads 6 duplicate effects, while the ledgers and
databases show 36 restores, 36 orders and **0 duplicates** at that moment. The S2 runs have no readable
backup by design; the audit now lists them as refused when nothing was committed for them.

