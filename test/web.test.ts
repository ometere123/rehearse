import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import { exportRun } from '../src/evidence/export.ts';
import { canonicalJson, sha256 } from '../src/domain/canonical.ts';
import { verifyBundle } from '../src/evidence/verify.ts';
import { generateFixture } from '../src/reference/fixtures.ts';
import { startRun } from '../src/runner/run.ts';
import { openJournal } from '../src/journal/journal.ts';
import { startWebServer, type WebServer } from '../src/web/server.ts';
import { JS } from '../src/web/assets.ts';
import { DOCS_CSS } from '../src/web/views/docs.ts';
import { renderMarkdown } from '../src/web/markdown.ts';
import { sourceLabel } from '../src/web/source.ts';
import { judgeView } from '../src/web/views/judge.ts';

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
  mkdirSync(join(evidence, 'shift-01'));
  writeFileSync(join(evidence, 'shift-01', 'shift-summary.json'), JSON.stringify({ stopped: null, segments: 1 }));
  writeFileSync(join(evidence, 'shift-01', 'shift.ndjson'), '');
  writeFileSync(join(evidence, 'shift-01', 'audit.json'), JSON.stringify({ totals: { cycles: 9, duplicateEffects: 0 } }));
  writeFileSync(join(evidence, 'shift-01', 'NOTES.md'), 'Supervisor note <script>must stay text</script>');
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

