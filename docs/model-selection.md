# Model selection for Tirion (measured)

Same brief (`docs/briefs/01-journal.md`), same repository snapshot, run in parallel on 2026-12-22.
Scored by the supervisor with tests held outside the repository (the models never saw them).

| Model | Effort | Cost (USD) | Held-back tests | Own tests | SonarJS lint findings | src lines |
|---|---|---|---|---|---|---|
| gpt-6-luna | medium | 0.0144 | 6/6 | 15/15 | 0 | 578 |
| gpt-6.1-terra | low | 0.0957 | 6/6 | 10/10 | 1 | 276 |

Note: one held-back assertion was initially wrong (it recorded spend for a run it never created);
it was corrected and both outputs were re-scored identically.

Decision: `gpt-6-luna` is the default for Tirion and for the Omega agents; `gpt-6.1-terra` is the
escalation when luna fails the acceptance checks. Session records: `evidence/tirion/`. Prices:
https://developers.openai.com/api/docs/pricing (checked 2026-12-22). Sample size is one task;
this is a practical choice, not a general model ranking.
