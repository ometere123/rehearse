# Task 06b — the night shift must measure, not assume (supervisor review of Task 06)

Files: `src/shift/shift.ts`, `test/shift.test.ts` (and report rendering if needed). Small changes.

1. `falsePass` can never be true. Measure it independently of the oracle's verdict: read the run's
   `truth.json`; for a run whose verdict is plain `passed`, compute `businessDigest` of
   `artifacts/oracle.db` and compare with `truth.json`'s data digest. For `passed_with_candidate`,
   apply `artifacts/candidate.sql` to a fresh restore of the run backup and compare that digest.
   Differs, or cannot be computed, counts (`falsePass: true`, resp. `unverifiedPass: true`).
2. `duplicateEffects` is always 0 because operation ids are unique. Count business effects: orders in
   `sandbox/restored.db` minus orders in the run backup must equal 1 when `order_flow` committed with
   ok (0 otherwise); idempotency rows added must match. Report the excess; unreadable = `null`
   (shown as `unknown`), never 0.
3. `modelCalls` counts agent steps, so local mode claims model calls it never made. Count the
   journal spend rows of the run (split `omega` and `tirion` sources); local mode shows 0. Add
   `tirionSessions` and, for S1, `candidate` = accepted/rejected/none and `sonar` = state + revision.
4. Child environment allow list misses variables live cycles need behind a proxy: add
   `http_proxy https_proxy no_proxy SSL_CERT_FILE NODE_EXTRA_CA_CERTS JAVA_TOOL_OPTIONS
   SONAR_CANDIDATE_PROJECT_KEY REHEARSE_BUDGET_USD REHEARSE_ALLOWED_ROOT`. Never pass GitHub tokens.
5. Record the redacted last 500 characters of a child's stderr in `problems` whenever `asExpected` is
   false, and add `asExpected` and `candidate` to the text log line.
6. The shift journal budget is shared by all cycles: set the children's `REHEARSE_BUDGET_USD` to the
   shift budget.

Finish with `npm run lint`, `npm run typecheck`, `timeout 280 npm test`, `npm run build` passing.
