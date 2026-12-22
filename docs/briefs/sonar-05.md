# Task sonar-05 — one finding
`src/web/server.ts` line ~191, typescript:S2871: a bare `sort()` in the bundle fingerprint. Use the
existing `compareCodeUnits` from `src/domain/canonical.ts`. Change nothing else; check that
`grep -n "sort()" src` finds no other. Run `npm run lint` and `npm run typecheck`.
