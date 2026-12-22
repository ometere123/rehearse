# Reference

## Commands

Run each one as `node src/cli.ts <command>`.

| Command | What it does |
|---|---|
| `start --scenario S0 [--seed n] [--mode local\|live]` | Start a run |
| `resume <runId>` | Continue a killed run |
| `status <runId>` | Show its state |
| `report <runId>` | Print the morning report |
| `export <runId> --out <dir>` | Export evidence |
| `verify <dir>` | Check evidence offline |
| `serve [--port n] [--public]` | Start this site |
| `shift --hours n --interval-min n --out <dir>` | Run unattended |

`start` exits with 0 passed, 1 failed, 2 usage error, 3 blocked, 4 unknown.

## Settings

| Variable | Needed for |
|---|---|
| `OPENAI_API_KEY` | Live mode |
| `REHEARSE_BUDGET_USD` | Spend cap, always on. Default `0.50` |
| `TIRION_BIN` | Path to Tirion, for S1 |
| `SONAR_TOKEN`, `SONAR_ORGANIZATION` | The gate on a repair, for S1 |
| `REHEARSE_REPAIR_CAP_USD` | Lower Tirion's $0.10 limit per repair |
| `REHEARSE_PUBLIC` | `1` closes custom input and the operator route |
| `REHEARSE_KV_URL` | Counter store for public live runs |
| `REHEARSE_ALLOWED_ROOT` | One more folder that file paths may use |
| `NODE_USE_ENV_PROXY` | `1` if you are behind an HTTP proxy |

## HTTP

| Request | What it does |
|---|---|
| `GET /healthz` | Health |
| `GET /api/judge/live` | Live availability, usage and limits |
| `POST /api/judge/live` | Start S0, S1, S2 or S3 live |
| `GET /api/judge/live/<runId>` | Progress of a live run |
| `POST /api/judge/verify` | Verify a recorded bundle |
| `POST /api/judge/tamper` | Change a copy, then verify it |
| `GET /api/runs/<runId>` | State of a run |

Requests that change something must come from the same origin.
