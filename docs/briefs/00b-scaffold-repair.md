# Task 00b — review findings on the scaffold (repair)

Fix exactly these, nothing else:
1. `scripts/tirion-task.mjs` loses failed runs: `runTirion` rejects when Tirion exits non-zero, so no
   ledger line is written and the spend disappears from the budget. Tirion still prints result JSON
   when a run ends incomplete (exit 1). Always parse stdout when it is JSON and record the line with
   its outcome; if stdout is not parseable, append a ledger line with `costUsd: null` (which makes
   later runs fail closed) and exit non-zero. Exit non-zero whenever outcome is not `completed`.
2. Add `--allow-network=registry.npmjs.org` to the spawned Tirion arguments.
3. CI supply chain: pin every action in `.github/workflows/ci.yml` to a full commit SHA with a
   trailing `# vX.Y.Z` comment, using exactly:
   actions/checkout 3d3c42e5aac5ba805825da76410c181273ba90b1 (v7.0.1),
   actions/setup-node 8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce (v7.2.0),
   SonarSource/sonarqube-scan-action df8fcbf68e4d0aa897a60b23717c13dec6bfe079 (v9.0.0),
   SonarSource/sonarqube-quality-gate-action 7a5fffe8e523c40e0c740b6bc2712ab503e52efa (v1.2.1).
   Use `npm ci --ignore-scripts`.
4. Coverage must include both `src/**` and `scripts/**` (add a second `--test-coverage-include`).
   Add tests for any new pure function you extract.
Remove `src/index.ts` only if `npm run build` still works without it; otherwise keep it.
Finish with `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` passing.
