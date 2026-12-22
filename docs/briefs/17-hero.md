# Task 17 — a real landing page, and soften the whole product

The owner's review: "looks good but too edged, rigid and boxed; is there a hero page?" Desktop first;
do not spend effort on mobile beyond keeping one column without horizontal scroll. Original work only:
do not look at other projects. Keep every route, API, data source and safety behaviour.

## Softer system (assets.ts, shared.ts)
- Replace the charcoal sidebar with a light top bar (64px, white, hairline bottom shadow, sticky):
  mark + wordmark left; Overview, Workspace, Runs, Judge, Docs as text links with a rounded pill
  highlight for the current one; on the right one dark button "Open the evidence" → `/judge`.
- Page `#f6f7f9`, surfaces white. Radius 16px for surfaces, 10px for controls, 999px for tags.
- No hard 1px boxes around sections. Surfaces use `box-shadow: 0 1px 2px rgba(16,24,40,.05),
  0 12px 32px -12px rgba(16,24,40,.12)`; at most one surface level (never a box inside a box).
  Tables: no outer or vertical borders, faint row separators, 12px/16px cell padding.
- Remove the 4px left stripe on verdict panels; show status with a soft tinted rounded banner.
- Generous spacing: sections 56px apart, content max width 1120px, body 16px/1.6.
- Workflow steps: a vertical line with round status dots and text, no per-step boxes.
- Keep visible focus, the dark colour scheme and status shapes.

## Landing page `/` (views/pages.ts, its own wider layout)
1. Hero, two columns, about 80px top padding:
   - left: small line "Overnight recovery crew"; headline at `clamp(44px, 5.2vw, 72px)`, weight 700,
     tight leading: "A backup you haven't restored" / "is only a guess." (second line in the blue
     accent); one paragraph (18–20px, muted): REHEARSE restores it overnight, checks the business
     data rather than the exit code, repairs a broken recipe through Tirion behind a SonarQube gate,
     and survives being killed. Buttons: "See a real repair" (dark, → that run) and "Try it
     yourself" (soft grey, → `/judge`).
   - right: "What happened on a real run" — an original vertical story built from the recorded S1
     bundle (no hard-coded results): restore exited cleanly and health 200 → the failing check names
     → the changed SQL line from the patch (monospace, removed/added tint) → replay N/N → SonarQube
     state → "waits for human approval". If no recorded S1 bundle exists show an honest empty state.
2. A quiet figures row computed from evidence only: shift cycles recorded, effects repeated (from
   `audit.json` when present, otherwise from the shift summary, otherwise "unknown"), recorded
   bundles that verify. Never invent a number.
3. "Four situations it rehearses": S0–S3 as four plain columns (title + one sentence), no boxes.
4. "How a night goes": the five steps as a horizontal line with numbered round nodes.
5. "Why exit 0 is not proof": two sentences and the two failing checks of the S1 bundle.
6. Closing band with the two buttons, then a footer (synthetic data, GitHub repository link,
   SonarQube dashboard link, built with Tirion and Omega, supervised by Claude Code).

Update `test/web.test.ts` as needed. `npm run lint`, `npm run typecheck`, `timeout 280 npm test`,
`node scripts/browser-check.mjs` must pass. Escape every dynamic value, keep functions small, no
bare sort(), no nested ternaries. Tight cost cap: read only the files you need, edit precisely.
