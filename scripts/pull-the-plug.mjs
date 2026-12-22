import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import * as os from 'node:os';
import { join, resolve } from 'node:path';
import { setInterval, setTimeout, clearInterval, clearTimeout } from 'node:timers';
import { DatabaseSync } from 'node:sqlite';

const modeIndex = process.argv.indexOf('--mode');
const mode = modeIndex >= 0 ? process.argv[modeIndex + 1] : 'live';
if (mode !== 'live' && mode !== 'local') throw new TypeError('--mode must be live or local');
const home = mkdtempSync(join(os.tmpdir(), 'rehearse-plug-'));
const runId = randomUUID();
const env = { PATH: process.env.PATH, HOME: process.env.HOME,
  HTTPS_PROXY: process.env.HTTPS_PROXY, HTTP_PROXY: process.env.HTTP_PROXY, NO_PROXY: process.env.NO_PROXY,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY, SONAR_TOKEN: process.env.SONAR_TOKEN,
  SONAR_ORGANIZATION: process.env.SONAR_ORGANIZATION, SONAR_PROJECT_KEY: process.env.SONAR_PROJECT_KEY,
  TIRION_BIN: process.env.TIRION_BIN, NODE_USE_ENV_PROXY: mode === 'live' ? '1' : undefined,
  REHEARSE_FAULT: 'pause-after-effect:restore_snapshot' };
const child = spawn(process.execPath, ['src/cli.ts', 'start', '--scenario', 'S3', '--seed', '41', '--mode', mode, '--home', home, '--id', runId, '--json'], {
  cwd: resolve('.'), env, stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.setEncoding('utf8').on('data', (chunk) => process.stdout.write(chunk));
child.stderr.setEncoding('utf8').on('data', (chunk) => process.stderr.write(chunk));
const marker = join(home, 'runs', runId, 'fault-fired');
let lastEvent = 0;
const timeline = setInterval(() => {
  const journalPath = join(home, 'journal.db');
  if (!existsSync(journalPath)) return;
  const journal = new DatabaseSync(journalPath, { readOnly: true });
  try {
    const events = journal.prepare('SELECT seq, ts, kind, data FROM events WHERE run_id = ? AND seq > ? ORDER BY seq').all(runId, lastEvent);
    for (const event of events) { lastEvent = event.seq; console.log(`[${event.ts}] ${event.kind} ${event.data}`); }
  } catch (error) {
    console.error(`Timeline stream failed: ${error instanceof Error ? error.message : 'unknown journal error'}`);
    clearInterval(timeline);
  } finally { journal.close(); }
}, 100);
await new Promise((resolveWait, reject) => {
  const timeout = setTimeout(() => { clearInterval(timeline); reject(new Error('Restore effect was not reached within six minutes')); }, 360_000);
  const poll = setInterval(() => {
    if (!existsSync(marker)) return;
    clearTimeout(timeout); clearInterval(poll);
    const killedAt = new Date().toISOString();
    console.log(`KILLED pid=${child.pid} at=${killedAt}`);
    child.kill('SIGKILL');
    child.once('close', (code, signal) => { clearInterval(timeline); console.log(`Child ended code=${code} signal=${signal}`); resolveWait(); });
  }, 25);
});
const db = new DatabaseSync(join(home, 'journal.db'), { readOnly: true });
try {
  console.log('Journal operations before resume:', db.prepare('SELECT tool, status, disposition FROM operations WHERE run_id = ? ORDER BY rowid').all(runId));
  console.log('Latest checkpoint:', db.prepare('SELECT checkpoint_id, seq FROM checkpoints WHERE run_id = ? ORDER BY seq DESC LIMIT 1').get(runId));
} finally { db.close(); }
const resumed = spawn(process.execPath, ['src/cli.ts', 'resume', runId, '--home', home, '--mode', mode, '--json'], {
  cwd: resolve('.'), env: { ...env, REHEARSE_FAULT: undefined }, stdio: 'inherit',
});
console.log(`RESUMED pid=${resumed.pid} at=${new Date().toISOString()}`);
const code = await new Promise((resolveExit, reject) => {
  resumed.once('error', reject);
  resumed.once('close', (status) => resolveExit(status ?? 1));
});
const ledger = new DatabaseSync(join(home, 'journal.db'), { readOnly: true });
try {
  const operations = ledger.prepare('SELECT tool, status, disposition, outputs FROM operations WHERE run_id = ? ORDER BY rowid').all(runId);
  console.log(`\nOperation ledger for ${runId}:`, operations);
  const counts = ledger.prepare("SELECT tool, COUNT(*) AS committed FROM operations WHERE run_id = ? AND status = 'committed' AND tool IN ('restore_snapshot', 'order_flow') GROUP BY tool").all(runId);
  console.log('Committed restore/order counts:', counts);
  const countByTool = new Map(counts.map((entry) => [entry.tool, Number(entry.committed)]));
  if (Number(code) !== 0 || countByTool.get('restore_snapshot') !== 1 || countByTool.get('order_flow') !== 1) {
    process.exitCode = Number(code) || 1;
  }
} finally { ledger.close(); }
const toolJournalPath = join(home, 'runs', runId, 'omega-tool-journal.json');
const toolJournalRecords = readFileSync(toolJournalPath, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
const toolNodeRecords = toolJournalRecords.filter((record) => record.taskId === runId && record.stepKind === 'activity' &&
  typeof record.metadata?.workflowNodeId === 'string');
const journaledNodeIds = new Set(toolNodeRecords.map((record) => record.metadata.workflowNodeId));
console.log('Omega tool-node records:', [...journaledNodeIds]);
if (!['restore', 'start_service', 'order_flow'].every((nodeId) => journaledNodeIds.has(nodeId))) process.exitCode = 1;
const bundle = join(home, 'bundle');
const exported = await new Promise((resolveExit, reject) => {
  const proc = spawn(process.execPath, ['src/cli.ts', 'export', runId, '--out', bundle, '--home', home], { cwd: resolve('.'), env, stdio: 'inherit' });
  proc.once('error', reject);
  proc.once('close', (status) => resolveExit(status ?? 1));
});
const verified = exported === 0 ? await new Promise((resolveExit, reject) => {
  const proc = spawn(process.execPath, ['src/cli.ts', 'verify', bundle, '--run-id', runId], { cwd: resolve('.'), env, stdio: 'inherit' });
  proc.once('error', reject);
  proc.once('close', (status) => resolveExit(status ?? 1));
}) : 1;
console.log(`Evidence bundle: ${bundle}`);
if (exported !== 0 || verified !== 0) process.exitCode = 1;
console.log(`Run ${runId} resumed; journal stored at ${home}`);
