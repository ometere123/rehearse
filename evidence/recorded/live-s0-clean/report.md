# Morning report — 9dbc5e6f-8e1e-4a46-b382-6a785d1c4a4e

**PASSED — passed** · synthetic reference workload
Spec hash: sha256:f30899b1b8c9abdcbf233015c6df287006df3e140ced24e9d260ffa3c5f8281d

## Restored
reference-orders snapshot snap-438f066057c6e9b2 (scenario S0)

## Business checks
| Check | Outcome | Expected | Observed |
|---|---|---|---|
| schema_version | pass | "2" | "2" |
| row_counts | pass | {"dataDigest":"sha256:8f6618328cde090e33d06f05dacf832a756a833896d12f3c0cfa89b3f8eb3138","items":6,"latestOrderId":"order-0036","lines":36,"orders":36} | {"items":6,"lines":36,"orders":36} |
| data_digest | pass | "sha256:8f6618328cde090e33d06f05dacf832a756a833896d12f3c0cfa89b3f8eb3138" | "sha256:8f6618328cde090e33d06f05dacf832a756a833896d12f3c0cfa89b3f8eb3138" |
| order_total_invariant | pass | true | true |
| inventory_invariant | pass | true | true |
| latest_order | pass | "order-0036" | "order-0036" |
| http_health | pass | 200 | 200 |
| order_flow_idempotent | pass | {"ordersAdded":1,"stockDecrement":1} | {"ordersAdded":1,"stockDecrement":1} |
| rpo | pass | 600 | 240 |
| rto | pass | 60000 | 6540 |

## Recovery objectives (synthetic)
- RTO: 6540 ms
- RPO: 240 seconds

## Interruptions and recoveries
- None recorded.
- validate_backup: executed
- restore_snapshot: executed
- start_service: executed
- order_flow: executed

## Changes and quality gate
- Changed files: none
- Candidate: no candidate recorded
- SonarQube: unknown

## Spend
- $0.000313; 3 model calls recorded

## Needs you
- No action recorded.

## Narrative (agent note; not an oracle)
Morning update: All listed verification checks reported **pass**. Replay and quality checks were **not run**. Approval needed: **no**. Candidate: **none**.

## Limitations
- All workload data and measurements are synthetic. Hashes prove integrity, not independent truth.
- Quality gate evidence is unavailable or was not run.
