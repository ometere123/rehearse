# Task fix-02 — two defects found by the supervisor

1. `scripts/sonar-issues.mjs` fails against the real API: `api/project_analyses/search` requires the
   parameter `project` (not `projectKey`); add `ps=1`. `api/qualitygates/project_status` correctly
   uses `projectKey`. On failure print the HTTP status and endpoint path (never the token or query
   secrets). Make the test assert the exact query parameters of each request via an injected fetch.
2. `src/reference/fixtures.ts`: the backup lag is always 240 s. It must be derived from the seed,
   deterministic, within 30..600 s, so RPO differs between rehearsals. Test two seeds differ.

Finish with `npm run lint`, `npm run typecheck`, `npm test` all passing.
