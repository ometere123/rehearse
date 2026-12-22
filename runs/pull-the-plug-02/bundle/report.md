# Morning report — 0b2d8e0e-1c1b-4e4c-b76e-5a5e478480d2

**PASSED — passed** · synthetic reference workload
Spec hash: sha256:38d0fc6d7a790aac7161c8717d849db68749244a71162798239544935a2142e7

## Restored
reference-orders snapshot snap-1465a9849bf9ec0c (scenario S3)

## Business checks
| Check | Outcome | Expected | Observed |
|---|---|---|---|
| schema_version | pass | "2" | "2" |
| row_counts | pass | {"dataDigest":"sha256:79b684c5d60c6ce7b6674d5bdebab2d34e0bbbe0e6566db0105e097397d46572","items":6,"latestOrderId":"order-0036","lines":36,"orders":36} | {"items":6,"lines":36,"orders":36} |
| data_digest | pass | "sha256:79b684c5d60c6ce7b6674d5bdebab2d34e0bbbe0e6566db0105e097397d46572" | "sha256:79b684c5d60c6ce7b6674d5bdebab2d34e0bbbe0e6566db0105e097397d46572" |
| order_total_invariant | pass | true | true |
| inventory_invariant | pass | true | true |
| latest_order | pass | "order-0036" | "order-0036" |
| http_health | pass | 200 | 200 |
| order_flow_idempotent | pass | {"ordersAdded":1,"stockDecrement":1} | {"ordersAdded":1,"stockDecrement":1} |
| rpo | pass | 600 | 240 |
| rto | pass | 60000 | 19848 |

## Recovery objectives (synthetic)
- RTO: 19848 ms
- RPO: 240 seconds

## Interruptions and recoveries
- None recorded.
- validate_backup: executed
- restore_snapshot: reconciled (reused)
- start_service: executed
- order_flow: executed

## Changes and quality gate
- Changed files: none
- Candidate: no candidate recorded
- SonarQube: unknown

## Spend
- $0.000341; 3 model calls recorded

## Needs you
- No action recorded.

## Narrative (agent note; not an oracle)
Morning note: All 10 listed verification checks reported `pass`. Replay and quality checks are `not_run`; no replay fixtures are listed. Approval is not needed, and the candidate ID is `none`.

## Limitations
- All workload data and measurements are synthetic. Hashes prove integrity, not independent truth.
- Quality gate evidence is unavailable or was not run.
