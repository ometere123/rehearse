# Task 18 — honest figures, audit refusals, landing page fold

## Figures and shift report
1. `shiftFigures` (server.ts) splits the log on a literal backslash-n. Split on newlines.
2. "Effects repeated" on `/` must come only from `audit.json` (`totals.duplicates`). Without it show
   `—` with the label "effects repeated (audit pending)". The supervisor's own counter is known to be
   wrong for reconciled orders, so never show it there.
3. On the shift report page, when `audit.json` exists show "Independent audit: N repeated effects across
   M orders and M restores" next to the supervisor's counter, and when they differ say: "The
   supervisor's counter overstates reconciled orders; the audit reads the ledgers and databases."
   When it does not exist, say the counter is unaudited. Never edit the shift's published files.

## Audit of refused runs (scripts/audit-shift.mjs)
An S2 run has a deliberately unreadable or missing backup. When, and only when, the run is blocked
and its ledger has zero committed operations, record it as `refused: true` with the backup error in a
top-level `refused` list instead of `unknown`. Any committed operation keeps it `unknown` (failure).
Test both cases.

## Landing page (desktop 1280x800)
- The hero headline and both buttons must be visible without scrolling: align the columns to the top
  area, 56px top padding.
- The story card shows only the changed SQL line pair for the orders table (else the first pair),
  followed by "+N more changed lines in this patch". The card should be about 600px tall.
- Figures row: no vertical border lines.

## Rate limit
Public verify/tamper: 30 per minute instead of 10.

`npm run lint`, `npm run typecheck`, `timeout 280 npm test` must pass. No bare sort(). Tight cost
cap: read only the lines you need, edit precisely.
