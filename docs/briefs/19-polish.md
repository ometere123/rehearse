# Task 19 — three small page fixes (read only the lines involved)

1. `src/web/assets.ts` `.story-card`: remove `max-height` and `overflow`; the card clips its content.
2. Judge page, recorded runs: replace the long per-check list with "Checks: 8/10 passed" plus, only if
   any, "failing: data_digest, order_total_invariant". The tamper button gets the soft secondary style.
3. Judge page: the "LOCAL DETERMINISTIC TEST" tag beside the page heading wrongly labels the recorded
   live runs. Move it to the sandbox section heading.
`npm run lint`, `npm run typecheck`, `timeout 280 npm test` must pass. Very tight cost cap.
