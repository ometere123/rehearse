# Recovery operations and resume

The runner writes its operation intent before each external effect. If a process dies after an effect
but before the operation commit, resuming inspects the real target: a matching restored snapshot or
idempotency-keyed order is recorded as reconciled, while an ambiguous state blocks the run.

For deterministic crash-gap testing only, set `REHEARSE_FAULT=after-effect:<tool>` (for example
`after-effect:restore_snapshot` or `after-effect:order_flow`). The first matching effect writes and
fsyncs `<runDir>/fault-fired`, then terminates the process with `SIGKILL`. The marker prevents a
second injected crash when the same run resumes. This hook is not a recovery mode and must not be
set in ordinary operation.
