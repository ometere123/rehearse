import { readFileSync } from 'node:fs';
import { startRun } from '../runner/run.ts';

// This process is deliberately killed by the fault hook; it must not host the HTTP server.
const input = JSON.parse(readFileSync(0, 'utf8')) as Parameters<typeof startRun>[0];
await startRun(input);
