import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { exportRun } from '../src/evidence/export.ts';
import { generateFixture } from '../src/reference/fixtures.ts';
import { startRun } from '../src/runner/run.ts';
import { startWebServer, type WebServer } from '../src/web/server.ts';

let root = '';
let home = '';
let evidence = '';
let recordedRun = '';
let server: WebServer;
let base = '';
const serverEnvironment: NodeJS.ProcessEnv = { ...process.env, OPENAI_API_KEY: undefined, REHEARSE_OPERATOR_TOKEN: undefined };

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'rehearse-web-test-'));
  home = join(root, 'web-home');
  evidence = join(root, 'evidence');
  const sourceHome = join(root, 'recorded-home');
  mkdirSync(home, { recursive: true });
  mkdirSync(evidence, { recursive: true });
  const fixture = generateFixture({ seed: 19, scenarioId: 'S0', dir: join(root, 'fixture'), referenceClock: '2025-02-01T12:00:00.000Z' });
  const run = await startRun({ spec: fixture.spec, groundTruth: fixture.groundTruth, dirs: { home: sourceHome, backupPath: fixture.backupPath }, mode: 'local' });
  recordedRun = run.runId;
  exportRun(run.runId, join(evidence, run.runId), sourceHome);
  server = await startWebServer({ port: 0, home, evidence, env: serverEnvironment });
  base = server.url;
});

