# Measure the repeat count in the baseline comparison

In `src/baseline/baseline.ts` the S3 repeat count is a constant (`scenario === 'S3' ? 1 : 0`). A constant is not a measurement.

1. Read only `src/baseline/baseline.ts` and `test/baseline.test.ts`.
2. In `runBaseline`, start with `let duplicateEffects = 0`. For S3, keep the result of the second `baselineAttempt` and set `duplicateEffects = Number(baseline.passed && restarted.passed)`: the plain script restored twice only if both attempts really restored.
3. Delete the stray last line `void writeFileSync;`.
4. In `test/baseline.test.ts`, assert that every S3 row has `duplicateEffectsAfterInterruption` 1 and every other row 0.
5. Run `node --test test/baseline.test.ts` once and stop.

Change nothing else. Answer in two short sentences.
