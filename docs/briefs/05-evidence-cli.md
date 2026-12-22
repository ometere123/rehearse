# Task 05 — evidence export, offline verifier, morning report and CLI

## `src/evidence/redact.ts`
`redact(text)` removes values of env vars whose names contain KEY/TOKEN/SECRET/PASSWORD and common
token patterns (`sk-...`, `ghp_...`, `gho_...`, `sqp_...`, 40-hex after `token`/`Bearer`, emails).
`scanForSecrets(dir): string[]` returns offending files.

## `src/evidence/export.ts`
`exportRun(runId, outDir, home)` writes: manifest.json (bundleVersion 1, runId, specHash, mode,
revision, graphVersion, artifacts[{path, sha256, bytes}]), spec.json, run.json, timeline.ndjson,
checkpoints.json (metadata + data hash), effects.ndjson, checks.json, patches/ (diffs, candidate
SQL), quality.json (scan metadata, no token), logs/ (redacted stdout/stderr), report.md,
report.json, receipt.json {receiptVersion 1, runId, scope: 'synthetic reference workload only',
specHash, revision, mode, startedAt, endedAt, checkpoints, manifestSha256, checks summary, verdict,
limitations[]}. Every JSON artifact is canonical JSON and carries runId. Redact before hashing;
refuse to export if `scanForSecrets` finds anything.

## `src/evidence/verify.ts`
`verifyBundle(dir, expected?: { runId?, specHash?, revision? }): { ok, verdict, problems[] }`,
fully offline: manifest and every artifact hash/size; no extra or missing files; no path escapes or
symlinks; runId/specHash consistent in every artifact and matching `expected` (wrong-run or
wrong-revision substitution rejected); event seq contiguous from 1 with non-decreasing timestamps;
checkpoint seq contiguous; spec hash recomputed from spec.json; at most one committed restore and
one order-flow effect; verdict RE-DERIVED from checks.json + quality.json (never from report text)
must equal receipt verdict. State clearly that hashes prove integrity, not independent truth.

## `src/report/report.ts`
Morning report from journal facts (agent note is quoted and labelled as narrative): headline status,
what was restored, business checks table (pass/fail/unknown with expected vs observed), measured
RTO/RPO with units and "synthetic" label, interruptions and recoveries (operation reused /
reconciled), changed files and candidate state, SonarQube result and link, spend and model calls,
"Needs you" actions, limitations. Markdown and JSON. Friendly, short, honest about failures.
`renderShiftReport(runs)` aggregates a whole night (counts, false passes = 0 claim only if
computed, duplicated effects, interventions, cost).

## `src/cli.ts` (shebang `#!/usr/bin/env node`)
Commands: `validate-spec <file>`, `fixtures --scenario S0 --seed n --out dir`, `start --scenario S0
[--seed n] [--mode live|local] [--home dir]`, `status <runId>`, `resume <runId>`, `report <runId>`,
`export <runId> --out dir`, `verify <dir> [--run-id x]`, `--help`, `--version`. `--json` for machine
output. Exit codes: 0 passed/ok, 1 failed, 2 usage/invalid input, 3 blocked, 4 unknown. Use
`node:util` `parseArgs`. `npm run build` output must run with `node dist/cli.js`, including from an
`npm pack` tarball installed elsewhere (fixtures, config/prices.json and default recipe must be
resolved relative to the package, and be listed in package.json `files`).

## Tests (`test/evidence.test.ts`, `test/cli.test.ts`)
Export then verify OK; tamper a check, the receipt, or swap in another run's checks.json -> rejected;
secret in a log blocks export; CLI exit codes for S0 (0), S2 (3), bad spec (2) in local mode.

Finish with `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` passing.

## Current code notes
`startRun`/`resumeRun` are in `src/runner/run.ts`; journal API in `src/journal/journal.ts`
(events carry `node.result {nodeId, result}` per workflow step). Another task is concurrently
editing `src/repair/**`, `src/quality/**`, `src/crew/**`, `src/runner/run.ts` — do not edit those
files. Quality/repair data for the bundle comes only from journal events and `<runDir>/artifacts/`
(absent means "not run" / unknown). Verdict re-derivation rule: see `finalize` in
`src/crew/workflow.ts`. Add `"start": "node src/cli.ts serve"` is NOT part of this task.
