# Task 10 — two real bugs and Omega's own tool journal

1. `src/cli.ts`: the port check is `/^\\d+$/` (double escaped), so `serve --port 3000` is rejected.
   Fix it and test that `serve --port 0` starts and `--port abc` exits 2.
2. `src/repair/tirion.ts` (~line 86): the redaction regex uses `\\b` (literal backslash), so tokens
   are never masked. Fix, export the helper, and test with a fake `sk-` and `ghp_` value.
3. Search `src/` and `scripts/` for other doubly escaped regex literals and fix any.
4. Omega tool journal: `src/runner/run.ts` creates a `FileOmegaDurableTaskJournalStore` but never
   gives it to the workflow runner, and Omega warns `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT`. Pass
   `journal: { store, runId }` to `AgentWorkflowRunner` (see `RuntimeJournalOptions` in
   `node_modules/@future-agi/omega-core/dist/types.d.ts` and the `journal?` doc in `workflow.d.ts`)
   so Omega journals tool nodes and replays succeeded ones on resume. Care: the reference service is
   process-local, so after a resume it must still be running even if Omega replays the journaled
   `start_service` result (start it lazily where needed). Keep our own operation ledger. Extend the
   kill/resume tests: exactly one restore and one order, no warning, and the Omega journal file holds
   tool-node records for the run.
Finish with `npm run lint`, `npm run typecheck`, `timeout 280 npm test` passing. No suppressions.
