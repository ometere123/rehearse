# Security and correctness review

## Findings

### HIGH — Bundle verification is internally consistent, not tamper-authenticating

**`src/evidence/verify.ts:110-128, 198-224`; `src/verify/oracle.ts:122-127`** — An editor of a non-refused bundle can change the outcomes in `checks.json` so the required checks all pass, recompute the artifact hashes and byte counts in `manifest.json`, then update the receipt's manifest hash, check counts, and verdict. The verifier derives the verdict from those editable checks and validates hashes that are all stored in the same editable bundle; it has no signature or external trust anchor, and does not compare the run record's status/verdict to the re-derived verdict. The modified bundle can therefore return `ok: true` and `verdict: "passed"` without demonstrating the underlying business result. **Suggested fix:** authenticate the manifest/receipt with a signing key whose public key is independently trusted by the verifier, or compare against an independently retained trusted digest; re-derive checks from trusted source evidence where feasible.

### MEDIUM — Public mode permits repeated anonymous local work and evidence processing

**`src/web/server.ts:561-562, 582-597, 639-703`** — In `--public` mode, live runs are rejected, but a remote caller can still POST a local request to `/api/runs` (or `/api/judge/run`) without a key. The two-active-run cap and five-second judge-run cooldown bound simultaneous work, but `/api/runs` has no request-rate or total-run quota; completed runs are retained in the configured home. The public judge verify/tamper paths also do not use the run concurrency set, and tamper copies and verifies a whole bundle. Repeated requests can consume CPU, memory, disk, or block the event loop. `sameOrigin` does not authenticate a direct HTTP client, which can supply a matching `Origin` header. **Suggested fix:** apply explicit rate/quotas to all public work endpoints, bound evidence size and verification/copy work, and define retention or disk quotas; require authentication if anonymous work is not intended.

### LOW — Abrupt termination can leave judge input directories behind

**`src/web/server.ts:526-537`** — `launch` removes its generated `home/inputs/web-*` fixture directory in `finally`, but a process kill/crash while `startRun` is in progress bypasses that cleanup. There is no startup sweep for these directories, so repeated interrupted public runs can leave fixture data in the persistent home. **Suggested fix:** sweep only stale, app-owned `web-*` directories at startup (with an age/ownership check), or use a managed temporary location with crash cleanup.

## Reviewed areas with no additional finding

- **Path handling and evidence downloads** (`src/sandbox/paths.ts:27-68`; `src/web/server.ts:610-618, 546-555`): configured paths are canonicalized and confined to allowed roots; sandbox-relative paths reject traversal and symlinks; download names are checked against listed, regular artifacts in a verified, secret-scanned bundle. I found no direct traversal route in these handlers.
- **Request body size** (`src/web/server.ts:34, 94-104`): POST bodies are counted as streamed and rejected above 4 KiB; the cap is not based solely on `Content-Length`.
- **Judge input bounds and run cleanup** (`src/web/server.ts:474-494, 526-537, 680-702`; `src/runner/run.ts:175`): scenario and numeric inputs are constrained, public mode rejects live runs, and normal completion/error paths remove generated fixture directories. The runner applies the spec deadline; S3's deliberate child interruption has a 240-second timeout.
- **Child process environments** (`src/repair/tirion.ts:18-25, 58-60, 124-129`; `src/quality/sonar.ts:14-21, 126-130`; `src/shift/shift.ts:42-52, 65-80`): environment variables are explicitly allowlisted; Tirion receives the model credential and isolated home, Sonar receives its token for scanning, and the shift subprocess does not forward the operator/read keys or unrelated environment values. No unintended credential forwarding was evident in these paths.

## Follow-up

All three findings were addressed by Tirion task `docs/briefs/16-review-fixes.md` (published receipt
digests and a run-record cross-check; public rate limits and a sandbox-run cap; stale input sweep).
