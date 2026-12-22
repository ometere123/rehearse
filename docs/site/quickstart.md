# Quickstart

You need Node.js 22.18 or later. There is no database server and no container to set up.

## 1. Install

```sh
git clone https://github.com/ometere123/rehearse
cd rehearse
npm ci
```

## 2. Rehearse a restore

```sh
node src/cli.ts start --scenario S0 --mode local --json
```

Local mode uses a scripted model, so it is free and gives the same result each time. The last line
of output is JSON with the run id, status and verdict.

## 3. Open the site

```sh
node src/cli.ts serve
```

Then visit `http://127.0.0.1:3000`.

## 4. Pull the plug

```sh
node scripts/pull-the-plug.mjs --mode local
```

This kills the process with SIGKILL straight after the restore, starts a new process, resumes from
the last checkpoint, and verifies the exported evidence.

## Use real agents

Live mode calls a paid model. Set a key and, if you like, a lower cap:

```sh
export OPENAI_API_KEY=...
export REHEARSE_BUDGET_USD=0.05
node src/cli.ts start --scenario S0 --mode live --json
```

Scenario S1 also needs the Tirion executable (`TIRION_BIN`) and a SonarQube Cloud token. S0, S2 and
S3 do not. Every setting is listed in the [Reference](/docs/reference).
