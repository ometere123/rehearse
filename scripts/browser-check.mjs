/* global document */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { URL } from 'node:url';
import { chromium } from 'playwright';
import { exportRun } from '../src/evidence/export.ts';
import { generateFixture } from '../src/reference/fixtures.ts';
import { startRun } from '../src/runner/run.ts';
import { startWebServer } from '../src/web/server.ts';

const output = resolve('evidence/browser');
const temporary = mkdtempSync(join(tmpdir(), 'rehearse-browser-check-'));
mkdirSync(output, { recursive: true });
let server;
let browser;
const result = { passed: false, checks: [], errors: [] };

async function keyboardTo(page, label, limit = 80) {
  for (let index = 0; index < limit; index += 1) {
    const active = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
    if (active.includes(label) && active.length < 120) { await page.keyboard.press('Enter'); return; }
    await page.keyboard.press('Tab');
  }
  throw new Error(`Keyboard could not reach ${label}`);
}

async function capture(page, name, path, size) {
  await page.setViewportSize(size);
  if (name.startsWith('error-')) {
    const response = await page.request.get(`${server.url}${path}`);
    assert.equal(response.status(), 404);
    await page.goto(server.url);
    await page.setContent(await response.text());
  } else {
    await page.goto(`${server.url}${path}`);
  }
  await page.evaluate(() => document.fonts.ready);
  const widths = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth,
  }));
  assert.ok(widths.scroll <= widths.client, `${name}: horizontal overflow ${JSON.stringify(widths)}`);
  await page.screenshot({ path: join(output, `${name}.png`), fullPage: true });
  result.checks.push({ page: name, ...widths });
}

try {
  const sourceHome = join(temporary, 'recorded-home');
  const fixture = generateFixture({ seed: 23, scenarioId: 'S0', dir: join(temporary, 'fixture'),
    referenceClock: '2025-02-01T12:00:00.000Z' });
  const run = await startRun({ spec: fixture.spec, groundTruth: fixture.groundTruth,
    dirs: { home: sourceHome, backupPath: fixture.backupPath }, mode: 'local' });
  const evidence = join(temporary, 'evidence');
  mkdirSync(evidence, { recursive: true });
  exportRun(run.runId, join(evidence, run.runId), sourceHome);
  mkdirSync(join(evidence, 'shift-01'));
  writeFileSync(join(evidence, 'shift-01', 'shift-summary.json'), JSON.stringify({ stopped: null, segments: 1 }));
  writeFileSync(join(evidence, 'shift-01', 'shift.ndjson'), '');
  server = await startWebServer({ port: 0, home: join(temporary, 'web-home'), evidence });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text() !== 'Failed to load resource: the server responded with a status of 404 (Not Found)') result.errors.push(message.text());
  });
  page.on('response', (response) => {
    const pathParts = new URL(response.url()).pathname.split('/');
    const waitingForRun = response.status() === 404 && pathParts.length === 4 && pathParts[1] === 'api' &&
      pathParts[2] === 'runs' && /^[a-z0-9-]+$/.test(pathParts[3] ?? '');
    if (response.status() >= 400 && !waitingForRun) result.errors.push(`${response.status()} ${response.url()}`);
  });
  page.on('pageerror', (error) => result.errors.push(error.message));

  await page.goto(server.url);
  await keyboardTo(page, 'Judge');
  await page.waitForURL('**/judge');
  await keyboardTo(page, 'Verify this evidence');
  await page.waitForFunction(() => document.querySelector('[data-live-status]')?.textContent?.startsWith('Evidence is valid.'));
  await keyboardTo(page, 'Tamper a copy and verify again');
  await page.waitForFunction(() => document.querySelector('[data-live-status]')?.textContent?.startsWith('Evidence verification failed: '));
  await keyboardTo(page, 'Run S0 sandbox rehearsal');
  await page.waitForFunction(() => document.querySelector('[data-live-status] a')?.textContent?.includes('Open completed run'), null, { timeout: 30_000 });
  await keyboardTo(page, 'Open completed run');
  await page.waitForURL(/\/runs\/[a-z0-9-]{6,64}$/, { timeout: 30_000 });
  await keyboardTo(page, 'Morning report');
  await page.waitForURL('**/reports/**');
  result.checks.push({ keyboard: 'home → judge → verify → sandbox → report' });

  const pages = [
    ['home', '/'], ['workspace', '/workspace'], ['runs', '/runs'], ['run', `/runs/${run.runId}`],
    ['evidence', `/runs/${run.runId}/evidence`], ['report', `/reports/${run.runId}`],
    ['shift', '/reports/shift/shift-01'], ['judge', '/judge'], ['docs', '/docs'], ['error', '/missing-page'],
  ];
  for (const [viewport, size] of Object.entries({ desktop: { width:1280, height:800 }, mobile: { width:390, height:844 } })) {
    for (const [name, path] of pages) await capture(page, `${name}-${viewport}`, path, size);
  }
  assert.deepEqual(result.errors, [], 'Browser console or page errors');
  result.passed = true;
} catch (error) {
  result.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  result.finishedAt = new Date().toISOString();
  writeFileSync(join(output, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  if (browser) await browser.close();
  if (server) await server.close();
  rmSync(temporary, { recursive: true, force: true });
}
assert.equal(result.passed, true);
console.log(`Browser check passed; screenshots and JSON saved in ${output}`);
