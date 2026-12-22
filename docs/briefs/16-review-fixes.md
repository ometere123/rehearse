# Task 16 — fix the review findings in `docs/review.md`

1. HIGH (hashes alone do not authenticate a bundle):
   - `verify <dir> --receipt-digest sha256:…` fails unless the canonical digest of `receipt.json`
     equals the value the caller obtained independently.
   - Commit `evidence/recorded/trusted-receipts.json` (runId → receipt digest) for the four recorded
     bundles; the judge "verify" action also checks it and reports `published digest: match /
     mismatch / not published`. A mismatch is a rejection.
   - `verifyBundle` also rejects when `run.json` status/verdict disagree with the re-derived verdict.
   - Test: a bundle edited AND fully re-hashed is rejected with the digest and by the judge action.
2. MEDIUM: in `--public` mode apply the judge cooldown and concurrency cap to `/api/runs` too, limit
   verify/tamper requests (small per-process rate limit, 429), and keep at most 50 sandbox runs
   (delete the oldest terminal run directories and journal views safely, or refuse with 429).
3. LOW: at startup remove stale `home/inputs/web-*` directories older than one hour.
State in the docs page that hashes show integrity only, and the published digest (in git history) is
the trust anchor. `npm run lint`, `npm run typecheck`, `timeout 280 npm test` must pass. No bare
sort(). Tight cost cap: read only what you need.
