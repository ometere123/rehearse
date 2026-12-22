# Task 20b — fix `scripts/record-demo.mjs`
1. The agents segment must not fail after 55 s: wait up to 10 minutes; the encoder already speeds it up.
2. Never add text that claims a result. Remove the appended "KILLED · RESUMED · … verified" line.
   Instead colour real output lines containing KILLED, RESUMED, reconciled or committed (one span per
   line, textContent only).
3. The tamper click must use the real tamper button on `/judge` (see views/judge.ts), and the script
   must wait for each result text before continuing; fail if the tamper result is not a rejection or
   the verify result is not a pass.
4. `--mode local` rehearses with scenario S0 (no model, no Tirion); live stays S1.
5. In live S1 the run must end `passed_with_candidate`, else fail.
6. Shift segment: scroll slowly down the report.
`npm run lint` and `npm run typecheck` must pass. Do not run the script. Tight cost cap.
