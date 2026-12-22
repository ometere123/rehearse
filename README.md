# REHEARSE

**An overnight recovery crew that proves a backup actually restores the business, not just that a
script exited 0.**

REHEARSE restores a disposable reference order service from a backup, checks business invariants
against an independently generated truth, lets an agent propose one narrow repair when the restore
recipe is wrong, requires a SonarQube verdict on that exact change, survives being killed mid-run,
and writes a morning report with verifiable evidence. All data is synthetic.

Built for the Night Shift hackathon.

**Live:** <https://rehearse-judge.onrender.com> (free hosting: the first load after a quiet spell can
take about a minute). It replays recorded evidence and runs local sandbox rehearsals.

**Demo (2 min):** [`runs/demo/demo.mp4`](runs/demo/demo.mp4), recorded from real execution.

## Why exit 0 is not proof

In scenario S1 the shipped migration recipe runs without error, the service boots and `/health`
returns 200 — and every price has been truncated to whole units. Only a business oracle catches it.
SonarQube does not flag that SQL either; the gate and the oracle answer different questions, and
both must pass.

## How it works

| Step | Component | Who decides |
|---|---|---|
| Validate the backup manifest, refuse corrupt input before any effect | deterministic tool | code |
| Plan and restore into an isolated sandbox | Omega graph of agents with typed handoffs | code validates the plan |
| Start the service, place one synthetic order | tools with deterministic operation ids | code |
| Verify schema, counts, digests, totals, inventory, RTO/RPO | oracle | code; unknown never passes |
| Repair a defective recipe (at most two attempts, one file) | Tirion | replay + SonarQube |
| Report | reporter agent; facts come from records | code |

A verdict of `passed_with_candidate` still requires human approval. Nothing is ever applied to a
production system; there is none.

## Sponsor tools

- **Omega** (`@future-agi/omega-core` 1.9.0) runs the agent workflow: distinct agents, typed
  handoffs, conditional edges, checkpoints, resume, and its durable tool journal.
- **Tirion** is the main development tool: it wrote and repaired the project's code, and it is the
  repair engine inside the product. Redacted session exports and a cost ledger are in
  [`evidence/tirion`](evidence/tirion).
- **SonarQube Cloud** gates the repository
  ([dashboard](https://sonarcloud.io/dashboard?id=ometere123_rehearse)) with the unchanged
  *Sonar way* gate, and gates every candidate recipe in a separate project
  (`ometere123_rehearse_candidates`), because the free plan only reports gates for a main branch.

**Other AI tools used:** Claude Code supervised the work — planning, writing task briefs, reviewing
Tirion's output, running verification and drafting documentation.

## Install and run

Requires Node 22.18 or later. No database server, no container.

```sh
git clone https://github.com/ometere123/rehearse && cd rehearse
npm ci
node src/cli.ts serve                 # http://127.0.0.1:3000
node src/cli.ts start --scenario S3 --mode local --json
```

`--mode local` uses a deterministic scripted model and costs nothing. `--mode live` needs:

| Variable | Used for |
|---|---|
| `OPENAI_API_KEY` | agent reasoning and Tirion repair |
| `TIRION_BIN` | path to the Tirion executable, for S1 repair |
| `SONAR_TOKEN`, `SONAR_ORGANIZATION` | candidate quality gate |
| `REHEARSE_BUDGET_USD` | hard spend cap (default 0.50) |

Behind an HTTP proxy also set `NODE_USE_ENV_PROXY=1`.

## Scenarios

| Id | Situation | Expected outcome |
|---|---|---|
| S0 | clean backup | `passed` |
| S1 | schema drift, defective migration recipe | `failed`, or `passed_with_candidate` after repair and gate |
| S2 | corrupt backup | `blocked` before any restore |
| S3 | process killed during the run | resumes; no action repeated |

## Command line

```
validate-spec <file>        fixtures --scenario S --seed n --out dir
start --scenario S [--seed n] [--mode live|local]      resume <runId>
status <runId>              report <runId>
export <runId> --out dir    verify <dir> [--run-id x]
shift --hours n --interval-min n --out dir [--mode ..]  baseline --seeds n
serve [--port n] [--host addr] [--public] [--evidence dir]
```

`start` exits 0 passed, 1 failed, 2 usage error, 3 blocked, 4 unknown. File paths must be inside the
working directory, the system temp directory, or `REHEARSE_ALLOWED_ROOT`.

## Pull the plug

```sh
node scripts/pull-the-plug.mjs --mode local
```

Kills the process with SIGKILL right after the restore effect and before its checkpoint, resumes in a
new process, then exports and verifies the bundle. The recorded live run is in
[`runs/pull-the-plug-02`](runs/pull-the-plug-02).

## The unattended run

[`runs/night-shift-01`](runs/night-shift-01) holds the live night shift: launch record, raw log,
per-cycle records, morning report, supervisor notes and an independent recount of business effects.

```sh
node scripts/audit-shift.mjs <shiftDir>
```

## Evidence

A bundle is a directory with a manifest of SHA-256 digests and a receipt. `verify` checks every
digest offline, rejects extra, missing or altered files and wrong run ids, and re-derives the
verdict from the recorded facts.

Hashes only show that a bundle is consistent with itself: someone who edits results and recomputes
every hash would pass. For the four live reference bundles in
[`evidence/recorded`](evidence/recorded), the receipt digests are published in
`trusted-receipts.json`; git history is the trust anchor. Check one with
`node src/cli.ts verify <dir> --receipt-digest sha256:...`.

## Operations

- **Stop:** send SIGTERM to the shift; it records the stop. **Restart** with the same `--id` and
  `--out`: the gap is recorded as a new segment, never merged.
- **Interrupted run:** `resume <runId>`. A second concurrent resume is rejected by the lease.
- **Corrupt or missing backup:** the run is `blocked` before any restore. Replace the backup.
- **Changed snapshot, manifest or workflow version:** resume is refused; start a new run.
- **SonarQube pending, unreachable or for another revision:** treated as `unknown`, never a pass.
- **Budget exhausted:** live cycles are recorded as `blocked`.
- **Cleanup:** run directories live under `--home` (or the shift's `--out`); delete them when the
  evidence has been exported.

More in [`docs/ops-and-resume.md`](docs/ops-and-resume.md).

## Limits

- One synthetic reference service on SQLite. This is not a production recovery tool or benchmark.
- RTO and RPO figures are measured on synthetic fixtures.
- The baseline comparison ([`runs/baseline-01`](runs/baseline-01)) uses five seeds.
- The product requirements asked for a strictly zero-cost design. Live mode was instead authorized
  to use a small OpenAI budget (under $2.50 in total for development and runs). Local mode, the
  tests and the public judge server cost nothing.
- The public server replays recorded evidence and runs local sandbox rehearsals. It cannot start
  live runs and holds no credentials. The long-running worker is a separate process.

## Acceptance ledger

Every acceptance criterion, its status and its evidence: [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md).

## License

MIT — see [`LICENSE`](LICENSE).
