# Safety

If something is unknown, missing or unreachable, it counts as a failure.

## What an agent cannot do

- Choose a file path. Paths come from the server and are confined to allowed folders.
- Use a tool that the recovery spec does not list.
- Mark a check as passed. Checks are plain code.
- Apply a repair. There is no production target, and a repair ends as a candidate.

## What Tirion is given

Tirion works in a temporary folder with three files: the recipe, a schema description and the task.
It can read and edit files there and has no shell, network or browser tool. If it asks for anything
outside that folder, the request is refused and the repair fails.
It is told which checks failed, never the expected answers. Each repair is limited to 14 model
requests, 4 minutes and $0.10; on the public site, $0.007. If it changes any other file, the repair is rejected.

The recipe itself must pass a policy: at most 20 kB and 50 statements, and no `ATTACH`, `DETACH`,
`PRAGMA`, `VACUUM`, `RECURSIVE` or `load_extension`.

## The public live button

![Every public run passes the same guards before a process starts](diagram:guards)

| Guard | Value |
|---|---|
| Scenarios accepted | S0, S1, S2 and S3, with fixed inputs |
| At the same time | 1 run |
| Per run | $0.01 |
| Per UTC day | 25 runs and $0.05 |
| In total | $0.25 |

The full $0.01 is reserved before a run starts and corrected to the real cost afterwards. If the
counter cannot be reached, live runs are refused; if it lost its numbers, they are treated as used up. The page says which limit was hit and when it
resets.

Only S1 is given the SonarQube token, and Tirion never receives it. Custom input and the operator
route are closed on the public server.
