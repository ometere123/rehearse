# Task sonar-04 — one SonarQube reliability finding
`scripts/audit-shift.mjs` line ~206, rule javascript:S3403: `row.duplicateEffectsInShift !== row.duplicates`
is reported as always true because the property is initialised as `null` in `auditRun` and assigned
later. Fix it honestly (no suppression, no `!=`): compare a local variable holding the shift's value,
or build the row with that value. A null or unknown value must still count as a disagreement. Change
nothing else. Run `node --test test/audit-shift.test.ts` and `npm run lint`.
