# Limits

- **It is a rehearsal, not a recovery tool.** It restores one small synthetic shop on SQLite. It has not been tried on a production backup.
- **The timings are small.** Recovery time and data-loss figures are measured on test data and say nothing about a large database.
- **S1 is recorded on the public site.** It needs Tirion, which the hosted server does not have.
- **Hosting is free and sleeps.** The first visit can take about a minute. Its small processor also slows live runs: expect roughly 30 seconds for S2, 45 for S0 and 2 minutes for S3. Live runs shown there disappear when the server restarts.
- **The spend counters live in a free, in-memory store.** They survive a site restart. If the store itself restarts, they begin again from zero.
- **Evidence shows consistency, not truth.** See [what a hash does not prove](/docs/evidence).
- **The comparison is small.** The baseline in `runs/baseline-01` uses five seeds.

## How it was built

Tirion wrote and repaired most of the code from written briefs. Claude Code supervised: planning,
briefs, review, verification, small interface fixes and these docs. SonarQube Cloud checks the repository with the unchanged
*Sonar way* gate. Tirion's redacted sessions and costs are in `evidence/tirion`.
