# Scenarios

Four situations, each with an outcome fixed in advance.

| | Situation | Expected result | On the public site |
|---|---|---|---|
| **S0** | Clean backup | `passed` | Run it live |
| **S1** | Old schema and a broken migration recipe | `passed_with_candidate` after repair, otherwise `failed` | Run it live, or read the recorded run |
| **S2** | Corrupt or missing backup | `blocked`, nothing restored | Run it live |
| **S3** | Process killed mid-run | `passed` after resume, nothing repeated | Run it live |

## S0: clean restore

Real agents plan the restore, run it and write the report. Code checks the data.

## S1: wrong prices, exit 0

The backup stores dollars, the new schema stores cents, and the shipped recipe forgets to multiply:

```sql
SELECT sku, name, CAST(price AS INTEGER) ...   -- 19.99 becomes 19 cents
```

It runs without an error. Two checks fail: `data_digest` and `order_total_invariant`. Tirion repairs
the recipe:

```sql
SELECT sku, name, CAST(ROUND(price * 100) AS INTEGER) ...   -- 1999 cents
```

The fix is replayed on three datasets, ten checks each, and must pass SonarQube's gate. The best
possible verdict is `passed_with_candidate`: a candidate, waiting for a person.

On the public site this is a real repair and a real gate, and takes about two minutes.

## S2: corrupt backup

One byte is changed, or the file is missing. Its digest no longer matches, so the run ends at the
first step. No agent is called and nothing is restored.

## S3: pull the plug

The run is killed with SIGKILL straight after the restore takes effect. A second process resumes from
the last checkpoint. The ledger must show one restore and one order.
