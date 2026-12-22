import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { createSonarQuality } from '../src/quality/sonar.ts';

const roots: string[] = [];
async function prepareScanner(root: string): Promise<{ script: string; marker: string; cacheMarker: string }> {
  const script = join(root, 'node_modules', '@sonar', 'scan', 'bin', 'sonar-scanner.js');
  const marker = join(root, 'revision.txt');
  const cacheMarker = join(root, 'sonar-user-home.txt');
  await mkdir(join(root, 'node_modules', '@sonar', 'scan', 'bin'), { recursive: true });
  const source = `import { mkdirSync, writeFileSync } from 'node:fs';\n`+
    `if (process.env.SONAR_TOKEN !== 'sonar-secret' || process.env.GH_TOKEN !== undefined) process.exit(9);\n`+
    `const revision = process.argv.find((arg) => arg.startsWith('-Dsonar.scm.revision='))?.split('=')[1];\n`+
    `writeFileSync(${JSON.stringify(marker)}, revision ?? '');\nwriteFileSync(${JSON.stringify(cacheMarker)}, process.env.SONAR_USER_HOME ?? '');\nmkdirSync('.scannerwork');\nwriteFileSync('.scannerwork/report-task.txt', 'ceTaskId=task-1\\n');\n`;
  await writeFile(script, source);
  return { script, marker, cacheMarker };
}

async function analyze(mode: 'ok' | 'error' | 'pending' | 'http500' | 'mismatch') {
  const root = await mkdtemp(join(tmpdir(), 'quality-port-test-'));
  roots.push(root);
  const runDir = join(root, 'home', 'runs', 'run-1');
  await mkdir(join(runDir, 'artifacts'), { recursive: true });
  await writeFile(join(runDir, 'artifacts', 'candidate.diff'), 'candidate diff');
  const { script, marker, cacheMarker } = await prepareScanner(root);
  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (mode === 'http500') return new Response('failure', { status: 500 });
    if (url.pathname.endsWith('/api/ce/task')) return Response.json({ task: { status: mode === 'pending' ? 'PENDING' : 'SUCCESS', analysisId: 'analysis-1' } });
    if (url.pathname.endsWith('/api/qualitygates/project_status')) return Response.json({ projectStatus: { status: mode === 'error' ? 'ERROR' : 'OK', conditions: [] } });
    if (url.pathname.endsWith('/api/project_analyses/search')) return Response.json({ analyses: [{ key: 'analysis-1', revision: mode === 'mismatch' ? 'other-sha' : await readFile(marker, 'utf8') }] });
    return Response.json({ issues: [], total: 0 });
  };
  const port = createSonarQuality({ token: 'sonar-secret', projectKey: 'ometere123_rehearse', organization: 'ometere123', scannerScript: script,
    fetch: fetchImpl, pollIntervalMs: 1, maxPollAttempts: 2 });
  const result = await port.quality('INSERT INTO items (sku) VALUES (\'x\');', { runDir, runId: 'run-1' });
  return { result, runDir, root, cacheMarker };
}

afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

test('Sonar candidate analysis passes only for a matching main-branch revision with a clean gate', async () => {
  const { result, root, cacheMarker } = await analyze('ok');
  assert.equal(result.state, 'passed');
  assert.equal(await readFile(cacheMarker, 'utf8'), join(root, 'home', 'sonar-cache'));
  assert.equal(result.gateStatus, 'OK');
  assert.ok(result.revision);
  assert.ok(result.diffHash);
});

test('Sonar gate error fails while pending, HTTP errors, and revision mismatch remain unknown', async () => {
  assert.equal((await analyze('error')).result.state, 'failed');
  assert.equal((await analyze('pending')).result.state, 'unknown');
  assert.equal((await analyze('http500')).result.state, 'unknown');
  assert.equal((await analyze('mismatch')).result.state, 'unknown');
});
