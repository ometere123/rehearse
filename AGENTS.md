# REHEARSE — instructions for coding agents

REHEARSE is an overnight recovery crew: it restores a disposable reference service from a backup,
proves business correctness (not just "exit 0"), lets an agent propose a narrow repair through
Tirion, gates it on SonarQube, survives being killed, and writes a morning report.

## Hard rules
- TypeScript, ESM, Node >= 22.18. Run sources directly with `node` (type stripping): use only
  erasable syntax (no enums, no namespaces, no parameter properties), import with `.ts` suffixes,
  `import type` for types.
- No new runtime dependencies beyond `@future-agi/omega-core`. Use `node:sqlite`, `node:http`,
  `node:test`. Dev tools are already declared in package.json.
- Sponsor tools are real: never mock or imitate Omega, Tirion or SonarQube in product code paths.
  Unknown, pending or missing results are failures ("fail closed"), never success.
- Never log, persist or export secrets. Never pass SONAR_TOKEN or GitHub tokens to subprocesses
  that do not need them.
- Never weaken a test, an oracle, a quality gate or a check to make something pass.
- All data is synthetic and fictional.

## Quality (SonarQube "Sonar way" must pass)
- Keep functions small (cognitive complexity <= 15). No duplicated blocks. No unused code.
- Handle every error path; no empty catch. No `any` unless unavoidable.
- Use `execFile`/`spawn` with argument arrays, never a shell string. Spawn executables by ABSOLUTE
  path (`process.execPath`, `/usr/bin/git`, or a path resolved once from a configured variable) —
  SonarQube rule S4036 flags `PATH` lookup as a vulnerability.
- SonarQube also flags: unbounded regex backtracking, `Math.random` for ids, `http://` literals for
  non-local hosts, world-writable temp files (use `mkdtemp`), nested ternaries, and unpinned CI actions.
- Every module gets focused tests in `test/` named `*.test.ts`. New-code coverage must exceed 85%.
- `npm run lint`, `npm run typecheck` and `npm test` must pass before you finish.

## Working style
- Be economical: read only what you need, do not print large files, keep your final answer short.
- Do not commit, push, or change git configuration. The supervisor reviews and commits.
- Omega docs and types: `node_modules/@future-agi/omega-core/dist/*.d.ts`, and (read-only)
  `/home/user/future-agi/omega/docs/public-docs/` and `examples/cookbook/`.
