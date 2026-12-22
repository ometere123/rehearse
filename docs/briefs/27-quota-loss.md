# Brief 27: a lost quota store must not reset the spend caps

Edit only `src/web/quota.ts` and `test/live.test.ts` (or a new `test/quota-loss.test.ts`).

The public site keeps its live-run counters in a Redis-compatible store without persistence. If that store
restarts, every counter reads 0, so the daily and lifetime caps silently reset. Fix it, failing closed.

1. In Redis mode, `reserve()` and `status()` first check that the `lifetime` key exists. When it is missing,
   assume the worst that the caps allowed: `lifetime = min(LIFETIME_SPEND_CAP_MICROS, days × DAILY_SPEND_CAP_MICROS)`,
   where `days` counts UTC days from the exported constant `PUBLIC_LIVE_SINCE = '2026-12-22'` to today, both
   included; and set today's `:today` counter to `DAILY_SPEND_CAP_MICROS`, so today is closed and tomorrow opens.
   Export a pure function `assumedAfterLoss(now: Date): { lifetimeMicros: number; todayMicros: number }`.
2. Write with `SET key value NX` so two processes cannot overwrite each other; write today's counter before
   `lifetime`; today's key also expires after two days as today. `redisCommand` already decodes `+OK` and nil.
3. An existing `lifetime` key, even `0`, changes nothing. File mode is unchanged.
4. Tests with a tiny in-process `node:net` Redis stand-in (GET, SET NX, INCRBY, EXPIRE): empty store refuses with
   the daily cap message and does not refuse once `lifetime` and today exist; `assumedAfterLoss` never exceeds the
   lifetime cap; and a second loss does not lower an existing value.

Functions stay ≤ 15 complexity, no nested ternaries, no new dependencies, `const` where possible.
Run only `node --test test/live.test.ts test/quota-loss.test.ts`, lint and typecheck, then stop.
