# Morning report — c4970d17-44d8-42d1-a766-df45bde6175e

**PASSED — passed** · synthetic reference workload
Spec hash: sha256:ec4618f938be243d826d333ffb66d338e85e89f169236ad207d474522a38043c

## Restored
reference-orders snapshot snap-9bcfba20b386eb7d (scenario S3)

## Business checks
| Check | Outcome | Expected | Observed |
|---|---|---|---|
| schema_version | pass | "2" | "2" |
| row_counts | pass | {"dataDigest":"sha256:5b0bbae1126a88ff78b032247a2681c8847ecdbdc50092eb30d08f598a420624","items":6,"latestOrderId":"order-0036","lines":36,"orders":36} | {"items":6,"lines":36,"orders":36} |
| data_digest | pass | "sha256:5b0bbae1126a88ff78b032247a2681c8847ecdbdc50092eb30d08f598a420624" | "sha256:5b0bbae1126a88ff78b032247a2681c8847ecdbdc50092eb30d08f598a420624" |
| order_total_invariant | pass | true | true |
| inventory_invariant | pass | true | true |
| latest_order | pass | "order-0036" | "order-0036" |
| http_health | pass | 200 | 200 |
| order_flow_idempotent | pass | {"ordersAdded":1,"stockDecrement":1} | {"ordersAdded":1,"stockDecrement":1} |
| rpo | pass | 600 | 240 |
| rto | pass | 60000 | 24878 |

## Recovery objectives (synthetic)
- RTO: 24878 ms
- RPO: 240 seconds

## Interruptions and recoveries
- None recorded.
- validate_backup: executed
- restore_snapshot: executed
- start_service: executed
- order_flow: reconciled

## Changes and quality gate
- Changed files: none
- Candidate: no candidate recorded
- SonarQube: unknown

## Spend
- $0.000444; 3 model calls recorded

## Needs you
- No action recorded.

## Narrative (agent note; not an oracle)
Morning note: Verification checks are marked pass for schema version, row counts, data digest, order total and inventory invariants, latest order, HTTP health, order-flow idempotency, RPO, and RTO. Replay and quality are marked not_run; replay fixtures are empty. Approval is not needed, and candidate ID is none.

## Limitations
- All workload data and measurements are synthetic. Hashes prove integrity, not independent truth.
- Quality gate evidence is unavailable or was not run.
