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

## Where things stand (2026-12-22, about 11:00 UTC)

- Done: the 6.5 h night shift (`runs/night-shift-01`, audited, 0 duplicate effects), pull-the-plug,
  the demo (`runs/demo/demo.mp4`), submission notes and the 48-row ledger.
- CI and the unchanged *Sonar way* gate on `main`: check the latest run; fix with a Tirion brief.
  `NODE_USE_ENV_PROXY=1 node scripts/sonar-issues.mjs out.md` lists the failing conditions.
- Public judge server: Render service `rehearse-judge` (free, auto-deploy off),
  <https://rehearse-judge.onrender.com>. Redeploy by hand after a green gate.

## Left to do

Only the owner's steps in the checklist in `docs/SUBMISSION.md`.
