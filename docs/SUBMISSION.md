# Submission notes

Draft text for the owner to check and paste. The owner submits; nothing here has been sent.

## Links

| What | Where |
|---|---|
| Repository | <https://github.com/ometere123/rehearse> |
| Run it live, no password | <https://rehearse-judge.onrender.com/judge> (free hosting; allow a minute for a cold start) |
| Docs | <https://rehearse-judge.onrender.com/docs> |
| SonarQube dashboard | <https://sonarcloud.io/dashboard?id=ometere123_rehearse> |
| Launch video with demo | [`docs/video/rehearse-launch.mp4`](video/rehearse-launch.mp4) |
| 45-second cut for X | [`docs/video/rehearse-45s.mp4`](video/rehearse-45s.mp4) |
| Earlier plain screen demo (2 min 11 s) | [`runs/demo/demo.mp4`](../runs/demo/demo.mp4) |
| Unattended run | [`runs/night-shift-01`](../runs/night-shift-01) |
| Pull-the-plug test | [`runs/pull-the-plug-02`](../runs/pull-the-plug-02) |
| Tirion sessions and cost ledger | [`evidence/tirion`](../evidence/tirion) |
| 48 acceptance criteria | [`docs/ACCEPTANCE.md`](ACCEPTANCE.md) |

## What the rules ask for

Checked against the [official page](https://www.wemakedevs.org/hackathons/nightshift/rules) on 2026-12-22.

| Asked for | Where |
|---|---|
| Public repository, open-source licence, README | this repository, [`LICENSE`](../LICENSE) |
| Tirion as the main tool, other tools listed | README, "Built with"; [`evidence/tirion`](../evidence/tirion) |
| Agents on Omega | [`src/crew`](../src/crew) |
| Unchanged SonarQube gate passing on `main` | SonarQube dashboard above |
| 6 hours unattended, with a log | [`runs/night-shift-01`](../runs/night-shift-01): 6 h 29 min |
| Pull the plug, then carry on | `node scripts/pull-the-plug.mjs --mode local`, or S3 on the site |
| Video of 3 minutes or less: Tirion building, agents working, the plug | [`docs/video/rehearse-launch.mp4`](video/rehearse-launch.mp4) |
| Feedback form on Tirion and Omega | notes below; the owner fills it in |

## Short description

REHEARSE is an overnight recovery crew. It restores a disposable service from a backup, checks the
business data instead of trusting exit code 0, lets an agent propose one narrow repair through
Tirion, requires a SonarQube result on that exact change, survives being killed mid-run without
repeating a committed action, and leaves a morning report with verifiable evidence. All data is
synthetic.

## Results to quote

- Night shift: 23,399 consecutive seconds, 78 cycles, all with the outcome their scenario expects, no
  human intervention, $0.057 of model use.
- 20 schema-migration repairs passed SonarQube and replayed 30/30; 19 killed runs resumed; 19 corrupt
  backups were refused.
- An independent audit found 0 repeated effects. The shift's own report says 9: that is a counting
  bug, explained in [`runs/night-shift-01/NOTES.md`](../runs/night-shift-01/NOTES.md). Say so if asked.

## How a judge can try it

1. Open the Judge page and press **S1**. The migration exits 0 and $19.99 has become $0.19. Tirion repairs
   the recipe, SonarQube checks that exact file, and it waits for approval (about 2 minutes).
   If its button is grey, the server has no SonarQube key: read the recorded S1 run below it instead.
2. Press **S0**. Real agents restore, check and report in about 45 seconds; the free server is slow
   to start.
3. Press **S2**. The corrupt backup is refused; no agent runs (about 30 seconds).
4. Press **S3**. The process is killed after the restore, and a new one finishes the run (about 2 minutes).
5. On your own machine: `node scripts/pull-the-plug.mjs --mode local` kills and resumes a run for free.

Limits: one run at a time, 25 a day, $0.01 a run, $0.05 a day and $0.25 in total.

## Feedback on the sponsor tools

Observations from building this project, for the feedback form.

**Tirion**

- Headless tasks worked well for writing and repairing code from a short written brief, and the
  session export and per-task cost made the evidence easy to keep.
- The per-session cost cap stopped two larger design tasks part-way. Splitting work into smaller
  briefs fixed it; a warning before the cap is reached would help.

**Omega**

- Checkpoint resume plus the durable tool journal recovered a run killed with SIGKILL between an
  effect and its checkpoint.
- Without a journal passed to the runner, resume only prints a warning that tool calls run again. It
  is easy to miss: our first recorded pull-the-plug run has it. Our own operation ledger prevented a
  duplicate, and we now pass the journal.

**SonarQube**

- The unchanged *Sonar way* gate caught real problems in generated code, including a path built from
  input and unstable sorting.
- The free plan reports a gate only for a main branch, so candidate repairs are analysed in a second
  project.
- Two pushes close together made the older analysis fail as out of date; a CI concurrency group fixed
  it.

## Owner checklist before the deadline (2026-12-23 18:29 UTC)

- [ ] Add `SONAR_TOKEN` to the Render service, then choose "Save, rebuild and deploy". This switches public S1 on.
- [ ] Watch both videos with sound. Upload them to wherever the entry form asks.
- [ ] Keep the ElevenLabs credit (`elevenlabs.io`) in the post text: the voices were made on its free plan, which
      asks for attribution and does not allow commercial use.
- [ ] Submit the entry and the feedback form.
- [ ] Open the live server once shortly before judging so it is awake.
