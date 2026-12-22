# Tirion development evidence

- `ledger.jsonl`: one line per headless Tirion task (brief hash, model, tokens, estimated cost).
- `sessions/<id>.json.gz`: full session bundles written by `tirion sessions export <id>`
  (Tirion's own local record).

Known defect, recorded for honesty: until the fix that follows commit `6b37d0e`, the task runner's redactor blanked
every value of any environment variable whose name contained KEY or TOKEN, including a one-character
setting, which corrupted the small `<id>.json` result copies of seven sessions. Those copies were
removed (they remain in git history) and replaced by Tirion's own exports. The ledger was not
affected (it is written from the unredacted result).
