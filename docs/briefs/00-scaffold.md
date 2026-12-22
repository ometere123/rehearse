# Task 00 — project scaffold

Create the project scaffold for REHEARSE (see AGENTS.md). Do not write product features yet.

Files to create:
1. `package.json`: name `rehearse`, version `0.1.0`, `"type": "module"`, license MIT,
   `engines.node >= 22.18.0`, `bin: {"rehearse": "dist/cli.js"}`, `files: ["dist","fixtures","README.md","LICENSE"]`,
   dependencies `{"@future-agi/omega-core": "1.9.0"}`,
   devDependencies: typescript `6.0.3`, `@types/node` `^22`, eslint `^10`, `@eslint/js` `^10`,
   typescript-eslint `^8.77.0`, `@sonar/scan` `5.1.0`, playwright `1.63.0`.
   Scripts: `typecheck` (`tsc -p tsconfig.json`), `lint` (`eslint .`),
   `test` (`node --test "test/**/*.test.ts"`),
   `coverage` (node test runner with `--experimental-test-coverage`, spec reporter to stdout AND
   lcov reporter to `coverage/lcov.info`, coverage limited to `src/**`; the script must create the
   `coverage` directory first in a cross-platform way, e.g. `node -e`),
   `build` (`tsc -p tsconfig.build.json`).
2. `tsconfig.json` (strict, `module`/`moduleResolution` nodenext, target es2023, `noEmit`,
   `allowImportingTsExtensions`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, includes src, test,
   scripts) and `tsconfig.build.json` (extends it, emits to `dist`, includes only `src`,
   `rewriteRelativeImportExtensions`, declaration files).
3. `eslint.config.js`: flat config, `@eslint/js` recommended + typescript-eslint recommended;
   ignore dist, coverage, node_modules, runs, evidence, .rehearse.
4. `.gitignore`: node_modules, dist, coverage, .rehearse, *.db, *.db-wal, *.db-shm, .env*,
   .scannerwork, .tirion, *.tgz (keep `.env.example`).
5. `LICENSE`: MIT, "Copyright (c) 2026 PAPITO".
6. `sonar-project.properties`: projectKey `ometere123_rehearse`, organization `ometere123`,
   sources `src,scripts`, tests `test`, `sonar.javascript.lcov.reportPaths=coverage/lcov.info`,
   exclusions for dist/coverage/runs/evidence.
7. `.github/workflows/ci.yml`: on push to main and on pull_request. One job on ubuntu-latest:
   checkout with `fetch-depth: 0`; setup-node 22 with npm cache; `npm ci`; lint; typecheck;
   coverage; build; package smoke test (`npm pack`, install the tarball into a temp dir, run
   `npx rehearse --version` only if `dist/cli.js` exists); then SonarQube analysis with the official
   `SonarSource/sonarqube-scan-action` (token from `secrets.SONAR_TOKEN`), followed by
   `SonarSource/sonarqube-quality-gate-action` so that a failing or timed-out gate fails the job.
   Pin actions to major version tags. Minimal `permissions: contents: read`.
8. `scripts/tirion-task.mjs`: the supervisor's budgeted Tirion runner.
   Usage: `node scripts/tirion-task.mjs <brief.md> --model <id> [--effort low] [--mode build] [--cap 0.30] [--label x]`.
   Behaviour: read `evidence/tirion/ledger.jsonl` (may not exist); sum `costUsd`; refuse (exit 3)
   if spent + cap exceeds `TIRION_DEV_BUDGET_USD` (default 1.80) or if any ledger line has unknown
   cost. Snapshot `git status --porcelain` before. Spawn
   `tirion --prompt @<brief> --build-base-model <id> --reasoning-effort <effort> --mode <mode> --access workspace --format result-json --timeout 900 --max-model-requests 60 --no-subagents`
   (argument array, no shell). Set env `TIRION_HOME` as inherited. Parse the JSON on stdout
   (`session_id`, `outcome.status`, `usage.turn.estimated_usd_micros`, token counts, `tools`,
   `final_text`). Append one ledger line: timestamp (UTC), label, brief path and sha256, model,
   effort, mode, sessionId, outcome, inputTokens, cachedInputTokens, outputTokens, costUsd
   (null if unknown), durationMs, changed files. Also save the raw result JSON to
   `evidence/tirion/<sessionId>.json` after redacting any value of environment variables whose
   names contain KEY or TOKEN. Print a short summary.
   Note: run `sed`-free; keep it under ~150 lines and lint-clean. Add `test/tirion-task.test.ts`
   for the pure parts (budget check, redaction, result parsing) by exporting them.

Then run `npm install`, `npm run lint`, `npm run typecheck`, `npm test` and fix problems.
(`npm install` needs network for the registry.)
