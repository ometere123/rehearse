# Task 20 — `scripts/record-demo.mjs`: the demo video, from real execution only

`node scripts/record-demo.mjs --out runs/demo/demo.mp4 [--mode live|local]` (default live).
Uses Playwright (`require('playwright')` via createRequire; installed globally, not a dependency),
`/usr/bin/ffmpeg` and `/usr/bin/ffprobe`, spawned with argument arrays. 1280x800.

One `recordVideo` browser context per segment. Every segment has a caption bar injected into the page
(bottom, DOM APIs): a short sentence plus the current UTC time, ticking. Nothing is simulated: every
page is the real product served by `node src/cli.ts serve` from a fresh `mkdtemp` home, plus the
real stdout of real processes.

Segments, with target seconds:
1. title 5: name and "A backup you haven't restored is only a guess."
2. home 12: `/`, slow scroll.
3. agents 55: start `node src/cli.ts start --scenario S1 --seed 42 --mode <mode> --home <home> --id <uuid>`
   (cwd the repo, pass through the parent env); show `/runs/<id>`, reload every 2 s until the process
   exits, scrolling to the newest nodes; then 8 s on that run's page top and its evidence page.
   Caption names the planner, recovery, Tirion repair and SonarQube steps.
4. plug 40: a plain terminal-style page (served as `about:blank` + DOM) that appends the live stdout of
   `node scripts/pull-the-plug.mjs --mode <mode>`; skip Node warning lines; keep the last 26 lines;
   highlight KILLED, RESUMED, `reconciled` and the committed counts. Hold 6 s at the end.
5. judge 18: `/judge`, click Verify, show result; click Tamper, show the rejection.
6. shift 15: `/reports/shift/night-shift-01`.
7. closing 7: GitHub `ometere123/rehearse`, SonarQube project `ometere123_rehearse`,
   "built with Tirion and Omega · synthetic data".

Then encode each segment to h264/yuv420p 30fps mp4. A segment longer than its target is sped up to it
and gets a drawtext label "shown at N.Nx speed" (top right). Concatenate. Fail if the total exceeds
175 seconds, if either child process exits non-zero (S1 live may legitimately exit 0 with
passed_with_candidate), or if any segment is missing. Write `<out>.json` next to the video with
revision, mode, per-segment real and shown seconds, the run id and UTC start/end.

Keep functions small, handle errors, kill children and the server on any exit, remove temp dirs.
Only add this script and, if useful, a short test of the pure speed/label helper. `npm run lint` and
`npm run typecheck` must pass. Do not run the script in live mode. Tight cost cap.
