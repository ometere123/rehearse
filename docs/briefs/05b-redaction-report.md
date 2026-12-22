# Task 05b — two defects found on a real live run

1. Export refuses every live run: `SONAR_PROJECT_KEY` (public) matches the "name contains KEY" rule,
   so the public project key counts as a secret. Make ONE shared rule in `src/evidence/redact.ts`:
   env values are secret only if the name ends in `_KEY`, `_TOKEN`, `_SECRET` or `_PASSWORD`, is not
   `*_PROJECT_KEY`, and the value has length >= 12; plus the token patterns. Use that function in
   `src/repair/tirion.ts` instead of its private copy (no duplicated code). Test that a project key
   and a one-character `*_KEYS_*` variable are left alone and a real-looking secret is removed.
2. The reporter agent's note says "failed" even when a candidate was repaired, replayed and passed
   the gate, because it only sees the first verification. Give the reporter the facts: verify,
   replay state, quality state/gate, and whether human approval is needed (IDs and states only, no
   patch text). Do not let its text affect the verdict.

Do not edit `src/cli.ts`, `src/shift/**` or `src/ops/fault.ts` (another task owns them). Finish with
`npm run lint`, `npm run typecheck`, `timeout 280 npm test`, `npm run build` passing.
