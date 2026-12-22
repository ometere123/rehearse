# Limits

- **It is a rehearsal, not a recovery tool.** It restores one small synthetic shop on SQLite. It has not been tried on a production backup.
- **The timings are small.** Recovery time and data-loss figures are measured on test data and say nothing about a large database.
- **Public S1 runs on a small free server.** Tirion, the agents, SonarQube's scanner and the site share 512 MB and 0.15 of a processor. If Tirion or the SonarQube token is missing there, S1 is refused and the recorded run is the one to read.
- **Public resume covers a killed process, not a lost server.** S3 resumes from the journal on disk. The free server's disk is wiped when it restarts, so an unfinished run there is lost.
- **Hosting is free and sleeps.** The first visit can take a few minutes; leave the tab open. Its small processor also slows live runs: expect roughly 30 seconds for S2, 45 for S0 and 2 minutes for S1 and S3. Live runs shown there disappear when the server restarts.
- **The spend counters live in a free, in-memory store.** They survive a site restart. If the store itself loses them, the site assumes the caps were used up: live runs stay closed until 00:00 UTC, and the total counts every day so far as fully spent.
- **Evidence shows consistency, not truth.** See [what a hash does not prove](/docs/evidence).
- **The comparison is small.** The baseline in `runs/baseline-01` uses five seeds. Its simple script is
  restarted from scratch for S3; REHEARSE's own crash recovery is shown by S3 and `pull-the-plug.mjs`, not there.

## How it was built

Tirion wrote and repaired most of the code from written briefs. Claude Code supervised: planning,
briefs, review, verification, these docs, small interface fixes and the setup that runs S1 on the free server. SonarQube Cloud checks the repository with the unchanged
*Sonar way* gate. Tirion's redacted sessions and costs are in `evidence/tirion`.
