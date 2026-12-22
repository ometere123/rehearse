# Task 09 — make the pull-the-plug script run, and prove it in a test

`scripts/pull-the-plug.mjs` fails at parse time (`SyntaxError: Unexpected identifier 'as'`): it is a
`.mjs` file with TypeScript assertions. Fix it (remove the type syntax; keep behaviour), then:
1. Add `test/pull-the-plug.test.ts`: `node --check` passes for every `scripts/*.mjs`; running the
   script with `--mode local` exits 0 and shows exactly one committed `restore_snapshot` and one
   `order_flow` after the SIGKILL and resume.
2. At the end of the script also export and verify the evidence bundle of the run
   (`src/cli.ts export <runId> --out <home>/bundle --home <home>` then `verify`), print the bundle
   path, and exit non-zero if verification fails or the counts are not exactly one.
3. Print one line `KILLED pid=<pid> at=<iso>` and `RESUMED pid=<pid> at=<iso>`.
Run the script yourself in local mode. Finish with `npm run lint`, `npm run typecheck`,
`timeout 280 npm test` passing. Keep SonarQube clean (no unconfined paths, no PATH lookup).
