# Evidence

Every run can be exported as a folder that anyone can check offline.

```sh
node src/cli.ts export <runId> --out ./bundle
node src/cli.ts verify ./bundle
```

## What is in a bundle

| File | Contents |
|---|---|
| `manifest.json` | SHA-256 and size of every file |
| `receipt.json` | Digest of the manifest and a summary of the checks |
| `checks.json` | Each business check: expected, observed, outcome |
| `effects.ndjson` | The operation ledger |
| `timeline.ndjson` | Every event, in order |
| `checkpoints.json` | Checkpoint digests |
| `patches/` and `quality.json` | The repair and its gate result, for S1 |
| `report.md` | The morning report |

`verify` rejects changed, missing and extra files, checks the run id, and works out the verdict again
from the recorded facts.

## What a hash does not prove

Someone who changes a result and recomputes every hash would still pass `verify`. For our four
recorded runs, the receipt digests are committed in `evidence/recorded/trusted-receipts.json`, so git
history is the anchor:

```sh
node src/cli.ts verify evidence/recorded/live-s1-repair --receipt-digest sha256:...
```

You can also press **Tamper a copy** on the [Judge page](/judge) and watch the check fail.

## The night shift

One unattended run of 6 hours 29 minutes: 78 rehearsals, all with the expected outcome.

| Scenario | Runs | Result |
|---|---|---|
| S0 clean restore | 20 | passed |
| S1 broken recipe | 20 | repaired, gate passed, 30 of 30 replay checks |
| S2 corrupt backup | 19 | refused |
| S3 killed mid-run | 19 | resumed and passed |

It made 454 model calls and cost $0.057. A separate recount of the journals found 0 repeated effects.

> The shift's own counter reported 9 repeats. That was a counting bug: it treated resumed orders as
> duplicates. We left the original report unchanged and explain it in
> `runs/night-shift-01/NOTES.md`.

[Open the shift report](/reports/shift)