after(async () => {
  if (server) await server.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

function origin(): string { return new URL(base).origin; }
async function request(path: string, init?: RequestInit): Promise<Response> { return fetch(`${base}${path}`, init); }
function postHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { 'content-type': 'application/json', origin: origin(), ...extra };
}

 test('all server-rendered routes have source labels, synthetic scope and security headers', async () => {
  const routes = [
    ['/', 'LIVE'], ['/workspace', 'LIVE'], ['/runs', 'RECORDED REPLAY'],
    [`/runs/${recordedRun}`, 'RECORDED REPLAY'], [`/runs/${recordedRun}/evidence`, 'RECORDED REPLAY'],
    [`/reports/${recordedRun}`, 'RECORDED REPLAY'], [`/reports/shift/${recordedRun}`, 'RECORDED REPLAY'],
    ['/judge', 'LOCAL DETERMINISTIC TEST'], ['/docs', 'LOCAL DETERMINISTIC TEST'],
  ];
  for (const [path, label] of routes) {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    const body = await response.text();
    assert.match(body, new RegExp(label));
    assert.match(body, /Synthetic/);
    assert.match(body, /Skip to content/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  }
  assert.equal(existsSync(join(home, 'journal.db')), false, 'GET page rendering must not create or mutate a missing journal');
  const css = await request('/style.css');
  assert.equal(css.status, 200);
  assert.match(await css.text(), /prefers-color-scheme/);
});

test('recorded bundle APIs verify evidence and provide sequenced events, reports and receipts', async () => {
  const verify = await request('/api/judge/verify', { method: 'POST', headers: postHeaders(), body: JSON.stringify({ runId: recordedRun }) });
  assert.equal(verify.status, 200);
  assert.equal((await verify.json() as { ok: boolean }).ok, true);
  const events = await request(`/api/runs/${recordedRun}/events?after=0`);
  assert.equal(events.status, 200);
  const eventBody = await events.json() as { events: Array<{ seq: number }>; source: string };
  assert.ok(eventBody.events.length > 0);
  assert.equal(eventBody.source, 'RECORDED REPLAY');
  const report = await request(`/api/runs/${recordedRun}/report`);
  assert.equal(report.status, 200);
  assert.match(await report.text(), /runId/);
  const receipt = await request(`/api/runs/${recordedRun}/receipt`);
  assert.equal(receipt.status, 200);
  assert.match(await receipt.text(), /synthetic reference workload only/);
  const reportJson = await request(`/reports/${recordedRun}.json`);
  assert.equal(reportJson.status, 200);
  assert.match(reportJson.headers.get('content-disposition') ?? '', /attachment/);
  const reportMarkdown = await request(`/reports/${recordedRun}.md`);
  assert.equal(reportMarkdown.status, 200);
  const artifact = await request(`/runs/${recordedRun}/evidence/download?file=report.md`);
  assert.equal(artifact.status, 200);
  const unsafe = await request(`/runs/${recordedRun}/evidence/download?file=${encodeURIComponent('../receipt.json')}`);
  assert.equal(unsafe.status, 404);
});

test('hostile report values are escaped rather than interpreted as markup', async () => {
  const path = join(evidence, recordedRun, 'report.json');
  const report = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  report.narrative = '<img src=x onerror="alert(1)">';
  writeFileSync(path, JSON.stringify(report));
  const response = await request(`/reports/${recordedRun}`);
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /&lt;img src=x onerror=/);
  assert.doesNotMatch(body, /<img src=x/);
  const replay = await request(`/runs/${recordedRun}`);
  assert.match(await replay.text(), /verification failed/);
});

test('read keys enforce expiry; cross-origin, read-key writes, live auth and oversized bodies are refused', async () => {
  const original = serverEnvironment.REHEARSE_READ_KEY;
  serverEnvironment.REHEARSE_READ_KEY = 'web-read-secret';
  try {
    assert.equal((await request('/')).status, 401);
    assert.equal((await request('/', { headers: { authorization: 'Bearer incorrect' } })).status, 401);
    assert.equal((await request('/', { headers: { authorization: 'Bearer web-read-secret' } })).status, 200);
    const readWrite = await request('/api/runs', { method: 'POST', headers: postHeaders({ authorization: 'Bearer web-read-secret' }), body: JSON.stringify({ mode: 'local', scenario: 'S0' }) });
    assert.equal(readWrite.status, 403);
    const crossOrigin = await request('/api/runs', { method: 'POST', headers: postHeaders({ origin: 'https://attacker.example' }), body: JSON.stringify({ mode: 'local', scenario: 'S0' }) });
    assert.equal(crossOrigin.status, 403);
    serverEnvironment.REHEARSE_READ_KEY = 'web-read-secret@2000-01-01T00:00:00.000Z';
    assert.equal((await request('/', { headers: { authorization: 'Bearer web-read-secret' } })).status, 401);
    serverEnvironment.REHEARSE_READ_KEY = 'web-read-secret';
    assert.equal((await request('/', { headers: { authorization: 'Bearer web-read-secret@2000-01-01T00:00:00.000Z' } })).status, 401);
  } finally {
    if (original === undefined) delete serverEnvironment.REHEARSE_READ_KEY;
    else serverEnvironment.REHEARSE_READ_KEY = original;
  }
  const noOperator = await request('/api/runs', { method: 'POST', headers: postHeaders(), body: JSON.stringify({ mode: 'live', scenario: 'S0' }) });
  assert.equal(noOperator.status, 401);
  const tooLarge = await request('/api/runs', { method: 'POST', headers: postHeaders(), body: 'x'.repeat(4097) });
  assert.equal(tooLarge.status, 413);
  assert.equal((await request('/api/runs/missing-id')).status, 404);
  assert.equal((await request(`/api/runs/${recordedRun}/events?after=-1`)).status, 400);
});

test('local API launches only bounded fixtures and publishes a readable journal run', async () => {
  const started = await request('/api/runs', { method: 'POST', headers: postHeaders(), body: JSON.stringify({ mode: 'local', scenario: 'S0', seed: 7, rtoMs: 60000, rpoSeconds: 600 }) });
  assert.equal(started.status, 202);
  const { runId } = await started.json() as { runId: string };
  assert.match(runId, /^[a-z0-9-]{6,64}$/);
  let runResponse = await request(`/api/runs/${runId}`);
  for (let attempt = 0; runResponse.status === 404 && attempt < 30; attempt += 1) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    runResponse = await request(`/api/runs/${runId}`);
  }
  assert.equal(runResponse.status, 200);
  const runData = await runResponse.json() as { run: { mode: string }; eventCount: number };
  assert.equal(runData.run.mode, 'local-deterministic');
  assert.ok(runData.eventCount >= 0);
  const bad = await request('/api/runs', { method: 'POST', headers: postHeaders(), body: JSON.stringify({ mode: 'local', scenario: 'S0', target: '/etc/passwd' }) });
  assert.equal(bad.status, 400);
});

 test('workspace describes disabled live prerequisites and judge endpoints stay local', async () => {
  const workspace = await request('/workspace');
  const body = await workspace.text();
  assert.match(body, /Start LIVE run/);
  assert.match(body, /OPENAI_API_KEY is unavailable/);
  assert.match(body, /type="password"/);
  const invalid = await request('/api/judge/run', { method: 'POST', headers: postHeaders(), body: JSON.stringify({ scenario: 'S3' }) });
  assert.equal(invalid.status, 400);
});

