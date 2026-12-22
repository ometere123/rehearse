# REHEARSE acceptance ledger

Status values: **PASS** (verified, evidence named), **PENDING** (in progress), **NOT RUN**,
**OWNER** (needs the project owner). Tests are in `test/`; run them with `npm test`.

| Id | Criterion | Status | Evidence |
|---|---|---|---|
| R-01 | Reference service with a business endpoint | PASS | `src/reference/service.ts`; `reference.test.ts` "order flow is idempotent" |
| R-02 | Manifest validation | PASS | `spec.test.ts`; `reference.test.ts` "S2 missing and corrupt backups fail closed" |
| R-03 | Isolated restore preserving the fixture | PASS | `reference.test.ts` "never changes backup bytes" |
| R-04 | Health and invariants | PASS | `verify.test.ts`; `checks.json` in any bundle |
| R-05 | S0 RTO/RPO | PASS | `evidence/recorded/live-s0-clean/checks.json` (synthetic timings) |
| R-06 | S1 detected without changing the oracle | PASS | `evidence/recorded/live-s1-repair`; repair workspace holds only the recipe (`src/repair/tirion.ts`) |
| R-07 | S2 blocked before any effect | PASS | `crew.test.ts` "no restore_snapshot operation"; `evidence/recorded/live-s2-refused` |
| R-08 | No production access | PASS | local SQLite and loopback only; `src/sandbox/paths.ts`; `reference.test.ts` "reject dangerous input" |
| R-09 | Omega graph, distinct agents, structured handoffs | PASS | `src/crew/workflow.ts`, `src/crew/agents.ts`; `timeline.ndjson` in bundles |
| R-10 | Plan validated; free text cannot authorize | PASS | `guards.test.ts` "planner output must pass the plan gate" |
| R-11 | Checkpoint durable before the next step | PASS | `runs/pull-the-plug-02/console.log` (checkpoint present after SIGKILL) |
| R-12 | Operation journal with intent, outcome, deterministic id | PASS | `journal.test.ts`, `ops.test.ts` |
| R-13 | New process loads the same run and checkpoint | PASS | `runs/pull-the-plug-02`; `pull-the-plug.test.ts` |
| R-14 | Kill after effect, before checkpoint: reconciled | PASS | `crew.test.ts` "reconciling the same order exactly once"; night-shift cycle 7 |
| R-15 | No repeated actions | PASS | `pull-the-plug.test.ts`; `scripts/audit-shift.mjs` recount |
| R-16 | Lease fencing; concurrent resume rejected | PASS | `journal.test.ts` "fence stale writers"; `crew.test.ts` "live holder is rejected"; `journal-concurrency.test.ts` |
| R-17 | Changed snapshot, manifest or graph version blocks resume | PASS | `guards.test.ts` "resume rejects stale graph, spec, truth, missing backup, changed bytes" |
| R-18 | Tirion built the repository | PASS | `evidence/tirion/` (ledger and redacted session exports), `docs/briefs/` |
| R-19 | Omega worker invokes Tirion with a timeout | PASS | `repair.test.ts` "timed-out process groups"; `live-s1-repair` |
| R-20 | Diff and paths recorded; out-of-scope edits fail | PASS | `repair.test.ts`; `live-s1-repair/patches/candidate.diff` |
| R-21 | Fixed tests unchanged by repair | PASS | Tirion sees only an isolated workspace without tests or oracle (`src/repair/tirion.ts`) |
| R-22 | SonarQube analysis of the exact candidate; unknown blocks | PASS | `quality.test.ts`; `live-s1-repair/quality.json` |
| R-23 | Failing or pending gate cannot promote | PASS | `crew.test.ts` blocked/failed gate cases; `quality.test.ts` |
| R-24 | `main` passes the unchanged gate | PASS | CI "SonarQube quality gate" step; [dashboard](https://sonarcloud.io/dashboard?id=ometere123_rehearse) |
| R-25 | Real six-hour unattended log with UTC and heartbeat | PASS | `runs/night-shift-01`: 23,399 consecutive seconds from 2026-12-22T04:03:45Z, one segment, heartbeat every 60 s |
| R-26 | Scheduled scenarios with agent work, not sleep | PASS | 78 cycles (S0/S1/S3/S2 rotation), 454 model calls, 20 Tirion repair sessions; `runs/night-shift-01/NOTES.md` |
| R-27 | Separate pull-the-plug restart | PASS | `runs/pull-the-plug-02` (live, SIGKILL, resume, bundle) |
| R-28 | Public repository without secrets; OSS license | PASS | this repository; `LICENSE` (MIT) |
| R-29 | No credentials anywhere | PASS | export secret scan (`evidence.test.ts`); git history, compressed sessions and shift archive scanned after the shift: no hits |
| R-30 | Home distinguishes live, replay, fixture | PASS | `web.test.ts` "source labels" |
| R-31 | Guest judge inspects without an account | PASS | <https://rehearse-judge.onrender.com/judge> |
| R-32 | Live run only with a configured runner | PASS | `web.test.ts` "public mode disables live"; public POST returns 403 |
| R-33 | Timeline shows status, attempts, errors, checkpoints | PASS | `/runs/:id`; `evidence/browser/run-desktop.png` |
| R-34 | Accessible morning report | PASS | `/reports/:id`; keyboard journey in `evidence/browser/result.json` (no automated axe audit) |
| R-35 | Provenance, scope and revision on the evidence page | PASS | `/runs/:id/evidence`; `evidence/browser/evidence-desktop.png` |
| R-36 | CLI validate, start, status, resume, report, verify | PASS | `cli.test.ts` |
| R-37 | Tarball install works | PASS | `runs/package-smoke.log` |
| R-38 | Receipt and digests verify offline | PASS | `evidence.test.ts`; `node src/cli.ts verify evidence/recorded/live-s1-repair` |
| R-39 | Tampered or unrelated run rejected | PASS | `evidence.test.ts`; "Tamper a copy" on the judge page; full re-hash caught by the published receipt digest (`evidence/recorded/trusted-receipts.json`) |
| R-40 | Unit, integration, crash-gap, adversarial tests | PASS | `test/` (`npm test`) |
| R-41 | Baseline comparison with denominators and limits | PASS | `runs/baseline-01` |
| R-42 | Browser smoke, desktop and mobile, keyboard | PASS | `scripts/browser-check.mjs`, `evidence/browser/` |
| R-43 | CI lint, typecheck, tests, build, scan | PASS | `.github/workflows/ci.yml` |
| R-44 | Usage budgets and caps enforced | PASS | `budget.test.ts`; `evidence/tirion/ledger.jsonl` |
| R-45 | Operational readme | PASS | `README.md` Operations; `docs/ops-and-resume.md` |
| R-46 | Claim-to-evidence matrix | PASS | below |
| R-47 | Demo of at most three minutes | PASS | `docs/video/rehearse-launch.mp4`; earlier `runs/demo/demo.mp4` (131 s, captions, no sound), recorded from live execution by `scripts/record-demo.mjs`; speed-ups are labelled on screen |
| R-48 | Submission pack; owner submits | PASS / OWNER TO SUBMIT | `docs/SUBMISSION.md`; nothing has been submitted |

## Claims and what backs them

| Claim | Kind | Backing |
|---|---|---|
| A recipe can exit cleanly, serve health, and still corrupt money values | actual (synthetic data) | `live-s1-repair`: `data_digest` and `order_total_invariant` fail on the original recipe |
| Tirion proposed the fix and SonarQube passed that exact change | actual | `live-s1-repair/patches/candidate.diff`, `quality.json` |
| A killed run resumes without repeating an effect | actual | `runs/pull-the-plug-02` |
| Public judge site runs S0, S2 and S3 live | actual (synthetic data) | `src/web/live.ts`, `test/live.test.ts`; capped in `src/web/quota.ts` |
| Public judge site sandbox rehearsals | fixture | local deterministic mode, scripted model, no paid calls |
| Recorded bundles shown on the site | replay | verified from disk; not re-executed |
| RTO and RPO | actual on synthetic fixtures | not a production benchmark |
| SonarQube would catch the S1 money defect | **false** | it did not; only the business oracle does |
| Behaviour against real production databases | unknown | never attempted |

## Independent review

A Tirion review session (`docs/review.md`) found that hashes alone cannot authenticate a bundle. A
bundle without a published digest is only shown to be self-consistent.

## Deviations

- The product document asked for zero cost. The owner authorized a small OpenAI budget for live mode
  and development; spend is recorded in `evidence/tirion/ledger.jsonl` and each run's records.
- SonarQube's free plan reports gates only for a main branch, so candidate recipes are analysed in a
  separate project, `ometere123_rehearse_candidates`.
