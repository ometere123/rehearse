/* global document */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
const result = { passed: false, desktop: { width: 1280, height: 800 }, mobile: { width: 390, height: 844 }, checks: [] };

async function noHorizontalOverflow(page, viewport) {
  const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  const overflow = widths.scroll > widths.client ? await page.evaluate(() => [...document.querySelectorAll('*')].filter((element) => element.scrollWidth > element.clientWidth + 2).map((element) => ({ tag: element.tagName, className: element.className, text: element.textContent?.slice(0, 80), scroll: element.scrollWidth, client: element.clientWidth, right: element.getBoundingClientRect().right })).slice(0, 10)) : [];
  assert.ok(widths.scroll <= widths.client, `horizontal page overflow at ${viewport}: ${widths.scroll} > ${widths.client}; ${JSON.stringify(overflow)}`);
  result.checks.push({ viewport, horizontalOverflow: false, ...widths });
}
async function keyboardTo(page, label, limit = 40) {
  for (let index = 0; index < limit; index += 1) {
    const active = await page.evaluate(() => {
      const element = document.activeElement;
      return element?.matches('a,button,input,select,[tabindex]') ? element.textContent?.trim() ?? '' : '';
    });
    if (active.includes(label)) { await page.keyboard.press('Enter'); return; }
    await page.keyboard.press('Tab');
  }
  throw new Error(`Keyboard could not reach ${label}`);
}
async function walkToJudge(page) {
  await page.goto(server.url);
  await page.keyboard.press('Tab');
  await keyboardTo(page, 'Judge');
  await page.waitForURL('**/judge');
}

try {
  const sourceHome = join(temporary, 'recorded-home');
  const fixture = generateFixture({ seed: 23, scenarioId: 'S0', dir: join(temporary, 'fixture'), referenceClock: '2025-02-01T12:00:00.000Z' });
  const run = await startRun({ spec: fixture.spec, groundTruth: fixture.groundTruth, dirs: { home: sourceHome, backupPath: fixture.backupPath }, mode: 'local' });
  const evidence = join(temporary, 'evidence');
  mkdirSync(evidence, { recursive: true });
  exportRun(run.runId, join(evidence, run.runId), sourceHome);
  const home = join(temporary, 'web-home');
  mkdirSync(home, { recursive: true });
  server = await startWebServer({ port: 0, home, evidence });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: result.desktop });

  await walkToJudge(page);
  await noHorizontalOverflow(page, 'desktop judge');
  await keyboardTo(page, 'Verify this evidence');
  await page.getByRole('status').waitFor();
  await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent?.includes('"ok":true'));
  result.checks.push({ keyboard: 'home → judge → verify', evidenceVerified: true });

  await keyboardTo(page, 'Run S0 sandbox rehearsal');
  await page.waitForURL(/\/runs\/[a-z0-9-]{6,64}$/ , { timeout: 30_000 });
  await page.getByRole('heading', { name: /Run/ }).waitFor();
  await noHorizontalOverflow(page, 'desktop run');
  await page.screenshot({ path: join(output, 'desktop.png'), fullPage: true });
  result.checks.push({ keyboard: 'verified evidence → local sandbox run', runUrl: page.url() });

  await page.setViewportSize(result.mobile);
  await page.goto(server.url);
  await noHorizontalOverflow(page, 'mobile home');
  await page.keyboard.press('Tab');
  await keyboardTo(page, 'Judge');
  await page.waitForURL('**/judge');
  await noHorizontalOverflow(page, 'mobile judge');
  await page.screenshot({ path: join(output, 'mobile.png'), fullPage: true });
  result.passed = true;
} catch (error) {
  result.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  result.finishedAt = new Date().toISOString();
  await import('node:fs/promises').then(({ writeFile }) => writeFile(join(output, 'result.json'), `${JSON.stringify(result, null, 2)}\n`));
  if (browser) await browser.close();
  if (server) await server.close();
  rmSync(temporary, { recursive: true, force: true });
}

assert.equal(result.passed, true);
console.log(`Browser check passed; screenshots and JSON saved in ${output}`);
