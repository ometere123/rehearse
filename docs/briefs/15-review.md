# Task 15 — security and correctness review (report only)

Review, do not change code. Write findings to `docs/review.md` only.
Focus: the public web server (`src/web/server.ts`: routes reachable without a key in `--public` mode,
path handling, download endpoint, judge sandbox limits and temp cleanup, request size, concurrency),
`src/sandbox/paths.ts`, child process environments (`src/repair/tirion.ts`, `src/quality/sonar.ts`,
`src/shift/shift.ts`), and `src/evidence/verify.ts` (can a modified bundle pass?).
For each finding: severity, file:line, concrete attack or failure scenario, suggested fix. Only
report what you can justify from the code. If an area is sound, say so in one line.
