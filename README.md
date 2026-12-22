# REHEARSE

**A backup you haven't restored is only a guess.** REHEARSE restores it overnight in a sandbox,
checks the business data instead of the exit code, gets broken migrations repaired, survives being
killed, and leaves a report you can verify.

[![Quality gate](https://sonarcloud.io/api/project_badges/measure?project=ometere123_rehearse&metric=alert_status)](https://sonarcloud.io/dashboard?id=ometere123_rehearse)

**[Watch the launch video](docs/video/rehearse-launch.mp4)** ·
**[Run it live](https://rehearse-judge.onrender.com/judge)** ·
[Docs](https://rehearse-judge.onrender.com/docs) ·
[Recorded evidence](evidence/recorded) ·
[Submission notes](docs/SUBMISSION.md)

> **The live site may be asleep.** It runs on free hosting that sleeps when idle. If the page doesn't open
> straight away, leave the tab open for a few minutes and it will load. No password needed.

## The problem

Our test migration runs without an error. The app starts and `/health` returns 200. Every price is
wrong: `19.99` dollars became `19` cents. Only a check on the business data catches it.

## What it does

![Validate, restore, check, repair, gate and report](docs/site/diagrams/flow.svg)

Agents propose; code decides. Unknown or missing results count as failures.

| Id | Situation | Expected result | Public site |
|---|---|---|---|
| S0 | Clean backup | `passed` | live |
| S1 | Old schema, broken recipe | `passed_with_candidate` after repair and gate | live |
| S2 | Corrupt backup | `blocked`, nothing restored | live |
| S3 | Killed mid-run | resumes, no action repeated | live |

`passed_with_candidate` means a person still has to approve the repair. Nothing is applied for you.

## Quickstart

Needs Node.js 22.18 or later. No database server, no container, no API key.

```sh
git clone https://github.com/ometere123/rehearse
cd rehearse
npm ci
node src/cli.ts start --scenario S0 --mode local --json   # free, scripted model
node src/cli.ts serve                                     # http://127.0.0.1:3000
```

Kill a run halfway and watch it resume:

```sh
node scripts/pull-the-plug.mjs --mode local
```

Live mode, settings and every command are in the
[reference](https://rehearse-judge.onrender.com/docs/reference) ([source](docs/site/reference.md)).

## Built with

- **[Tirion](evidence/tirion)** wrote and repaired most of this code from written briefs, and is the
  repair engine inside the product.
- **Omega** (`@future-agi/omega-core`) runs the agent workflow, its checkpoints and its resume.
- **[SonarQube Cloud](https://sonarcloud.io/dashboard?id=ometere123_rehearse)** gates this repository
  with the unchanged *Sonar way* gate, and gates each repair in a separate project.
- **Claude Code** supervised: planning, briefs, review, verification, small interface fixes, the
  setup that runs S1 on the free server, docs and the launch video.

## Results from one unattended night

6 hours 29 minutes, 78 rehearsals, every one with its expected outcome, for $0.057 of model use.
A separate audit found 0 repeated effects. The shift's own counter said 9; that was a counting bug,
[explained here](runs/night-shift-01/NOTES.md).

## Documentation

| Page | |
|---|---|
| [Overview](docs/site/overview.md) | What a run does |
| [Quickstart](docs/site/quickstart.md) | From clone to a killed and resumed run |
| [Architecture](docs/site/architecture.md) | Agents, code and the resume |
| [Scenarios](docs/site/scenarios.md) | S0 to S3 in detail |
| [Safety](docs/site/safety.md) | What agents and the public button cannot do |
| [Evidence](docs/site/evidence.md) | Export, verify, and what a hash does not prove |
| [Limits](docs/site/limits.md) | What this is not |
| [Operations](docs/ops-and-resume.md) | Stop, resume, clean up |
| [Acceptance ledger](docs/ACCEPTANCE.md) | Every criterion and its proof |

Built for the Night Shift hackathon. All data is synthetic. Licensed under [MIT](LICENSE).
