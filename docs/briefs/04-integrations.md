# Task 04 — real Tirion repair port and real SonarQube quality port

Implement `RepairPort` and `QualityPort` from `src/crew/ports.ts` with the real tools, and make
`mode: 'live'` use them by default.

## `src/repair/tirion.ts`
- `createTirionRepair({ budget, model, tirionBin = 'tirion', timeoutMs = 240000 })`.
- Build an isolated workspace with `mkdtemp`: `git init`, files `recipe.sql` (copy of the current
  recipe), `SCHEMA.md` (both DDLs, up to 3 sample v1 rows per table; NEVER expected digests,
  counts or ground truth), `TASK.md` (fixed constraints written by code, the failed check ids and
  messages without expected values, and the repair agent's hypothesis inside a block marked as
  untrusted data). Commit this baseline locally in the temp repo.
- Spawn (argument array): `tirion --prompt @TASK.md --cd <ws> --build-base-model <model>
  --reasoning-effort low --access workspace --no-subagents --no-memory-auto-save
  --max-model-requests 8 --timeout <s> --format result-json`. Environment is an explicit allow list:
  PATH, OPENAI_API_KEY, NODE_USE_ENV_PROXY, HTTP(S)_PROXY, NO_PROXY, http(s)_proxy, no_proxy,
  SSL_CERT_FILE, NODE_EXTRA_CA_CERTS, plus HOME and TIRION_HOME pointing into the temp dir with a
  generated `config/user-settings.toml` (provider profile reading OPENAI_API_KEY from env, roles
  build/utility = the model, routing disabled, telemetry disabled, `session_cost_cap_usd = 0.10`).
  No SONAR or GitHub variables. Kill the process group on timeout.
- Budget: `ensureCanSpend` before spawning; record `usage.turn.estimated_usd_micros` afterwards
  (source `tirion`); unknown cost records 0.10 USD.
- Accept only if outcome completed, the only changed/new tracked-or-untracked files are
  `recipe.sql`, the recipe passes `checkRecipe`, and it differs from the input. Otherwise
  `{ state: 'blocked', reason }`.
- Result: patchId, inputRevision (sha of input recipe), changedPaths, diff, diffHash, candidate
  SQL, tirion sessionId, exit code, costUsd, redacted stdout/stderr tails, duration.

## `src/quality/sonar.ts`
- `createSonarQuality({ token, projectKey, organization, repoDir, fetch, scannerBin })`.
- `analyzeCandidate({ runId, candidateSql, diffHash })`:
  1. Create a detached `git worktree` (or local clone) of `repoDir` HEAD in a temp dir, write the
     candidate to `recipes/candidates/<runId>.sql`, commit locally with the repo's configured
     identity (never pushed, no signing). Record that commit sha.
  2. Run the official scanner (`node_modules/.bin/sonar-scanner` from `@sonar/scan`) as a
     pull-request analysis: `-Dsonar.pullrequest.key=<900000 + stable hash of runId % 90000>`,
     `-Dsonar.pullrequest.branch=candidate-<sha7>`, `-Dsonar.pullrequest.base=main`,
     `-Dsonar.scm.revision=<sha>`, `-Dsonar.sources=src,scripts,recipes`. Token only via
     `SONAR_TOKEN` env of that process.
  3. Read `.scannerwork/report-task.txt`, poll `api/ce/task?id=` until SUCCESS/FAILED/CANCELED with
     a bounded timeout, then `api/qualitygates/project_status?analysisId=` and
     `api/issues/search?componentKeys=&pullRequest=` for issues (keep rule, severity, message, path).
  4. Gate `OK` -> passed; `ERROR` -> failed; anything else (pending, timeout, HTTP error, missing
     analysisId, revision mismatch) -> `unknown`. Only `passed` can ever promote.
  Returns { state: 'passed'|'failed'|'unknown', gateStatus, conditions, issues, ceTaskId,
  analysisId, revision, pullRequestKey, dashboardUrl, checkedAt, reason? } — never the token.
- `observeRevision(sha)`: find the analysis whose `revision` equals `sha` via
  `api/project_analyses/search` and return its gate status; not found -> `unknown`.
- The worktree is removed afterwards (only paths this module created).

## Promotion rule (in replay/quality/finalize)
Candidate accepted iff scope check passed AND all oracle checks pass on the original fixture AND on
2 held-out seeds AND quality `passed` for the same candidate sha and diffHash. Accepted means
"ready for human approval"; nothing is merged automatically. A rejected candidate stays in evidence.
The Sonar issues of a failed gate are fed back to Tirion ONCE (second and last attempt).

## Tests (`test/repair.test.ts`, `test/quality.test.ts`), offline
Use a tiny fake executable script for `tirion`/scanner and an injected `fetch` — these are TEST
DOUBLES only, never used by product code: env scrubbing (assert SONAR_TOKEN and GH_TOKEN absent in
the child), out-of-scope file rejected, timeout, unknown cost, gate OK/ERROR/pending/HTTP 500/
revision mismatch, promotion rejected on any failure.

Finish with `npm run lint`, `npm run typecheck`, `npm test` all passing.
