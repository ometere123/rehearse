# Task 08a — first half of the redesign

Read `docs/briefs/08-redesign.md` (the full specification). Implement in this task ONLY:
- the module split (`server.ts`, `data.ts`, `views/*`, `assets.ts`), the identity and design system,
  shared layout/navigation/components, designed error/empty/unauthorized states (404, 401);
- pages `/`, `/workspace`, `/runs`, `/runs/:id`.
The other pages keep working with the new shared layout; task 08b redesigns them. Keep every API
route and response shape. Update `test/web.test.ts` for the new pages, filters, search and escaping.
Read evidence bundles under the `--evidence` directory as before; also accept nested
`<dir>/**/cycles/*` bundle folders (bounded depth) so night-shift exports appear in history.
Finish with `npm run lint`, `npm run typecheck`, `timeout 280 npm test`, `npm run build` passing.
Write files early and keep edits targeted: the session has a 25 minute limit.
