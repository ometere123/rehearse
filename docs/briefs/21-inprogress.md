# Task 21 — pages for a run that is still in progress

Found: `GET /runs/<id>` returns 500 "Cannot read properties of undefined (reading 'verify')" while a
journal run is running (`src/web/server.ts` `runPage`: `facts?.run.verdict ?? bundle!.verify…`).
1. A journal run never dereferences the bundle. Without a verdict show "pending" (not success). Check
   the run list, `/runs/<id>`, `/runs/<id>/evidence`, `/reports/<id>` and the API for the same pattern.
2. Test: a journal with a started, unfinished run — all those routes answer 200 and none says passed.
3. 500 responses show a generic message; log the error to stderr instead.
4. `scripts/record-demo.mjs`: in the JSON, `shownSeconds` must be `min(realSeconds, target)`.
`npm run lint`, `npm run typecheck`, `timeout 280 npm test` must pass. Tight cost cap.
