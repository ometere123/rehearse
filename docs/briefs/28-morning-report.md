# Brief 28: a morning report an on-call engineer can act on

Edit only `src/report/report.ts` and tests that assert its old wording. All text comes from fields of `ReportDocument`.
Recorded bundles hold older documents, so every new field is optional and rendering must not throw without it.

1. Optional fields on `ReportDocument` and, as inputs, on `RunReportInput` where they cannot be derived:
   `discrepancy?: { sku: string; backupUsd: number; restoredUsd: number }` (input), `resumes?: number` (count of
   `run.resumed` events), `runtimeMs?: number` (run `createdAt` to `endedAt`), `replay?: { passed: number; total: number }`
   (from the `replay` node's `checks`), `repeated?: string[]` (tools with more than one committed operation).
2. New Markdown order for `renderRunReport`. Keep the H1 line exactly as it is.
   - One bold answer to "Can this backup be recovered?", chosen by a small lookup on verdict/status:
     - `passed`: "Yes. The backup was restored and every business check passed."
     - `passed_with_candidate`: "Not yet. The backup is good, but the migration corrupted the data. A verified repair is waiting for your approval."
     - status `blocked`: "Unproven. The run stopped before the result could be trusted." and, when no `restore_snapshot`
       appears in `recoveries`, add "Nothing was restored."
     - `failed`: "No. The restored data is wrong and no repair passed every gate."
     - anything else: "Unknown. Treat this backup as unproven."
   - `## Needs you`: the actions, or "- Nothing." when the verdict is `passed`; otherwise "- Read the failure below."
   - `## What went wrong`: a bullet per failed or unknown check using plain labels from a lookup
     (`data_digest`: "The restored data differs from the backup", `order_total_invariant`: "Order totals do not add up",
     others: the id with underscores as spaces) and the word "unknown" where it applies; with a discrepancy, first
     "- **SKU-001 cost $19.99 in the backup and $0.19 after the migration.**" built from the values; "- Nothing." if none failed.
   - `## Repair` only when there is a candidate: Tirion proposed it, not promoted; replay "30 of 30 checks passed" when known;
     SonarQube result and link; "Not applied to any system."
   - `## Interruptions`: resumed count ("The run was interrupted and resumed once/N times."), or "- None."; then
     "- No operation was repeated." or the repeated tools. For older documents without `repeated`, derive it from `recoveries`.
     Keep the existing `interruptions` lines.
   - `## Time and cost`: runtime if known, model calls, dollars, RTO and RPO with units.
   - `## All checks`: the existing table, but any `sha256:` value is shortened to its first 12 hex characters.
   - `## Operations`, `## Agent note` ("Written by a model. The answers above come from recorded checks."), `## Limits`, `## Record`
     (spec hash, what was restored, status and verdict words).
3. `renderShiftReport` stays as it is. Functions ≤ 15 complexity, no nested ternaries, no new dependencies.
4. Tests: one for each of the five answers, one for an old document without the new fields, one for a repeated tool.

Run lint, typecheck and only the tests that cover the report, then stop.
