# REHEARSE — continuation notes

For an agent taking over. Deadline: **2026-12-23 18:29 UTC**. The owner submits; do not submit, post
or star anything on their behalf.

## Rules that bind

- Work on `main` only; no force-push, no deleting work, no pull requests.
- Commits are authored and committed by PAPITO `<45469370+ometere123@users.noreply.github.com>`, with no
  AI co-author trailers or session links. The repo-local git config is already set.
- Code changes go through Tirion: `node scripts/tirion-task.mjs docs/briefs/<brief>.md --model gpt-6-luna
  --label <name> --cap <usd>`. Its per-session cap is in `~/.tirion/config/user-settings.toml`.
- Total model spend stays under $2.50. Never weaken the SonarQube gate, a test or an oracle.
- No automatic deploys on push.

## Where things stand

- CI and the unchanged *Sonar way* gate on `main`: check the latest run; fix with a Tirion brief.
  `NODE_USE_ENV_PROXY=1 node scripts/sonar-issues.mjs out.md` lists the failing conditions.
- Night shift `night-shift-01`: launched 2026-12-22T04:03:47Z, 6.5 h, live, from the frozen worktree
  `../rehearse-shift` at `6b6a635`, publishing to `runs/night-shift-01`. Do not interrupt it. Cycle 7
  has a counting defect explained in `runs/night-shift-01/NOTES.md`.
- After it stops: run `node scripts/audit-shift.mjs ../rehearse-shift/runs/night-shift-01`, save
  `audit.json` beside the logs, archive the cycle bundles, and mark R-25, R-26 and R-29 in
  `docs/ACCEPTANCE.md`.
- Public judge server: Render service `rehearse-judge` (free, auto-deploy off),
  <https://rehearse-judge.onrender.com>. Redeploy by hand after a green gate.
- Candidate recipes are gated in the SonarQube Cloud project `ometere123_rehearse_candidates`.

## Left to do

1. Close out the shift (above) and redeploy.
2. Record the demo after the shift has stopped (both use the candidates SonarQube project):
   `node scripts/record-demo.mjs --out runs/demo/demo.mp4`, check its frames, commit, and link it
   from `README.md` and `docs/SUBMISSION.md` (R-47).
3. Submission notes are in `docs/SUBMISSION.md` (R-48). The owner submits.
