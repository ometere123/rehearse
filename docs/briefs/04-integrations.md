# Task 04 — real Tirion repair port and real SonarQube quality port

Implement `RepairPort` and `QualityPort` from `src/crew/ports.ts` with the real tools, and make
`mode: 'live'` use them by default.

## `src/repair/tirion.ts`
- `createTirionRepair({ budget, model, tirionBin, timeoutMs = 240000 })`.
- Build an isolated workspace with `mkdtemp`: `git init`, files `recipe.sql` (copy of the current
  recipe), `SCHEMA.md` (both DDLs, up to 3 sample v1 rows per table; NEVER expected digests,
  counts or ground truth), `TASK.md` (fixed constraints written by code, the failed check ids and
  messages without expected values, and the repair agent's hypothesis inside a block marked as
  untrusted data). Commit this baseline locally in the temp repo.
- Spawn (argument array; `tirionBin` is an absolute path from env `TIRION_BIN` or `~/.local/bin/tirion`): `tirion --prompt @TASK.md --cd <ws> --build-base-model <model>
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

## `src/quality/sonar.ts` (design verified live by the supervisor — do not change the approach)
SonarQube Cloud's free plan refuses gate/issue reads for every non-main branch, and pull-request
analysis needs a real GitHub PR. Candidates are therefore analysed as the MAIN branch of a separate
public project, `ometere123_rehearse_candidates` (env `SONAR_CANDIDATE_PROJECT_KEY` overrides),
which receives only candidate recipes. Never analyse a candidate into the real project.

- `createSonarQuality({ token, projectKey, organization, fetch, scannerScript, hostUrl })`.
  `scannerScript` = absolute path of `node_modules/@sonar/scan/bin/sonar-scanner.js`, run with
  `process.execPath`.
- `analyzeCandidate({ candidateSql, diffHash })`:
  1. `mkdtemp`; write `recipes/orders-v1-to-v2.sql`; `git init -b main`; commit locally with the
     fixed identity `rehearse-candidate <candidate@rehearse.invalid>` (`-c commit.gpgsign=false`,
     never pushed). That commit sha is the candidate revision.
  2. Scanner args: `-Dsonar.host.url=https://sonarcloud.io -Dsonar.organization=…
     -Dsonar.projectKey=<candidates> -Dsonar.sources=recipes -Dsonar.scm.revision=<sha>
     -Dsonar.projectVersion=1`. Token only via `SONAR_TOKEN` in that process's environment; other
     environment variables by allow list (PATH, HOME, proxy and CA variables,
     NODE_USE_ENV_PROXY=1, JAVA_TOOL_OPTIONS). Timeout 300 s, kill the process group.
  3. Read `.scannerwork/report-task.txt` -> `ceTaskId`; poll `api/ce/task?id=` until
     SUCCESS/FAILED/CANCELED (bounded); `api/qualitygates/project_status?analysisId=`;
     `api/project_analyses/search?project=` must show this `analysisId` with `revision == sha`;
     `api/issues/search?componentKeys=<candidates>&resolved=false` for open issues.
  4. `passed` only if gate == `OK` AND zero open issues AND revision matches. Gate `ERROR` or any
     open issue -> `failed`. Everything else (`NONE`, pending, timeout, HTTP error, missing
     analysisId, revision mismatch) -> `unknown`.
  Returns { state, gateStatus, conditions, issues, ceTaskId, analysisId, revision, diffHash,
  dashboardUrl, checkedAt, reason? } — never the token.
- Analyses must not run concurrently against the candidate project: take a file lock
  (`<home>/sonar.lock`, `wx`, with stale-holder detection).
- `observeRevision(sha)` for the main project: `api/project_analyses/search?project=` then the gate
  for that analysisId; not found -> `unknown`.
- Remove only the temp directory this module created.

## Promotion rule (in replay/quality/finalize)
Candidate accepted iff scope check passed AND all oracle checks pass on the original fixture AND on
2 held-out seeds AND quality `passed` for the same candidate sha and diffHash. Accepted means
"ready for human approval"; nothing is merged automatically. A rejected candidate stays in evidence.
The Sonar issues of a failed gate are fed back to Tirion ONCE (second and last attempt).

## Also fix `scripts/tirion-task.mjs` (defect found by the supervisor)
`redactText` blanks the value of every env var whose name contains KEY or TOKEN, including
one-character settings, which corrupted saved JSON. Redact only values of length >= 12 from
variables whose names end in `_KEY`, `_TOKEN`, `_SECRET` or `_PASSWORD`, plus strings matching
OpenAI/GitHub token prefixes (bounded regex). Replace the saved result JSON with the official
record: after the run, call `tirion sessions export <id> --output <tmp>` and store it gzipped as
`evidence/tirion/sessions/<id>.json.gz` after redaction; fail the script if it is not valid JSON.
Test that a `FOO_KEY=1` variable leaves digits untouched.

## Tests (`test/repair.test.ts`, `test/quality.test.ts`), offline
Use a tiny fake executable script for `tirion`/scanner and an injected `fetch` — these are TEST
DOUBLES only, never used by product code: env scrubbing (assert SONAR_TOKEN and GH_TOKEN absent in
the child), out-of-scope file rejected, timeout, unknown cost, gate OK/ERROR/pending/HTTP 500/
revision mismatch, promotion rejected on any failure.

Finish with `npm run lint`, `npm run typecheck`, `npm test` all passing.

## Wiring details (current code)
- Extend the port inputs: `RepairPort.propose({ spec, checks, hypothesis, recipeSql, runDir,
  runId })`, `QualityPort.replay(candidate, { spec, runDir, runId })`,
  `QualityPort.quality(candidate, { runDir, runId })`. `recipeSql` is `<runDir>/recipe.sql`.
- `src/repair/replay.ts` (real, no double): apply the candidate to (a) a fresh restore of the run's
  `<runDir>/backup/backup.db` against `spec`, and (b) two held-out S1 fixtures generated with seeds
  derived from `runId` (never shown to the repair agent); each must pass `verifyRestore`. Store the
  per-fixture results in the run's `node.result` for the evidence bundle.
- Keep the whole port result (patch, diff, diffHash, sessionId, cost, gate data) in the journal
  `node.result`; save `<runDir>/artifacts/candidate.sql` and `candidate.diff`.
- A repair or scan must survive resume without paying twice: run both through `runOperation`
  (steps `repair_candidate`, `quality_scan`) with reconcile reading the saved artifacts.
- The workflow's repair/quality steps may take minutes; make sure `spec.deadlineMs` of generated
  fixtures (and the validator bound) allows 600000 ms and the lease heartbeat keeps running while a
  child process runs (use async spawn, never spawnSync).
- Current Tirion user settings format, to generate into the temp `TIRION_HOME`:
  `[provider_profiles.openai] service = "openai"` /
  `authentication = { primary = { source = "environment", name = "OPENAI_API_KEY" } }`,
  `[roles] build = "openai/<model>"`, `plan = …`, `utility = …`,
  `[limits] session_cost_cap_usd = 0.10`, `[routing] enabled = false`.
- `REHEARSE_REPAIR_MODEL` default `gpt-6-luna`.
