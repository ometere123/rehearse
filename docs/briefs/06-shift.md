# Task 06 — night shift supervisor, pull-the-plug demo and baseline

## `src/shift/shift.ts` + CLI `shift`
`rehearse shift --hours 6 --interval-min 12 --out runs/<id> [--mode live] [--id x]`.
A supervisor process that does real, bounded work across the whole interval:
- Cycle i picks the scenario from the rotation `S0,S1,S3,S2` and a new seed (fresh synthetic fixture
  and backup each time; nothing is replayed). Each cycle runs in a CHILD process
  (`node <cli> start|resume ...`), so a crash is a real process death.
- S3 cycles: alternate the fault point between `after-effect:restore_snapshot` and
  `after-effect:order_flow` (env `REHEARSE_FAULT`), and every second S3 cycle instead send
  `SIGKILL` from the supervisor while the child is mid-run (after its first checkpoint event).
  After the death, wait for the lease to go stale and run `resume` for the SAME runId. Record the
  signal, pid, both process start times, and verify exactly one committed restore and one order.
- After each cycle: export the evidence bundle to `<out>/cycles/<nn>-<scenario>/`, run
  `verifyBundle`, append a line to `<out>/shift.log` (UTC ISO timestamp, cycle, scenario, runId,
  status, checks passed/total, resumed, duplicate effects, model calls, cost) and to
  `<out>/shift.ndjson`, and rewrite `<out>/morning-report.md` and `.json`.
- Heartbeat line every 60 s (uptime, state, cycles done, spend). Durations from a monotonic clock
  as well as UTC.
- Its own state (`<out>/state.json`, atomic writes) survives restarts: restarting with the same
  `--id` records a `supervisor.restarted` gap honestly and continues; `consecutiveSeconds` is
  computed only from the current unbroken segment and reported per segment.
- Never ask for input. Stop on: duration reached, SIGTERM/SIGINT (recorded as `stopped`), or budget
  exhausted (then keep running S0/S2 in clearly labelled deterministic mode and report live cycles
  as blocked — never silently). One cycle failing never stops the shift. Per-cycle timeout 6 min.
- Cycles start on a fixed schedule (start + i*interval). No sleeping busy-work claims: idle time is
  logged as `waiting until <ts>`.
- `shift-summary.json` at the end: startedAt, endedAt, consecutive seconds, cycles by status, false
  passes (runs whose verdict passed while ground truth says the data differs), duplicate committed
  effects, unauthorized operations, human interventions (0 unless signalled), model calls, cost.

## `scripts/pull-the-plug.mjs`
Demonstration: start a live (or `--mode local`) S3 run as a child, stream its timeline to the
terminal, `SIGKILL` it from outside right after the restore effect is visible but before its next
checkpoint (use the fault hook in pause form: env `REHEARSE_FAULT=pause-after-effect:<tool>` blocks
forever after the effect so an external kill is deterministic — add this to `src/ops/fault.ts`),
show the journal state, then run `resume`, then print the operation ledger proving one restore and
one order, same runId.

## `src/baseline/baseline.ts` + CLI `baseline --seeds n`
The honest scripted alternative ("scheduled smoke restore"): copy backup, apply the shipped recipe,
boot service, check `/health` and that orders exist. No checkpoints, no oracle. Run baseline and
REHEARSE (local deterministic, no repair) on identical fixtures for S0, S1, S2 and S3 across n
seeds; output counts with denominators: detected failures, false passes, false blocks, duplicate
effects after interruption (baseline re-runs from scratch), wall time. Write
`<out>/baseline.json|md` with definitions and limitations (synthetic, small n).

## Tests (`test/shift.test.ts`, `test/baseline.test.ts`)
A compressed local-mode shift (seconds, e.g. `--hours 0.004 --interval-min 0.05`) completes several
cycles including an S3 resume; summary counts are correct; SIGTERM is recorded; baseline shows the
S1 false pass that REHEARSE catches.

Finish with `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` passing.
