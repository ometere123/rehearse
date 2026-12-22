# REHEARSE — continuation notes

For an agent taking over. Deadline: **2026-12-23 18:29 UTC**. The owner submits; do not submit, post
or star anything on their behalf.

## Rules that bind

- Work on `main` only; no force-push, no deleting work, no pull requests.
- Commits are authored and committed by PAPITO `<45469370+ometere123@users.noreply.github.com>`, with no
  AI co-author trailers or session links. The repo-local git config is already set.
- Code changes go through Tirion: `node scripts/tirion-task.mjs docs/briefs/<brief>.md --model gpt-6-luna
  --label <name> --cap <usd>`. Its per-session cap is in `~/.tirion/config/user-settings.toml`.
- Total model spend stays under $2.80 (the owner's ceiling since 2026-12-22). $0.25 of it is set aside for the public live button. Never weaken the SonarQube gate, a test or an oracle.
- No automatic deploys on push.

## Where things stand (2026-12-22)

- Done: the 6.5 h night shift (`runs/night-shift-01`), pull-the-plug, the 48-row ledger, the docs site
  (`docs/site/*.md`, served at `/docs`) and the public "Run it live" button for S0 to S3.
- Public site: Render service `rehearse-judge` (free, auto-deploy off),
  <https://rehearse-judge.onrender.com>. Redeploy by hand after a green gate.
- The live buttons need `OPENAI_API_KEY`; S1 also needs `SONAR_TOKEN`. The owner adds both in Render. With them,
  `scripts/install-live-repair.mjs` (npm postinstall, hosted server only) fetches the pinned Tirion and warms
  the scanner. S1 was measured at 462 MB peak and 114 s inside 512 MB and 0.15 CPU. Its run and spend counters are
  in the free Render Key Value
  `rehearse-live-quota`, reached through `REHEARSE_KV_URL`.
- Videos: `docs/video`. The tooling that renders them is outside this repository.
- Gate: `NODE_USE_ENV_PROXY=1 node scripts/sonar-issues.mjs out.md` lists failing conditions. Fix with a
  Tirion brief.

## Left to do

The owner's checklist in `docs/SUBMISSION.md`.