test('docs use the shared heading slug, labeled narrow tables, and code-block header', async () => {
  const response = await request('/docs/evidence');
  const body = await response.text();
  assert.match(body, /<p class="docs-eyebrow">Check<\/p>/);
  assert.match(body, /<h2 id="what-is-in-a-bundle">What is in a bundle<\/h2>/);
  assert.match(body, /href="#what-is-in-a-bundle"/);
  assert.match(body, /docs-code-header"><span>sh<\/span><button[^>]*>Copy<\/button>/);
  const rendered = renderMarkdown('| Name |  |\n|---|---|\n| one | value |');
  assert.match(rendered, /<td data-label="Name">one<\/td>/);
  assert.match(rendered, /<td data-label="">value<\/td>/);
  assert.match(DOCS_CSS, /max-width:799px/);
  assert.ok(DOCS_CSS.includes('td[data-label=""]::before{content:none}'));
  assert.doesNotMatch(DOCS_CSS, /min-width:36rem/);
});

test('judge live cards lead with S1 and describe S0, S2 and S3; recorded S1 stays first', () => {
  const html = judgeView([
    { id: 'run-s0-12345678', scenario: 'S0', scenarioName: 'Clean', verdict: 'passed', checks: [], demonstrates: 'restore' },
    { id: 'run-s1-12345678', scenario: 'S1', scenarioName: 'Repair', verdict: 'passed', checks: [], demonstrates: 'repair' },
  ], undefined, true);
  assert.ok(html.indexOf('data-live-scenario="S1"') < html.indexOf('data-live-scenario="S0"'));
  assert.ok(html.includes('Wrong prices, exit 0</h3>'));
  assert.ok(html.includes('Clean restore</h3><p>Real agents restore the backup, check the data and write the report.</p>'));
  assert.ok(html.includes('Corrupt backup</h3><p>One byte is wrong. Watch it get refused before any agent runs.</p>'));
  assert.ok(html.includes('Pull the plug</h3><p>We really kill the process mid-run. A new one finishes the job.</p>'));
  assert.equal((html.match(/>Run it live<\/button>/g) ?? []).length, 4);
  assert.equal((html.match(/data-live-scenario=/g) ?? []).length, 4);
  assert.ok(html.indexOf('S1 · Repair') < html.indexOf('S0 · Clean'));
  assert.ok(html.indexOf('Recorded reference runs') < html.indexOf('Fresh sandbox rehearsal'));
});

test('judge verification status is scoped to each recorded-run card', () => {
  const html = judgeView([{ id: 'run-12345678', scenario: 'S0', scenarioName: 'Reference', verdict: 'passed',
    checks: [], demonstrates: 'Synthetic evidence' }]);
  assert.match(html, /Verify this evidence[\s\S]*?role="status" aria-live="polite" data-live-status/);
  assert.match(html, /Tamper a copy and verify again[\s\S]*?role="status" aria-live="polite" data-live-status/);
  assert.match(html, /Fresh sandbox rehearsal[\s\S]*?role="status" aria-live="polite" data-live-status/);
});

test('a published live run is labelled as a recording and shows its real runtime', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'rehearse-recorded-label-'));
  const recordings = await startWebServer({ port: 0, home: temp, evidence: join(process.cwd(), 'evidence/recorded') });
  try {
    const id = 'e0ad6810-5712-4c8e-8e25-258ab327a6f5';
    for (const path of [`/runs?search=${id}`, `/runs/${id}`, `/reports/${id}`, `/api/runs/${id}/events`]) {
      const body = await (await fetch(`${recordings.url}${path}`)).text();
      assert.match(body, /RECORDED · live agents/, path);
      assert.doesNotMatch(body.replace(/<option[^]*?<\/option>/g, ''), /LIVE · this server journal/, path);
    }
    const report = await (await fetch(`${recordings.url}/reports/${id}`)).text();
    assert.match(report, /Runtime: 59\.7 s/);
  } finally {
    await recordings.close();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('run source labels are determined only by the recorded mode', () => {
  assert.equal(sourceLabel('local-deterministic'), 'LOCAL DETERMINISTIC · sandbox fixture');
  assert.equal(sourceLabel('live'), 'LIVE · this server journal');
  assert.equal(sourceLabel('unexpected'), 'UNKNOWN SOURCE');
  assert.equal(sourceLabel(undefined), 'UNKNOWN SOURCE');
});

test('judge completion renders a run link and committed ledger counts with DOM APIs', async () => {
  type MockElement = { href: string; textContent: string; dataset: Record<string, string>; children: MockElement[]; append(...children: MockElement[]): void };
  type Listener = () => Promise<void> | void;
  const status: MockElement = { href: '', textContent: '', dataset: {}, children: [], append(...children) { this.children.push(...children); } };
  let ready: Listener | undefined;
  let click: Listener | undefined;
  const operations = [
    { operationTool: 'restore_snapshot', operationStatus: 'committed', operationDisposition: 'executed' },
    { operationTool: 'restore_snapshot', operationStatus: 'committed', operationDisposition: 'reconciled' },
    { operationTool: 'order_flow', operationStatus: 'failed', operationDisposition: 'executed' },
    { operationTool: 'order_flow', operationStatus: 'committed', operationDisposition: 'reconciled' },
  ].map((dataset) => ({ dataset }));
  const button = {
    dataset: { action: 'run', endpoint: '/api/judge/run', payload: '{}' }, disabled: false,
    addEventListener(name: string, listener: Listener) { if (name === 'click') click = listener; },
  };
  const document = {
    addEventListener(name: string, listener: Listener) { if (name === 'DOMContentLoaded') ready = listener; },
    querySelector(selector: string) { return selector === '[data-live-status]' ? status : null; },
    querySelectorAll(selector: string) { return selector === '[data-action]' ? [button] : []; },
    createElement(name: string): MockElement {
      assert.ok(name === 'a' || name === 'p');
      const element: MockElement = { href: '', textContent: '', dataset: {}, children: [], append(...children) { this.children.push(...children); } };
      return element;
    },
  };
  class FakeDOMParser {
    parseFromString() { return { querySelectorAll: () => operations }; }
  }
  const fetchCalls: string[] = [];
  const sandbox: Record<string, unknown> = {
    document,
    DOMParser: FakeDOMParser,
    fetch: async (url: string) => {
      fetchCalls.push(url);
      if (url === '/api/judge/run') return { ok: true, json: async () => ({ runId: 'sandbox-run-01' }) };
      if (url === '/api/runs/sandbox-run-01') return { ok: true, json: async () => ({ run: { status: 'passed' }, eventCount: 8 }) };
      return { ok: true, text: async () => '<section><ol></ol></section>' };
    },
  };
  runInNewContext(JS, sandbox);
  assert.ok(ready);
  ready();
  assert.ok(click);
  await click();
  assert.deepEqual(fetchCalls, ['/api/judge/run', '/api/runs/sandbox-run-01', '/runs/sandbox-run-01']);
  assert.equal(status.children[0]?.children[0]?.href, '/runs/sandbox-run-01');
  assert.equal(status.children[0]?.children[0]?.textContent, 'Open completed run');
  assert.equal(status.children[1]?.textContent,
    'Committed restore_snapshot: 2 (executed 1, reconciled 1) · Committed order_flow: 1 (executed 0, reconciled 1)');
});

test('unfinished journal runs render as pending across pages and API', async () => {
  const pendingHome = join(root, 'pending-home');
  const pendingEvidence = join(root, 'pending-evidence');
  mkdirSync(pendingEvidence);
  const pendingRun = 'pending-run-01';
  const fixture = generateFixture({ seed: 29, scenarioId: 'S0', dir: join(root, 'pending-fixture'), referenceClock: '2025-02-01T12:00:00.000Z' });
  mkdirSync(join(pendingHome, 'runs', pendingRun), { recursive: true });
  writeFileSync(join(pendingHome, 'runs', pendingRun, 'spec.json'), JSON.stringify(fixture.spec));
  const journal = openJournal(join(pendingHome, 'journal.db'));
  journal.createRun({ runId: pendingRun, specHash: 'pending-spec-hash', graphVersion: 'test', mode: 'local-deterministic', scenarioId: 'S0', timeBudgetMs: 60000, revision: 'test' });
  journal.close();
  const pendingServer = await startWebServer({ port: 0, home: pendingHome, evidence: pendingEvidence, env: serverEnvironment });
  try {
    const pendingRequest = (path: string) => fetch(`${pendingServer.url}${path}`);
    for (const path of ['/runs', `/runs/${pendingRun}`, `/runs/${pendingRun}/evidence`, `/reports/${pendingRun}`, `/api/runs/${pendingRun}`, `/api/runs/${pendingRun}/report`]) {
      const response = await pendingRequest(path);
      assert.equal(response.status, 200, path);
      const body = await response.text();
      if (path === '/runs') {
        assert.match(body, new RegExp(`<a href="/runs/${pendingRun}">${pendingRun}</a>[\\s\\S]*?pending`));
        assert.doesNotMatch(body, new RegExp(`<a href="/runs/${pendingRun}">${pendingRun}</a>[\\s\\S]*?passed`));
      } else assert.doesNotMatch(body, /passed/i, path);
      if (path === `/runs/${pendingRun}`) assert.match(body, /pending/i);
      if (path === `/reports/${pendingRun}`) assert.match(body, /pending/i);
      if (path === `/api/runs/${pendingRun}`) {
        assert.match(body, /"status":"running"/);
        assert.match(body, /"verdict":"pending"/);
      }
      if (path === `/api/runs/${pendingRun}/report`) assert.match(body, /"verdict":"pending"/);
    }
  } finally { await pendingServer.close(); }
});

test('health check responds without evidence or journal access', async () => {
  const response = await request('/healthz');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test('all server-rendered routes have source labels, synthetic scope and security headers', async () => {
  const routes = [
    ['/', 'What happened on a real run'], ['/workspace', 'LIVE'], ['/runs', 'LOCAL DETERMINISTIC'],
    [`/runs/${recordedRun}`, 'LOCAL DETERMINISTIC'], [`/runs/${recordedRun}/evidence`, 'RECORDED'],
    [`/reports/${recordedRun}`, 'LOCAL DETERMINISTIC'], ['/reports/shift/shift-01', 'RECORDED REPLAY'],
    ['/judge', 'LOCAL DETERMINISTIC TEST'], ['/docs', 'Start'],
    ...['overview', 'quickstart', 'architecture', 'scenarios', 'safety', 'evidence', 'limits', 'reference'].map((name) => [`/docs/${name}`, ['overview', 'quickstart'].includes(name) ? 'Start' : ['architecture', 'scenarios', 'safety'].includes(name) ? 'Understand' : 'Check']),
  ];
  for (const [path, label] of routes) {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    const body = await response.text();
    assert.match(body, new RegExp(label));
    assert.match(body, /Synthetic/);
    assert.match(body, /Skip to content/);
    if (path.startsWith('/docs')) {
      assert.match(body, /aria-current="page"/);
      assert.match(body, /<a href="\/docs" aria-current="page">Docs<\/a>/);
      assert.doesNotMatch(body, /LOCAL DETERMINISTIC TEST/);
      assert.match(body, /<p class="docs-eyebrow">(?:Start|Understand|Check)<\/p>/);
    }
    if (['/judge', '/workspace', `/runs/${recordedRun}`, `/runs/${recordedRun}/evidence`, `/reports/${recordedRun}`, '/reports/shift/shift-01'].includes(path)) {
      assert.doesNotMatch(body, /<pre\b[^>]*>\s*\{/);
    }
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  }
  assert.equal((await request('/docs/not-a-page')).status, 404);
  const docsHome = await request('/docs');
  assert.match(await docsHome.text(), /Start[\s\S]*Understand[\s\S]*Check/);
  const homeTitle = await (await request('/')).text();
  assert.match(homeTitle, /<title>Overnight recovery crew · REHEARSE<\/title>/);
  assert.doesNotMatch(homeTitle, /<title>REHEARSE[^<]*REHEARSE/);
  assert.equal(existsSync(join(home, 'journal.db')), false, 'GET page rendering must not create or mutate a missing journal');
  const shift = await request('/reports/shift/shift-01');
  const shiftBody = await shift.text();
  assert.match(shiftBody, /In progress/);
  assert.match(shiftBody, /Independent audit totals/);
  assert.match(shiftBody, /duplicateEffects/);
  assert.match(shiftBody, /Supervisor notes/);
  assert.match(shiftBody, /&lt;script&gt;/);
  assert.doesNotMatch(shiftBody, /<script>must stay text/);
  const recordShift = async (summary: object): Promise<string> => {
    writeFileSync(join(evidence, 'shift-01', 'shift-summary.json'), JSON.stringify(summary));
    return (await request('/reports/shift/shift-01')).text();
  };
  assert.match(await recordShift({ stopped: null, endedAt: '2026-12-22T10:33:45.519Z' }), /Not stopped early · recorded until 2026-12-22 10:33 UTC/);
  assert.match(await recordShift({ stopped: 'SIGTERM', endedAt: '2026-12-22T10:33:45.519Z' }), /Stopped: SIGTERM/);
  assert.equal((await request('/reports/shift/missing-id')).status, 404);
  const css = await request('/style.css');
  assert.equal(css.status, 200);
  const styles = await css.text();
  assert.match(styles, /prefers-color-scheme/);
  assert.match(styles, /--accent:#245f9e/);
  assert.match(styles, /aria-current/);
  const homeResponse = await request('/');
  const homeBody = await homeResponse.text();
  assert.match(homeBody, /What happened on a real run/);
  assert.match(homeBody, /No verified recorded S1 bundle is available/);
  assert.match(homeBody, /Four situations it rehearses/);
  assert.match(homeBody, /How a night goes/);
  assert.match(homeBody, /Why exit 0 is not proof/);
  assert.match(homeBody, /9<\/strong>\s*<span>shift cycles recorded/);
  assert.match(homeBody, /1<\/strong>\s*<span>recorded bundles that verify/);
  assert.match(homeBody, /<svg class="mark"/);
  assert.match(homeBody, /Open shift report/);
  assert.match(homeBody, /Open the evidence/);
  assert.match(homeBody, /github.com\/ometere123\/rehearse/);
  assert.match(homeBody, /SonarQube dashboard/);
  const runsBody = await (await request('/runs')).text();
  assert.match(runsBody, /Open shift report/);
  const judgeBody = await (await request('/judge')).text();
  assert.match(judgeBody, /<h1>Judge it yourself<\/h1>/);
  assert.match(judgeBody, /Real agents, real kill, no password\. Pick one\./);
  assert.match(judgeBody, /S0 · Baseline restore/);
  assert.match(judgeBody, /Demonstrates:/);
  assert.match(judgeBody, /\/evidence/);
  assert.match(judgeBody, /\/reports\//);
  assert.match(judgeBody, /Tamper a copy and verify again/);
  assert.match(judgeBody, /Open shift report/);
  const appScript = await request('/app.js');
  const scriptBody = await appScript.text();
  assert.match(scriptBody, /showSandboxResult/);
  assert.match(scriptBody, /createElement\('a'\)/);
  assert.match(scriptBody, /data-operation-tool/);
  assert.doesNotMatch(scriptBody, /\.innerHTML\s*=/);
});

test('landing repair story renders only verified S1 evidence details', async () => {
  const storyRoot = join(root, 's1-story-evidence');
  mkdirSync(storyRoot, { recursive: true });
  cpSync(join('evidence', 'recorded', 'live-s1-repair'), join(storyRoot, 'live-s1-repair'), { recursive: true });
  const storyServer = await startWebServer({ port: 0, home: join(root, 's1-story-home'), evidence: storyRoot, env: serverEnvironment });
  try {
    const response = await fetch(`${storyServer.url}/`);
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /Restore exited cleanly/);
    assert.match(body, /health 200/);
    assert.match(body, /data_digest, order_total_invariant/);
    assert.match(body, /CAST\(total AS INTEGER\)/);
    assert.match(body, /CAST\(ROUND\(total \* 100\) AS INTEGER\)/);
    assert.match(body, /\+4 more changed lines in this patch/);
    assert.doesNotMatch(body, /CAST\(price AS INTEGER\)/);
    assert.match(body, /30\/30 checks passed/);
    assert.match(body, /SonarQube<\/strong><p>passed/);
    assert.match(body, /waits for human approval/);
  } finally { await storyServer.close(); }
});

test('bundle verification cache invalidates on file changes and additions', async () => {
  const bundle = join(evidence, recordedRun);
  const artifact = join(bundle, 'report.md');
  const original = readFileSync(artifact);
  await request('/');
  try {
    writeFileSync(artifact, Buffer.concat([original, Buffer.from('tamper')]));
    assert.match(await (await request(`/runs/${recordedRun}`)).text(), /verification failed/);
    writeFileSync(artifact, original);
    await request(`/runs/${recordedRun}`);
    const added = join(bundle, 'unexpected.txt');
    writeFileSync(added, 'new file');
    assert.match(await (await request(`/runs/${recordedRun}`)).text(), /verification failed/);
    rmSync(added);
    assert.doesNotMatch(await (await request(`/runs/${recordedRun}`)).text(), /verification failed/);
  } finally { writeFileSync(artifact, original); rmSync(join(bundle, 'unexpected.txt'), { force: true }); }
});

test('run history filters and searches live and recorded sources on the server', async () => {
  const response = await request(`/runs?source=${encodeURIComponent('LOCAL DETERMINISTIC · sandbox fixture')}&search=${recordedRun}&scenario=S0`);
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /name="search"/);
  assert.match(body, /name="status"/);
  assert.match(body, /name="scenario"/);
  assert.match(body, /name="source"/);
  assert.match(body, new RegExp(recordedRun));
  assert.match(body, /LOCAL DETERMINISTIC · sandbox fixture/);
  const run = await request(`/runs/${recordedRun}`);
  const runBody = await run.text();
  assert.match(runBody, /S0 · Baseline restore/);
  assert.match(runBody, /Checkpoint: [0-9]+/);
  assert.doesNotMatch(runBody, /Scenario unknown · created recorded/);
  assert.match(runBody, /Business checks/);
  assert.match(runBody, /Workflow/);
  assert.match(runBody, /Operations ledger/);
  assert.match(runBody, /<th>Step<\/th>[\s\S]*?<td data-label="Step">validate<\/td>/);
  assert.match(runBody, /Raw recorded events/);
  const noMatch = await request('/runs?search=not-a-run-id');
  assert.match(await noMatch.text(), /No matching records/);
  const hostile = await request('/runs?search=%3Cscript%3E');
  const hostileBody = await hostile.text();
  assert.match(hostileBody, /value="&lt;script&gt;"/);
  assert.doesNotMatch(hostileBody, /<script>/);
});

test('nested cycle exports are discovered in run history', async () => {
  const source = join(evidence, recordedRun);
  const nestedId = 'cycle-run-08a';
  const nested = join(evidence, 'night-shift', 'cycles', 'segment-01', nestedId);
  mkdirSync(join(nested, '..'), { recursive: true });
  cpSync(source, nested, { recursive: true });
  const manifestPath = join(nested, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
  manifest.runId = nestedId;
  writeFileSync(manifestPath, JSON.stringify(manifest));
  try {
    const response = await request(`/runs?search=${nestedId}&source=${encodeURIComponent('LOCAL DETERMINISTIC · sandbox fixture')}`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), new RegExp(nestedId));
  } finally {
    rmSync(join(evidence, 'night-shift'), { recursive: true, force: true });
  }
});

test('recorded bundle APIs verify evidence and provide sequenced events, reports and receipts', async () => {
  await request('/');
  const reportPath = join(evidence, recordedRun, 'report.json');
  const reportBytes = readFileSync(reportPath);
  writeFileSync(reportPath, Buffer.concat([reportBytes, Buffer.from('\n')]));
  const staleVerify = await request('/api/judge/verify', { method: 'POST', headers: postHeaders(), body: JSON.stringify({ runId: recordedRun }) });
  assert.equal((await staleVerify.json() as { ok: boolean }).ok, false);
  writeFileSync(reportPath, reportBytes);
  const verify = await request('/api/judge/verify', { method: 'POST', headers: postHeaders(), body: JSON.stringify({ runId: recordedRun }) });
  assert.equal(verify.status, 200);
  const verification = await verify.json() as { ok: boolean; problems: string[]; publishedDigest: string };
  assert.equal(verification.ok, true);
  assert.equal(verification.publishedDigest, 'not published');
  assert.deepEqual(verification.problems, []);
  const tamper = await request('/api/judge/tamper', { method: 'POST', headers: postHeaders(), body: JSON.stringify({ runId: recordedRun }) });
  assert.equal(tamper.status, 200);
  const rejected = await tamper.json() as { ok: boolean; problems: string[] };
  assert.equal(rejected.ok, false);
  assert.ok(rejected.problems.length > 0);
  const original = await request('/api/judge/verify', { method: 'POST', headers: postHeaders(), body: JSON.stringify({ runId: recordedRun }) });
  assert.equal((await original.json() as { ok: boolean }).ok, true);
  const events = await request(`/api/runs/${recordedRun}/events?after=0`);
  assert.equal(events.status, 200);
  const eventBody = await events.json() as { events: Array<{ seq: number }>; source: string };
  assert.ok(eventBody.events.length > 0);
  assert.equal(eventBody.source, 'LOCAL DETERMINISTIC · sandbox fixture');
  const report = await request(`/api/runs/${recordedRun}/report`);
  assert.equal(report.status, 200);
  assert.match(await report.text(), /runId/);
  const receipt = await request(`/api/runs/${recordedRun}/receipt`);
  assert.equal(receipt.status, 200);
  assert.match(await receipt.text(), /synthetic reference workload only/);
  const evidencePage = await request(`/runs/${recordedRun}/evidence`);
  const evidenceBody = await evidencePage.text();
  assert.match(evidenceBody, /Provenance and scope/);
  assert.match(evidenceBody, /Graph version/);
  assert.match(evidenceBody, /<h1>Evidence<\/h1><span class="heading-aside">/);
  assert.match(evidenceBody, /<span class="source">RECORDED<\/span>/);
  assert.doesNotMatch(evidenceBody, /LIVE · this server journal/);
  assert.equal((evidenceBody.match(/<th scope="row">/g) ?? []).length, 8);
  assert.match(evidenceBody, /Checks<\/th><td>\d+ passed, \d+ failed, \d+ unknown<\/td>/);
  assert.match(evidenceBody, /Finished<\/th><td>[^<]+ UTC<\/td>/);
  assert.match(evidenceBody, /receipt-limitation/);
  assert.match(evidenceBody, /All workload data and measurements are synthetic\./);
  assert.doesNotMatch(evidenceBody, /Hashes prove integrity/);
  assert.match(evidenceBody, /Receipt/);
  assert.match(evidenceBody, /SHA-256/);
  assert.match(evidenceBody, /Download/);
  assert.match(evidenceBody, /SonarQube/);
  const reportPage = await request(`/reports/${recordedRun}`);
  const reportBody = await reportPage.text();
  assert.match(reportBody, /Needs you/);
  assert.match(reportBody, new RegExp(`S0 · Baseline restore · ${recordedRun.slice(0, 8)}`));
  assert.match(reportBody, /<h2[^>]*>Limits<\/h2>/);
  assert.match(reportBody, /Written by a model\. The answers above come from recorded checks\./);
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
    const unauthorized = await request('/');
    assert.equal(unauthorized.status, 401);
    const unauthorizedBody = await unauthorized.text();
    assert.match(unauthorizedBody, /401 · Unauthorized/);
    assert.match(unauthorizedBody, /role="alert"/);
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
  assert.equal((await request('/runs/missing-id')).status, 404);
  assert.equal((await request('/runs/missing-id/evidence')).status, 404);
  const notFound = await request('/missing-page');
  assert.equal(notFound.status, 404);
  assert.match(await notFound.text(), /404 · Not found/);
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
  let runData = await runResponse.json() as { run: { mode: string; status: string }; eventCount: number };
  for (let attempt = 0; !['passed', 'failed', 'blocked', 'unknown'].includes(runData.run.status) && attempt < 100; attempt += 1) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    runResponse = await request(`/api/runs/${runId}`);
    runData = await runResponse.json() as typeof runData;
  }
  assert.equal(runData.run.mode, 'local-deterministic');
  assert.equal(runData.run.status, 'passed');
  assert.ok(runData.eventCount > 0);
  const runPage = await request(`/runs/${runId}`);
  const runPageBody = await runPage.text();
  assert.match(runPageBody, /LOCAL DETERMINISTIC · sandbox fixture/);
  assert.match(runPageBody, /Checkpoint: [0-9]+/);
  assert.doesNotMatch(runPageBody, /Checkpoint: not recorded/);
  const events = await request(`/api/runs/${runId}/events`);
  assert.equal((await events.json() as { source: string }).source, 'LOCAL DETERMINISTIC · sandbox fixture');
  for (const [mode, label] of [
    ['local-deterministic', 'LOCAL DETERMINISTIC · sandbox fixture'],
    ['live', 'LIVE · this server journal'],
    ['other', 'UNKNOWN SOURCE'],
  ]) {
    const db = new DatabaseSync(join(home, 'journal.db'));
    try { db.prepare('UPDATE runs SET mode=? WHERE run_id=?').run(mode, runId); } finally { db.close(); }
    assert.match(await (await request(`/runs/${runId}`)).text(), new RegExp(label));
    assert.match(await (await request(`/reports/${runId}`)).text(), new RegExp(label));
    assert.match(await (await request(`/runs/${runId}/evidence`)).text(), new RegExp(label));
    assert.equal((await (await request(`/api/runs/${runId}/events`)).json() as { source: string }).source, label);
    const filtered = await request(`/runs?source=${encodeURIComponent(label)}&search=${runId}`);
    assert.match(await filtered.text(), new RegExp(runId));
  }
  const db = new DatabaseSync(join(home, 'journal.db'));
  try { db.prepare("UPDATE runs SET mode='local-deterministic' WHERE run_id=?").run(runId); } finally { db.close(); }
  const bad = await request('/api/runs', { method: 'POST', headers: postHeaders(), body: JSON.stringify({ mode: 'local', scenario: 'S0', target: '/etc/passwd' }) });
  assert.equal(bad.status, 400);
});

test('judge verify rejects an internally re-hashed published bundle with a changed receipt digest', async () => {
  const source = join('evidence', 'recorded', 'live-s0-clean');
  const publishedServer = await startWebServer({ port: 0, home: join(root, 'published-home'), evidence: join('evidence', 'recorded'), env: serverEnvironment });
  try {
    const receipt = JSON.parse(readFileSync(join(source, 'receipt.json'), 'utf8')) as { runId: string };
    const response = await fetch(`${publishedServer.url}/api/judge/verify`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: publishedServer.url },
      body: JSON.stringify({ runId: receipt.runId }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { ok: boolean; publishedDigest: string };
    assert.equal(result.ok, true);
    assert.equal(result.publishedDigest, 'match');
  } finally { await publishedServer.close(); }
  const copyRoot = join(root, 'rehashed-published-evidence');
  const copy = join(copyRoot, 'live-s0-clean');
  mkdirSync(copyRoot, { recursive: true });
  cpSync(source, copy, { recursive: true });
  const manifestPath = join(copy, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { runId: string; artifacts: Array<{ path: string; sha256: string; bytes: number }> };
  const reportPath = join(copy, 'report.md');
  writeFileSync(reportPath, `${readFileSync(reportPath, 'utf8')}\nEdited and fully re-hashed.\n`);
  const reportEntry = manifest.artifacts.find((entry) => entry.path === 'report.md');
  assert.ok(reportEntry);
  const reportBytes = readFileSync(reportPath);
  reportEntry.sha256 = sha256(reportBytes);
  reportEntry.bytes = reportBytes.byteLength;
  const manifestBytes = Buffer.from(`${canonicalJson(manifest)}\n`);
  writeFileSync(manifestPath, manifestBytes);
  const receiptPath = join(copy, 'receipt.json');
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as Record<string, unknown>;
  receipt.manifestSha256 = sha256(manifestBytes);
  writeFileSync(receiptPath, `${canonicalJson(receipt)}\n`);
  assert.equal(verifyBundle(copy).ok, true);
  const trustServer = await startWebServer({ port: 0, home: join(root, 'published-check-home'), evidence: copyRoot, env: serverEnvironment });
  try {
    const response = await fetch(`${trustServer.url}/api/judge/verify`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: trustServer.url },
      body: JSON.stringify({ runId: manifest.runId }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { ok: boolean; publishedDigest: string; problems: string[] };
    assert.equal(result.ok, false);
    assert.equal(result.publishedDigest, 'mismatch');
    assert.ok(result.problems.includes('canonical receipt digest does not match expected value'));
  } finally { await trustServer.close(); }
});

test('public mode rate-limits evidence work, cools down runs and caps retained sandbox runs', async () => {
  const cappedHome = join(root, 'capped-public-home');
  const runRoot = join(cappedHome, 'runs');
  mkdirSync(runRoot, { recursive: true });
  for (let index = 0; index < 50; index += 1) mkdirSync(join(runRoot, `sandbox-run-${String(index).padStart(2, '0')}`));
  const capped = await startWebServer({ port: 0, home: cappedHome, evidence, public: true, env: serverEnvironment });
  try {
    const response = await fetch(`${capped.url}/api/judge/run`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: capped.url },
      body: JSON.stringify({ scenario: 'S0', seed: 1 }),
    });
    assert.equal(response.status, 429);
  } finally { await capped.close(); }

  const publicServer = await startWebServer({ port: 0, home: join(root, 'limited-public-home'), evidence, public: true, env: serverEnvironment });
  try {
    const post = (path: string, body: object) => fetch(`${publicServer.url}${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: publicServer.url }, body: JSON.stringify(body),
    });
    assert.equal((await post('/api/judge/run', { scenario: 'S0', seed: 1 })).status, 202);
    assert.equal((await post('/api/judge/run', { scenario: 'S0', seed: 1 })).status, 429);
    for (let count = 0; count < 30; count += 1) {
      assert.equal((await post('/api/judge/verify', { runId: recordedRun })).status, 200);
    }
    assert.equal((await post('/api/judge/tamper', { runId: recordedRun })).status, 429);
  } finally { await publicServer.close(); }
});

test('startup removes only stale app-owned web input directories', async () => {
  const cleanupHome = join(root, 'cleanup-home');
  const inputs = join(cleanupHome, 'inputs');
  const stale = join(inputs, 'web-stale');
  const fresh = join(inputs, 'web-fresh');
  const unrelated = join(inputs, 'other-input');
  mkdirSync(stale, { recursive: true });
  mkdirSync(fresh);
  mkdirSync(unrelated);
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const { utimesSync } = await import('node:fs');
  utimesSync(stale, old, old);
  const cleanupServer = await startWebServer({ port: 0, home: cleanupHome, evidence, env: serverEnvironment });
  try {
    assert.equal(existsSync(stale), false);
    assert.equal(existsSync(fresh), true);
    assert.equal(existsSync(unrelated), true);
  } finally { await cleanupServer.close(); }
});

test('public mode disables live and operator input while allowing a creatable home', async () => {
  const fresh = join(root, 'fresh', 'home');
  const publicServer = await startWebServer({ port: 0, home: fresh, evidence, public: true, env: serverEnvironment });
  try {
    const workspace = await fetch(`${publicServer.url}/workspace`);
    const body = await workspace.text();
    assert.ok(body.includes('Live runs on this public site start from the <a href="/judge">Judge page</a>.'));
    assert.doesNotMatch(body, /name="operatorToken"/);
    const denied = await fetch(`${publicServer.url}/api/runs`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: publicServer.url },
      body: JSON.stringify({ mode: 'live', scenario: 'S0' }),
    });
    assert.equal(denied.status, 403);
    const custom = await fetch(`${publicServer.url}/api/runs`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: publicServer.url },
      body: JSON.stringify({ mode: 'local', scenario: 'S0' }),
    });
    assert.equal(custom.status, 403);
    const closedS1 = await fetch(`${publicServer.url}/api/judge/run`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: publicServer.url },
      body: JSON.stringify({ scenario: 'S1', seed: 1 }),
    });
    assert.equal(closedS1.status, 403);
    const judgeRun = await fetch(`${publicServer.url}/api/judge/run`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: publicServer.url },
      body: JSON.stringify({ scenario: 'S0', seed: 1 }),
    });
    assert.equal(judgeRun.status, 202);
    assert.equal(existsSync(fresh), true);
  } finally { await publicServer.close(); }
});

test('environment public mode also disables live and operator input', async () => {
  const publicServer = await startWebServer({ port: 0, home: join(root, 'env-public'), evidence,
    env: { ...serverEnvironment, REHEARSE_PUBLIC: '1', REHEARSE_OPERATOR_TOKEN: 'configured' } });
  try {
    const workspace = await fetch(`${publicServer.url}/workspace`);
    assert.doesNotMatch(await workspace.text(), /name="operatorToken"/);
    const denied = await fetch(`${publicServer.url}/api/runs`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: publicServer.url,
        authorization: 'Bearer configured' }, body: JSON.stringify({ mode: 'live', scenario: 'S0' }),
    });
    assert.equal(denied.status, 403);
  } finally { await publicServer.close(); }
});

test('interrupted S3 judge run resumes and reconciles its operation ledger', { timeout: 260000 }, async () => {
  const sandboxHome = join(root, 's3-home');
  const sandbox = await startWebServer({ port: 0, home: sandboxHome, evidence, env: serverEnvironment });
  try {
    const started = await fetch(`${sandbox.url}/api/judge/run`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: sandbox.url },
      body: JSON.stringify({ scenario: 'S3', seed: 1 }),
    });
    assert.equal(started.status, 202);
    const { runId } = await started.json() as { runId: string };
    let status = '';
    for (let attempt = 0; attempt < 2500; attempt += 1) {
      const response = await fetch(`${sandbox.url}/api/runs/${runId}`);
      if (response.ok) {
        const data = await response.json() as { run: { status: string } };
        status = data.run.status;
        if (['passed', 'failed', 'blocked', 'unknown'].includes(status)) break;
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    }
    assert.equal(status, 'passed');
    const db = new DatabaseSync(join(sandboxHome, 'journal.db'), { readOnly: true });
    try {
      const rows = db.prepare("SELECT tool, COUNT(*) AS count FROM operations WHERE run_id=? AND status='committed' GROUP BY tool")
        .all(runId) as Array<{ tool: string; count: number }>;
      assert.equal(rows.find((row) => row.tool === 'restore_snapshot')?.count, 1);
      assert.equal(rows.find((row) => row.tool === 'order_flow')?.count, 1);
      const resumed = db.prepare("SELECT COUNT(*) AS count FROM events WHERE run_id=? AND kind='run.resumed'")
        .get(runId) as { count: number };
      assert.equal(resumed.count, 1);
    } finally { db.close(); }
    const page = await fetch(`${sandbox.url}/runs/${runId}`);
    const pageBody = await page.text();
    assert.match(pageBody, /reconciled/);
    assert.match(pageBody, /data-operation-tool="restore_snapshot" data-operation-status="committed" data-operation-disposition="reconciled"/);
    assert.match(pageBody, /data-operation-tool="order_flow" data-operation-status="committed" data-operation-disposition="executed"/);
  } finally { await sandbox.close(); }
});

 test('workspace describes disabled live prerequisites and judge endpoints stay local', async () => {
  const workspace = await request('/workspace');
  const body = await workspace.text();
  assert.match(body, /Start LIVE run/);
  assert.match(body, /OPENAI_API_KEY is unavailable/);
  assert.match(body, /type="password"/);
  const invalid = await request('/api/judge/run', { method: 'POST', headers: postHeaders(), body: JSON.stringify({ scenario: 'S4' }) });
  assert.equal(invalid.status, 400);
});

