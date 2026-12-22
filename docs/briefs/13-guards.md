# Task 13 — prove two acceptance criteria with negative tests

Add `test/guards.test.ts` (local deterministic mode, temp directories). Fix product code only if a
test shows a guard is missing; never weaken one.
- R-10 plan validation: the `workflow_plan_gate` tool in `src/crew/workflow.ts` rejects free text,
  malformed JSON, an unknown tool, a missing step and reordered steps; a run whose planner returns
  such output ends blocked/failed with no `restore_snapshot` operation recorded (export a seam only
  if needed).
- R-17 resume guards: interrupt a run after a checkpoint (see `test/crew.test.ts` for how), then
  show `resumeRun` is blocked, with no new operation committed, when (a) the journal's graph version
  differs, (b) the stored spec changed, (c) the ground-truth file changed, (d) the backup file is
  missing, and (e) the backup file's bytes changed (same path). Check (e) carefully: the backup must
  be re-hashed against the validated digest on resume.
Finish with `npm run lint`, `npm run typecheck`, `timeout 280 npm test` passing. No bare sort().
