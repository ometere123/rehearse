# Task 20c — fix `scripts/record-demo.mjs` (seen in the rehearsal video)
1. Terminal: every output line must be on its own line (append a newline text node per line; long
   lines wrap with `white-space:pre-wrap`; drop `[Object: null prototype]`, keep the newest lines
   that fit, about 30).
2. Caption bar must survive navigation and reload: install it with `page.addInitScript` (runs on
   DOMContentLoaded).
3. Agents segment: never visit the live run's evidence page. While the run is going, stay on
   `/runs/<id>`, reload every 3 s. After it exits, scroll that run page slowly from top to bottom
   (about 14 s), then show `/runs/e0ad6810-5712-4c8e-8e25-258ab327a6f5/evidence` scrolled to the
   patch diff for 8 s, with the caption "A recorded S1 repair: the patch, replayed and gated".
4. No segment may idle to fill its target: it ends when its actions end. Targets are only caps.
5. Judge: after each click scroll the result element to the middle of the viewport and hold 4 s.
6. Speed label only when speed > 1.15, placed bottom right just above the caption bar.
7. Title segment shows the tagline under the name.
8. The script must exit when done: clear the long race timer and close the server (await its exit).
`npm run lint` and `npm run typecheck` must pass. Do not run the script. Tight cost cap.
