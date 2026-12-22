# CONTINUATION — handoff for the next supervising agent

Deadline: **2026-12-23 18:29 UTC** (19:29 WAT / 23:59 IST). The owner submits; do not submit.

## Owner instructions (keep)
- Work only on `main`. No force-push, no deleting existing work, no PRs unless asked.
- Commits: author and committer `PAPITO <45469370+ometere123@users.noreply.github.com>`,
  `commit.gpgsign=false`, **no** co-author trailers, session links or AI signatures.
  Set these in the repo-local git config in any new clone (the global config signs as another name).
- Tirion writes the project code; the supervisor writes briefs, reviews and verifies. Keep authentic
  Tirion/Omega evidence. README must disclose the other AI tool used (event rule).
- OpenAI spend ceiling $2.50 total (balance about $3). No purchases. No Vortex / Sonar upgrade.

## How to work
1. Tools: `~/.local/bin/tirion` (0.6.0.998, official installer), `npm ci`, Node >= 22.18.
   `~/.tirion/config/user-settings.toml`: OpenAI profile from `OPENAI_API_KEY`, routing disabled.
   Behind the cloud proxy set `NODE_USE_ENV_PROXY=1` for Node `fetch`.
2. Each task: write `docs/briefs/<n>.md`, then
   `node scripts/tirion-task.mjs docs/briefs/<n>.md --model gpt-6-luna --effort medium --cap 0.25`.
   Review, run `npm run lint && npm run typecheck && npm test && npm run build`, probe the behaviour
   yourself, commit, push, check CI and the SonarQube gate (`node scripts/sonar-issues.mjs`).
3. Spend: `evidence/tirion/ledger.jsonl` (development). Runtime spend is in the run journals.

## State
See `git log`, `evidence/tirion/ledger.jsonl` and `docs/briefs/` (00–07, applied in order).
The acceptance ledger will be `docs/ACCEPTANCE.md`.

## Open items for the owner
- SonarQube Vortex is not enabled for the organisation (not required; not purchased).
- Posting on social media, starring Omega and the feedback form are owner actions.
