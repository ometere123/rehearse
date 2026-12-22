# Overview

REHEARSE restores a backup while you sleep, checks that the *business data* is right, and leaves a
report you can verify. It exists because a restore can exit 0, boot the app and answer
`200 OK` while every price in the database is wrong.

![A restore goes through five steps, and each one can stop the run](diagram:flow)

## What happens in a run

1. **Validate.** The backup is checked against its recorded digest. A corrupt backup is refused here, before any agent or restore.
2. **Restore.** Omega agents plan the restore and run it in a disposable sandbox.
3. **Check.** Plain code compares schema, row counts, data digest, order totals and stock, then places one test order.
4. **Repair.** If a migration recipe is broken, Tirion gets that one file and one job.
5. **Gate and report.** The fix is replayed and scanned by SonarQube Cloud. A person still decides. The report comes from recorded facts.

## Try it

| You want to | Go to |
|---|---|
| Start a real run from the browser, no password | [Judge page](/judge) |
| Run it on your machine for free | [Quickstart](/docs/quickstart) |
| See how a killed run resumes | [Architecture](/docs/architecture) |
| Check our evidence yourself | [Evidence](/docs/evidence) |
| Know what this does not do | [Limits](/docs/limits) |

> Everything here uses synthetic data and a fictional shop. No production system is involved.
