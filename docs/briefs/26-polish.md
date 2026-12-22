# Task 26 — polish docs and judge pages

Views, CSS and small client changes only (`src/web/views/*`, `src/web/live-client.ts`, `src/web/assets.ts`).

Docs
1. Remove the "LOCAL DETERMINISTIC TEST" badge from docs pages. Put a small eyebrow with the sidebar
   group name (Start, Understand, Check) above the H1. Highlight "Docs" in the top navigation.
2. Code block: dark (`#111c31` background, `#e6edf9` text) rounded box; a slim header row inside it
   with the language on the left and a quiet text Copy button on the right.
3. Tables in docs under 800px: stacked rows must show the column name as a small label above each
   value (`data-label` from the header; leave the label out when the header is empty). No ":" prefix,
   no min-width, nothing cut off.
4. Figure captions wrap normally. Diagrams stay sideways-scrollable on phones, inside a light box.
5. Sidebar and "On this page" links: no underline until hover; current page has a soft pill.
6. In every table of contents and heading, ids must match (share one slug function).

Judge page
7. Title "Judge it yourself", with one line: "Real agents, real kill, no password. Pick one."
8. "Run it live" is the first and biggest thing: three equal cards side by side (stacked on phones).
   Each card has the id, a short title, one sentence and its own button "Run it live":
   - S0 "Clean restore" — "Real agents restore the backup, check the data and write the report."
   - S2 "Corrupt backup" — "One byte is wrong. Watch it get refused before any agent runs."
   - S3 "Pull the plug" — "We really kill the process mid-run. A new one finishes the job."
   Keep the attributes `data-live-scenario`, `data-live-progress`, `data-live-result`, `data-live-caps`.
   Under the cards, one quiet line: "3 of 25 runs used today · $0.0007 of $0.05 · at most $0.01 a run",
   written from the live figures; when a cap is hit, say which one and when it resets.
9. Progress is a timeline: each step a row with a status dot, the plain name (Backup check, Planner,
   Plan check, Recovery agent, Restore, Start service, Test order, Business checks, Facts for report,
   Reporter, Finish), an "agent" chip on Planner, Recovery agent, Diagnoser, Repair brief and Reporter, and the time
   in seconds. Leave out the `input` and `output` nodes. Show steps as they start. For S3, two columns
   (stacked on phones): "Process 1" and "Process 2", with a red row "Killed with SIGKILL, right after
   the restore" at the end of the first and an amber row "Resumed from checkpoint N" at the start of the
   second. In process 1 a step still `started` after the kill reads "interrupted".
10. The result is a coloured panel (green passed, amber blocked, red failed): big result word, then four
    figures: checks passed, agent calls, cost, time. S2 says "Refused. No agent and no restore ran."
    S3 says "1 restore · 1 order · nothing done twice" only when the counts are exactly 1 and 1. Then
    the reporter's note, if any, labelled "Reporter agent wrote", and a link to the run.
11. Lower on the page: recorded runs (S1 first, labelled RECORDED), then the sandbox rehearsals.

Evidence page
12. The receipt becomes a white panel with a two-column table and plain labels, only these rows: Result,
    Checks ("8 passed, 2 failed, 0 unknown"), Checkpoints, Finished (readable UTC), Mode, Code
    revision, Spec digest, Manifest digest; then the limitation as one sentence. No nested lists. The
    H1 is "Evidence" with the short run id beside it. A recorded bundle shows the badge "RECORDED",
    not "LIVE · this server journal". Expected/observed values elsewhere use compact inline
    `name: value` pairs, never nested `<dl>`.

Text comes only from server data; set it with `textContent`. Update tests that assert old markup and
add one for each of 1, 3, 8 and 10. Same limits as before: complexity ≤ 15, no nested ternaries, no new
dependencies. Run lint, typecheck and only `node --test test/web.test.ts test/live.test.ts`; the
supervisor runs the full suite.
