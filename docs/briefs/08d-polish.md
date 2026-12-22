# Task 08d — defects found by looking at the real pages

Small, targeted changes in `src/web/**` (plus tests). Real data to check against:
`node src/cli.ts serve --evidence evidence/recorded` and `--evidence runs`.
1. `/judge` offers one run with a UUID. List every bundle under `evidence/recorded` (then `runs`),
   S1 repair first: scenario id + plain name, verdict, checks, what it demonstrates, links to run,
   evidence and report, and the verify / tamper buttons for each.
2. Default `--evidence`: read `evidence/recorded` when present, then `runs`. Home "latest verified
   run" prefers the recorded S1 repair.
3. Run page: every workflow node says "Checkpoint: not recorded" although the bundle's
   `checkpoints.json` (and the live journal) has them: show the checkpoint sequence that follows each
   node. For tool nodes show the tool name instead of "workflow". On mobile make each node one compact
   block (two lines), not six.
4. S1 with a candidate: the headline must say the original recipe failed (name the checks) and the
   Tirion candidate passed N/N replay checks and the SonarQube gate, pending human approval (data is
   in `quality.json`). The patch diff renders a blank line after every line: fix.
5. Table cells wrap mid-word ("schema_ve/rsion", "OUTCOM/E"): fix the CSS; wrap JSON values only.
6. Report titles are raw UUIDs: use "S0 · Baseline restore" and the short id, as on the run page.
7. Shift report: if `audit.json` exists beside the summary, show its totals; if `NOTES.md` exists,
   show it under "Supervisor notes" (escaped, preformatted). Link to the shift report from `/runs`,
   `/judge` and home when a shift directory exists.
Finish with `npm run lint`, `npm run typecheck`, `timeout 280 npm test`,
`node scripts/browser-check.mjs` passing. Keep SonarQube clean. The session has a tight cost cap:
read only the files you need and edit precisely.
