# Task 14 — never label a fixture as live

Found on the public site: a local-deterministic sandbox run (scripted model) is shown as
"LIVE · this server journal", with "Checkpoint: not recorded" on every node.
1. Derive the source of journal runs from the run's recorded `mode` everywhere (run page, run list
   and its source filter, report, evidence, events API `source` value, home): `local-deterministic`
   → "LOCAL DETERMINISTIC · sandbox fixture", `live` → "LIVE · this server journal", anything else →
   "UNKNOWN SOURCE". Keep response shapes.
2. Journal runs show the checkpoint sequence after each node, as bundle runs do (checkpoints are in
   the journal).
3. Judge sandbox: when a run ends, show (built with DOM APIs, never innerHTML) a link to its run page
   and one line from the operation ledger: committed `restore_snapshot` and `order_flow` counts and
   the dispositions (executed / reconciled).
Tests for all three. `npm run lint`, `npm run typecheck`, `timeout 280 npm test` must pass.
No bare sort(). Tight cost cap: read only what you need.
