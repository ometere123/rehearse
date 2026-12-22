# Task 12 — survive a tenth of a CPU

The public deployment (free tier, about 0.1 CPU) was restarted because `GET /` did not answer within
5 seconds: `findBundles` in `src/web/server.ts` runs `verifyBundle` for every bundle on every request.
1. Cache each bundle's verification and report, keyed by a fingerprint of every file in the bundle
   (relative path, size, mtimeMs, not following symlinks). Any change, addition or removal must
   invalidate it. The explicit verify and tamper actions must still call `verifyBundle` fresh.
2. Add `GET /healthz` returning 200 `{"ok":true}` without reading evidence or the journal.
3. Warm the cache after the server starts listening, without blocking startup.
4. Judge sandbox child processes: make sure their timeout tolerates a slow host (at least 180 s) and
   that the page shows progress and then the outcome (or the error), never silence.
Tests: cache invalidates when a file changes or is added; `/healthz`; verify action still rejects a
tampered bundle after a cached page view. `npm run lint`, `npm run typecheck`,
`timeout 280 npm test` must pass. Keep SonarQube clean. Tight cost cap: read only what you need.
