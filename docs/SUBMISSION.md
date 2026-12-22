# Submission notes

Draft text for the owner to check and paste. The owner submits; nothing here has been sent.

## Links

| What | Where |
|---|---|
| Repository | <https://github.com/ometere123/rehearse> |
| Live judge server | <https://rehearse-judge.onrender.com> (free hosting; allow a minute for a cold start) |
| SonarQube dashboard | <https://sonarcloud.io/dashboard?id=ometere123_rehearse> |
| Demo video (2 min 11 s) | [`runs/demo/demo.mp4`](../runs/demo/demo.mp4) |
| Unattended run | [`runs/night-shift-01`](../runs/night-shift-01) |
| Pull-the-plug test | [`runs/pull-the-plug-01`](../runs/pull-the-plug-01) |
| Tirion sessions and cost ledger | [`evidence/tirion`](../evidence/tirion) |
| 48 acceptance criteria | [`docs/ACCEPTANCE.md`](ACCEPTANCE.md) |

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

- [ ] Read the official rules page once more for required posts, forms or repository actions.
- [ ] Watch the demo video and add a voice-over if wanted (it has captions, no sound).
- [ ] Submit the entry and the feedback form.
- [ ] Open the live server once shortly before judging so it is awake.
