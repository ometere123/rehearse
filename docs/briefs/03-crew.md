# Task 03 — Omega recovery crew, typed operations, budget meter, runner and resume

Builds on `src/journal`, `src/domain`, `src/reference`, `src/recipe`, `src/verify`. Orchestration
MUST be real Omega: `@future-agi/omega-core` (`defineWorkflow`, `AgentWorkflowRunner`, `tool`,
`agent`, `createOmega`, `createProviderFromModel`, `FileOmegaDurableTaskJournalStore`,
`scripted` provider from `@future-agi/omega-core/testing`). Read the d.ts files and
`examples/cookbook/39-crash-safe-workflow`, `.../46-planner-solver-verifier-team`, and
`docs/public-docs/orchestration/workflows*.md`. Verified facts about omega-core 1.9.0:
- A tool is replay-safe on resume only with `annotations: { idempotent: true }`.
- `onEvent` is awaited; `workflow.checkpointed` events carry `checkpoint`; resume with
  `runner.resume(workflow, { input }, { checkpoint })`.
- A custom ModelProvider with only `{ id, supports, generate }` works (no `stream` needed) and
  `generate` returns `usage` {inputTokens, outputTokens, cacheReadInputTokens?, reasoningTokens?}.
- OpenAI calls need env `NODE_USE_ENV_PROXY=1` behind a proxy.

## Files
- `config/prices.json`: USD per 1M tokens with `source`
  `https://developers.openai.com/api/docs/pricing` and `checkedAt` `2026-12-22`:
  gpt-6-luna input 0.10, cachedInput 0.01, output 0.50; gpt-6.1-terra 1.00, 0.05, 5.00.
- `src/budget/meter.ts`: `BudgetMeter` over `journal.recordSpend/totalSpendUsdMicros`;
  cap from `REHEARSE_BUDGET_USD` (default 0.50) across the whole journal. `ensureCanSpend(estimate)`
  throws `BudgetError` when the cap would be exceeded or the model has no price. `meterProvider(inner,
  ...)` wraps a ModelProvider (generate only), enforces before each call, records actual usage after;
  missing usage records a conservative worst case (8k input, 2k output). Never falls back to another
  model or key.
- `src/ops/operation.ts`: `runOperation(ctx, step, { execute, reconcile })` implementing: deterministic
  operationId; `beginOperation` (intent BEFORE effect); committed -> return stored outputs and append
  `operation.replayed`; pending -> `reconcile()` which inspects the real target and answers `done`
  (-> `reconcileOperation`), `not_done` (-> execute) or `ambiguous` (-> throw `BlockedError`);
  after execute call `faultPoint` then commit. `src/ops/fault.ts`: if env
  `REHEARSE_FAULT === 'after-effect:<tool>'` and no marker file `<runDir>/fault-fired`, write the
  marker (fsync) and `process.kill(process.pid, 'SIGKILL')`. This is the deterministic crash-gap test
  hook; document it.
- `src/ops/tools.ts`: typed effects through `runOperation`: `validate_backup`, `restore_snapshot`
  (reconcile with `inspectRestore`), `apply_recipe` (reconcile via meta schema_version),
  `start_service` (ensure-running, in-process), `order_flow` (POST one order to the service with
  Idempotency-Key = operationId; reconcile by looking up the key in the DB, so the application is
  mutated exactly once). Tools are only executable if listed in the validated plan AND in
  `spec.allowedOperations`; they accept no free-form arguments from the model.
- `src/crew/agents.ts`: distinct Omega agents, each with a narrow instruction and `maxTokens` small:
  `planner` (no tools; outputs JSON {steps, rationale}), `recovery` (tools restore_snapshot,
  apply_recipe, start_service, order_flow ONLY; calls them in plan order and reports facts),
  `diagnoser` (no tools; JSON {failedChecks, hypothesis, repairable}), `repair` (no tools; writes the
  repair hypothesis for the coding agent, under 120 words), `reporter` (no tools; <=150 word morning
  note from facts only). Model default `gpt-6-luna` (env `REHEARSE_MODEL`). All tool results and
  check outputs given to agents are labelled untrusted data.
- `src/crew/workflow.ts`: graph `rehearse-graph-v1`: input -> validate(tool) -> planner(agent) ->
  plan_gate(tool) -> recovery(agent) -> verify(tool, deterministic oracle; it first ensures required
  operations exist) -> diagnose(agent) -> repair_brief(agent) -> repair(tool) -> replay(tool) ->
  quality(tool) -> report(agent) -> finalize(tool) -> output. Use conditional edges so that a refused
  backup goes straight to finalize, and a passed verify skips diagnose..quality. `repair`, `replay`
  and `quality` take injected ports `RepairPort` and `QualityPort` (`src/crew/ports.ts`); the default
  ports return `{ state: 'blocked', reason }` (task 04 implements them). Invalid planner output
  blocks the run (free text can never authorise an effect).
- `finalize`: status is derived only from checks/gate state: all checks pass -> `passed`; S1 with a
  candidate that passes replay + gate -> `passed` with verdict `passed_with_candidate` and a
  "needs human approval" action; refused backup -> `blocked`; unknown anything -> `blocked`;
  failed checks without an accepted candidate -> `failed`. Agent prose never changes it.
- `src/runner/run.ts`: `startRun({ spec, groundTruth, dirs, mode, ports })` and
  `resumeRun(runId, ...)`. Layout under `<home>/runs/<runId>/` (spec.json, truth.json, backup/,
  sandbox/, omega-tool-journal.json, artifacts/) with journal at `<home>/journal.db`; `<home>`
  defaults to `.rehearse`. Acquire lease (TTL 15s, heartbeat every 4s); resume waits for a stale
  lease to expire, appends `run.interrupted`/`run.resumed`, loads `latestCheckpoint`, and refuses
  (`BlockedError`) on changed graphVersion, specHash or snapshot. Save every Omega checkpoint to the
  journal (`saveCheckpoint`) BEFORE the next step. Append an event for every workflow step
  start/finish/retry/fail with actor, node id, attempt and duration, redacted.
  `mode: 'live'` requires `OPENAI_API_KEY` (else BlockedError, no silent downgrade);
  `mode: 'local'` uses scripted Omega providers, is labelled `local-deterministic`, and never calls
  paid services. Enforce `spec.deadlineMs` with an AbortSignal.

## Tests (`test/ops.test.ts`, `test/crew.test.ts`, `test/budget.test.ts`, all offline, local mode)
S0 passes; S2 blocked before any restore; S1 fails then blocked (no repair port) and with a fake
TEST-ONLY port passes_with_candidate; a child process run with
`REHEARSE_FAULT=after-effect:restore_snapshot` dies by SIGKILL, `resumeRun` completes, and
`listOperations` shows exactly one committed restore with disposition `reconciled` and exactly one
order created by the order flow; the same for `after-effect:order_flow`; concurrent resume rejected;
changed spec blocks resume; budget cap and unknown model fail closed.

Finish with `npm run lint`, `npm run typecheck`, `npm test` all passing.
