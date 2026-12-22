# Architecture

The rule behind the design: **agents propose, code decides.** A model can write a plan, a diagnosis
or a report. It cannot declare a restore correct.

![Agents propose while code owns the checks, the ledger and the verdict](diagram:roles)

## The parts

| Part | Job | Code |
|---|---|---|
| Omega workflow | Runs the agents as a graph, with checkpoints | `src/crew` |
| Tools | Validate, restore, migrate, start the service, place an order | `src/ops` |
| Oracle | Checks the restored business data | `src/verify` |
| Journal | SQLite record of events, operations, checkpoints and spend | `src/journal` |
| Repair | Gives Tirion one file in a temporary workspace | `src/repair` |
| Quality | Replays the fix and reads the SonarQube Cloud gate | `src/quality` |
| Web | This site and the judge page | `src/web` |

## The agents

- **Planner** turns the recovery spec into ordered steps. Code validates them.
- **Recovery operator** calls the restore tools.
- **Diagnoser** reads the failed checks and explains the likely cause.
- **Repair brief writer** describes the problem for a repair.
- **Reporter** writes the short morning note. Its facts come from the records.

## Surviving a kill

![The first process dies after the restore; the second resumes and reuses it](diagram:resume)

Before each action, the runner writes down what it is about to do. If the process dies after the
action but before recording success, the new process looks at the real target. A restore that
already matches is marked `reconciled`, not repeated. An order is matched by its idempotency key.
If the state is unclear, the run stops.

Only one process can own a run. Ownership is a 15-second lease, renewed every 4 seconds, so a
resume waits for a dead process's lease to run out.
