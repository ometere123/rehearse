# Operations

| Situation | What happens | What to do |
|---|---|---|
| A run was killed | Its journal and checkpoints are on disk | `node src/cli.ts resume <runId>` |
| Two processes resume the same run | The lease lets one in and rejects the other | Nothing |
| The backup is corrupt or missing | `blocked` before any restore | Replace the backup, start a new run |
| The backup, spec or workflow version changed | Resume is refused | Start a new run |
| SonarQube is pending, unreachable or for another revision | `unknown`, never a pass | Try again |
| The spend cap is reached | Live runs are `blocked` | Raise `REHEARSE_BUDGET_USD` or wait |
| Stop a shift | Send SIGTERM; the stop is recorded | Restart with the same `--id` and `--out` |
| Clean up | Runs live under `--home` or `--out` | Export the evidence, then delete them |

A restarted shift records the gap as a new segment. It is never merged into one longer run.

## How resume avoids repeating work

The runner records its intent before each action. If the process dies after the action but before
recording success, resume inspects the real target. A matching restore, or an order with the same
idempotency key, is marked `reconciled`. If the state is unclear, the run is blocked.

## Injecting a crash

For tests only, set `REHEARSE_FAULT=after-effect:<tool>`, for example
`after-effect:restore_snapshot`. The process writes `<runDir>/fault-fired`, then kills itself with
SIGKILL. The marker stops a second crash when the run resumes. The public S3 button uses this hook.
