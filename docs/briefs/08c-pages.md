# Task 08c — finish the remaining pages (continuation of 08b)

Read `docs/briefs/08-redesign.md` and `docs/briefs/08b-design.md`. The app shell, run history, run
detail and a first shift view exist and look right; keep that design. Do, in this order, keeping the
tree passing after each step:
1. `/runs/:id/evidence` and `/reports/:id` (view modules): provenance, receipt, manifest with per-file
   sha256 and download, verification result, checks, highlighted patch diff, SonarQube state /
   analysis / revision with link, unknowns highlighted; readable morning report with recommended
   actions and limitations.
2. `/judge`: recorded runs, per-step verification, "tamper a copy and verify again" (shows rejection),
   sandbox rehearsals S0/S1/S2 and interrupted S3 showing the operation ledger. No account, bounded.
3. `/docs` with install, CLI, HTTP API, manifest, safety, reproducibility, limitations and sponsor
   tools (Tirion, Omega, SonarQube; supervised by Claude Code). Only what exists.
4. `--public` / `REHEARSE_PUBLIC=1`: no live runs, no operator token field.
5. Finish splitting `server.ts` (606 lines) into routing plus modules; no HTML in it. Add ESLint
   `max-len` 140 for `src/web/**` and reformat.
6. Polish seen in screenshots: the "Outcome" table head wraps mid-word; long digests overflow (middle
   truncation with full value in `title`); "passed · passed" repeats the verdict; the home page tag
   reads "LIVE + RECORDED REPLAY · RECOVERY ENGINEERING" (remove); home should be two columns at
   desktop with a compact ledger of the latest verified run (scenario, verdict, checks n/n, RTO, RPO)
   instead of the full check table.
7. Update `test/web.test.ts` and `scripts/browser-check.mjs` (all pages, 1280x800 and 390x844, no
   overflow, no console errors, keyboard journey) and run it.
`npm run lint`, `npm run typecheck`, `timeout 280 npm test` must pass. Keep SonarQube clean.
