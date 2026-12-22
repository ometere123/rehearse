# Morning report — e0ad6810-5712-4c8e-8e25-258ab327a6f5

**PASSED — passed_with_candidate** · synthetic reference workload
Spec hash: sha256:9b5087e15633902a108b2bb7c20b03efaa57f3fe4e30ecec8ca92aa5f2cc15cd

## Restored
reference-orders snapshot snap-f88c98435d3283d5 (scenario S1)

## Business checks
| Check | Outcome | Expected | Observed |
|---|---|---|---|
| schema_version | pass | "2" | "2" |
| row_counts | pass | {"dataDigest":"sha256:3588deaf1401e3fcada8cd6792a2844bb639359ab6f3179d964d09d8276b6edc","items":6,"latestOrderId":"order-0036","lines":36,"orders":36} | {"items":6,"lines":36,"orders":36} |
| data_digest | fail | "sha256:3588deaf1401e3fcada8cd6792a2844bb639359ab6f3179d964d09d8276b6edc" | "sha256:363a9b99d0e8e0df9c5a8e3852506d7f1949ae66694bedaf37800c3b6ddba82c" |
| order_total_invariant | fail | true | false |
| inventory_invariant | pass | true | true |
| latest_order | pass | "order-0036" | "order-0036" |
| http_health | pass | 200 | 200 |
| order_flow_idempotent | pass | {"ordersAdded":1,"stockDecrement":1} | {"ordersAdded":1,"stockDecrement":1} |
| rpo | pass | 600 | 240 |
| rto | pass | 60000 | 7555 |

## Recovery objectives (synthetic)
- RTO: 7555 ms
- RPO: 240 seconds

## Interruptions and recoveries
- None recorded.
- validate_backup: executed
- restore_snapshot: executed
- apply_recipe: executed
- start_service: executed
- order_flow: executed
- repair_candidate: executed
- quality_scan: executed

## Changes and quality gate
- Changed files: artifacts/candidate.sql
- Candidate: candidate only; not promoted
- SonarQube: passed

## Spend
- $0.001962; 5 model calls recorded

## Needs you
- Candidate needs human approval before promotion

## Narrative (agent note; not an oracle)
Morning update: Verification states are mixed: `data_digest` and `order_total_invariant` are marked fail; the other eight checks are marked pass. Replay state is `passed` for all three fixtures. Quality state is `passed`, with gate `OK`. Approval is needed. Candidate: `sha256:cb0aa2322fb2c68dfa3a8448ea250abd63860b8b51a944ba7e62909df011a005`.

## Limitations
- All workload data and measurements are synthetic. Hashes prove integrity, not independent truth.
