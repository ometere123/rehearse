import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

/* global document, window, setTimeout, clearTimeout */
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const targetSeconds = [4, 12, 55, 40, 18, 15, 6];
const captions = ['A backup you haven\'t restored is only a guess.', 'REHEARSE · overnight recovery crew',
  'Planner → recovery → Tirion repair → SonarQube gate', 'A real process is interrupted, then resumed.',
  'Verify the evidence, then observe tamper rejection.', 'The morning shift report', 'Built with Tirion and Omega · synthetic data'];
const segments = [];
let context;
let server;
let activeChild;
let tempHome;

function parseArgs(args) {
  let out = 'runs/demo/demo.mp4';
  let mode = 'live';
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--out' && args[i + 1]) out = args[++i];
    else if (args[i] === '--mode' && args[i + 1]) mode = args[++i];
    else throw new Error(`Unknown or incomplete argument: ${args[i]}`);
  }
  if (!['live', 'local'].includes(mode)) throw new Error('--mode must be live or local');
  return { out: resolve(out), mode };
}

function run(command, args, options = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (code, signal) => code === 0
      ? resolveRun({ stdout, stderr })
      : reject(new Error(`${command} exited ${code ?? signal}: ${stderr}`)));
  });
}

function delay(ms) { return new Promise((done) => setTimeout(done, ms)); }

async function startServer(home) {
  server = spawn(process.execPath, ['src/cli.ts', 'serve', '--port', '0', '--host', '127.0.0.1', '--home', home], {
    cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = await new Promise((resolveUrl, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Web server did not start')), 15000);
    server.stdout.setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
      const match = output.match(/listening at (http:\/\/\S+)/);
      if (match) { clearTimeout(timer); resolveUrl(match[1]); }
    });
    server.once('error', reject);
    server.once('close', (code) => reject(new Error(`Web server exited early (${code})`)));
  });
  return url;
}

async function openSegment(url, caption, index, browser) {
  context = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: await mkdtemp(`${tmpdir()}/rehearse-video-`), size: { width: 1280, height: 800 } } });
  const page = await context.newPage();
  await page.addInitScript(({ text }) => {
    const install = () => {
      if (document.querySelector('#rehearse-caption')) return;
      const bar = document.createElement('div');
      bar.id = 'rehearse-caption';
      Object.assign(bar.style, { position: 'fixed', zIndex: '2147483647', bottom: '0', left: '0', right: '0', padding: '12px 24px', background: 'rgba(8,15,28,.92)', color: 'white', font: '16px sans-serif', display: 'flex', justifyContent: 'space-between' });
      const label = document.createElement('span');
      const clock = document.createElement('span');
      label.textContent = text;
      bar.append(label, clock);
      document.body.append(bar);
      const tick = () => { clock.textContent = new Date().toISOString(); };
      tick();
      window.setInterval(tick, 1000);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true });
    else install();
  }, { text: caption });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  segments[index] = { page, context, started: Date.now() };
  return page;
}

async function closeSegment(index) {
  const entry = segments[index];
  const video = entry.page.video();
  await entry.context.close();
  entry.path = await video.path();
  entry.realSeconds = (Date.now() - entry.started) / 1000;
  context = undefined;
}

async function waitProcess(child) {
  return new Promise((resolveWait, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolveWait(code ?? 1));
  });
}

async function waitForRunPage(runUrl, scenario) {
  const readyDeadline = Date.now() + 10 * 60_000;
  let runPageReady = false;
  while (!runPageReady && Date.now() < readyDeadline) {
    const response = await globalThis.fetch(runUrl);
    runPageReady = response.status === 200;
    if (!runPageReady) await delay(500);
  }
  if (!runPageReady) throw new Error(`${scenario} run page did not return 200`);
}

async function scrollPage(page) {
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    const end = Math.max(0, document.body.scrollHeight - window.innerHeight);
    const started = Date.now();
    while (Date.now() - started < 14000) {
      window.scrollTo(0, end * Math.min(1, (Date.now() - started) / 14000));
      await new Promise((resolveScroll) => setTimeout(resolveScroll, 100));
    }
  });
}

async function agentsDemo(page, home, mode, base) {
  const id = randomUUID();
  const scenario = mode === 'local' ? 'S0' : 'S1';
  activeChild = spawn(process.execPath, ['src/cli.ts', 'start', '--scenario', scenario, '--seed', '42', '--mode', mode, '--home', home, '--id', id], {
    cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const finished = waitProcess(activeChild);
  activeChild.stdout.on('data', (chunk) => process.stdout.write(chunk));
  activeChild.stderr.on('data', (chunk) => process.stderr.write(chunk));
  const runUrl = `${base}/runs/${id}`;
  await waitForRunPage(runUrl, scenario);
  await page.goto(runUrl);
  const deadline = Date.now() + 10 * 60_000;
  let raceTimer;
  const timeout = new Promise((resolveTimeout) => {
    raceTimer = setTimeout(() => resolveTimeout(null), 10 * 60_000);
  });
  try {
    while (Date.now() < deadline) {
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
      await page.locator('.workflow-nodes li').last().evaluate((step) => step.scrollIntoView({ block: 'end', behavior: 'instant' })).catch(() => {});
      if (await Promise.race([finished.then(() => true), delay(0).then(() => false)])) break;
      await delay(3000);
    }
    const code = await Promise.race([finished, timeout]);
    if (code === null) throw new Error(`${scenario} run exceeded 10 minutes`);
  } finally {
    clearTimeout(raceTimer);
  }
  const code = await finished;
  if (code !== 0) throw new Error(`${scenario} exited with ${code}`);
  await page.goto(`${base}/runs/${id}`);
  const expectedVerdict = scenario === 'S1' ? 'passed_with_candidate' : 'passed';
  await page.waitForFunction((expected) => document.querySelector('.verdict-banner')?.textContent?.includes(expected), expectedVerdict, { timeout: 10000 });
  if (!await page.locator('.verdict-banner').textContent().then((text) => text?.includes(expectedVerdict))) {
    throw new Error(`${scenario} did not finish with ${expectedVerdict}`);
  }
  await scrollPage(page);
  const evidenceCaption = 'A recorded S1 repair: the patch, replayed and gated';
  await page.addInitScript(({ text }) => {
    const label = document.querySelector('#rehearse-caption span');
    if (label) label.textContent = text;
    document.addEventListener('DOMContentLoaded', () => {
      const caption = document.querySelector('#rehearse-caption span');
      if (caption) caption.textContent = text;
    }, { once: true });
  }, { text: evidenceCaption });
  await page.goto(`${base}/runs/e0ad6810-5712-4c8e-8e25-258ab327a6f5/evidence`);
  const foundPatchDiff = await page.evaluate(() => {
    const heading = [...document.querySelectorAll('h2')].find((node) => node.textContent?.trim() === 'Patch diff');
    if (!heading) return false;
    const section = heading.closest('section');
    if (!section) return false;
    for (const details of section.querySelectorAll('details')) details.open = true;
    window.scrollTo(0, window.scrollY + heading.getBoundingClientRect().top - 64);
    return true;
  });
  if (!foundPatchDiff) throw new Error('Patch diff heading or section is missing from S1 evidence');
  await delay(7000);
  return id;
}

async function plugDemo(browser, mode) {
  const page = await openSegment('about:blank', captions[3], 3, browser);
  await page.evaluate(() => {
    document.body.style.cssText = 'margin:0;background:#10151d;color:#d7e2ef;font:17px monospace;padding:30px';
    const terminal = document.createElement('pre'); terminal.id = 'terminal'; document.body.append(terminal);
  });
  activeChild = spawn(process.execPath, ['scripts/pull-the-plug.mjs', '--mode', mode], { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let buffer = '';
  const append = (text) => { buffer += text.replaceAll('[Object: null prototype]', '').split('\n').filter((line) => !line.startsWith('(node:')).join('\n'); buffer = buffer.split('\n').slice(-30).join('\n'); };
  const render = () => page.evaluate((text) => {
    const pre = document.querySelector('#terminal');
    pre.style.whiteSpace = 'pre-wrap';
    pre.replaceChildren(...text.split('\n').flatMap((line) => {
      const span = document.createElement('span');
      span.textContent = line;
      if (/KILLED|RESUMED|reconciled|committed/i.test(line)) span.style.color = '#7ee787';
      return [span, document.createTextNode('\n')];
    }));
    pre.scrollTop = pre.scrollHeight;
  }, buffer).catch(() => {});
  activeChild.stdout.setEncoding('utf8').on('data', async (chunk) => {
    append(chunk);
    await render();
  });
  activeChild.stderr.on('data', (chunk) => process.stderr.write(chunk));
  const code = await waitProcess(activeChild);
  activeChild = undefined;
  if (code !== 0) throw new Error(`Pull-the-plug process exited with ${code}`);
  await render();
  await delay(6000);
  await closeSegment(3);
}

async function encodeSegment(segment, output, index) {
  const duration = targetSeconds[index];
  const speed = Math.max(1, segment.realSeconds / duration);
  const filters = [`setpts=PTS/${speed}`, 'fps=30', 'scale=1280:800', 'format=yuv420p'];
  if (speed > 1.15) filters.push(`drawtext=text='shown at ${speed.toFixed(1)}x speed':x=w-tw-24:y=h-th-72:fontsize=24:fontcolor=white:box=1:boxcolor=black@0.6`);
  await run('/usr/bin/ffmpeg', ['-y', '-i', segment.path, '-vf', filters.join(','), '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-t', String(duration), output]);
}

async function main() {
  const { out, mode } = parseArgs(process.argv.slice(2));
  await mkdir(dirname(out), { recursive: true });
  tempHome = await mkdtemp(`${tmpdir()}/rehearse-demo-home-`);
  const base = await startServer(tempHome);
  const browser = await chromium.launch({ headless: true });
  try {
    const titlePage = await openSegment('about:blank', captions[0], 0, browser);
    await titlePage.evaluate(() => { const heading = document.createElement('h1'); heading.textContent = 'REHEARSE'; heading.style.cssText = 'margin:240px auto 12px;text-align:center;font:64px sans-serif'; const tagline = document.createElement('p'); tagline.textContent = 'Overnight recovery crew'; tagline.style.cssText = 'text-align:center;font:24px sans-serif'; document.body.append(heading, tagline); });
    await delay(4000);
    await closeSegment(0);
    const homePage = await openSegment(base, captions[1], 1, browser);
    await delay(4000);
    for (let i = 0; i < 6; i += 1) { await homePage.evaluate(() => window.scrollBy(0, 120)); await delay(1000); }
    await closeSegment(1);
    const runPage = await openSegment(`${base}/`, captions[2], 2, browser);
    const runId = await agentsDemo(runPage, tempHome, mode, base);
    await closeSegment(2);
    await plugDemo(browser, mode);
    const judge = await openSegment(`${base}/judge`, captions[4], 4, browser);
    const verifyButton = judge.locator('button[data-endpoint="/api/judge/verify"]').first();
    const status = verifyButton.locator('xpath=..').locator('[data-live-status]');
    await verifyButton.click();
    await judge.waitForFunction(() => [...document.querySelectorAll('section [data-live-status]')].some((node) => node.textContent?.includes('Verification passed.')));
    await status.scrollIntoViewIfNeeded();
    await status.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await delay(4000);
    if (!await status.textContent().then((text) => text?.includes('Verification passed.'))) throw new Error('Evidence verification did not pass');
    const tamperButton = judge.locator('button[data-endpoint="/api/judge/tamper"]').first();
    await tamperButton.click();
    await judge.waitForFunction(() => [...document.querySelectorAll('section [data-live-status]')].some((node) => node.textContent?.includes('Verification rejected.')));
    const tamperStatus = tamperButton.locator('xpath=..').locator('[data-live-status]');
    await tamperStatus.scrollIntoViewIfNeeded();
    await tamperStatus.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await delay(4000);
    if (!await tamperStatus.textContent().then((text) => text?.includes('Verification rejected.'))) throw new Error('Tampered evidence was not rejected');
    await closeSegment(4);
    const shift = await openSegment(`${base}/reports/shift/night-shift-01`, captions[5], 5, browser);
    for (let i = 0; i < 12; i += 1) { await shift.evaluate(() => window.scrollBy(0, Math.max(100, window.innerHeight * 0.55))); await delay(750); }
    await closeSegment(5);
    const closing = await openSegment('about:blank', captions[6], 6, browser);
    await closing.evaluate(() => { const p = document.createElement('pre'); p.textContent = 'GitHub  ometere123/rehearse\nSonarQube  ometere123_rehearse\n\nBuilt with Tirion and Omega · synthetic data'; p.style.cssText = 'margin:180px auto;text-align:center;font:28px sans-serif;line-height:2'; document.body.append(p); });
    await delay(6000);
    await closeSegment(6);
    const shownTotal = targetSeconds.reduce((sum, value) => sum + value, 0);
    if (shownTotal > 175 || segments.some((segment) => !segment?.path)) throw new Error('Segment validation failed');
    const encoded = [];
    for (let i = 0; i < segments.length; i += 1) {
      const file = `${out}.${i}.mp4`;
      await encodeSegment(segments[i], file, i);
      encoded.push(file);
    }
    const concatFile = `${out}.concat.txt`;
    await writeFile(concatFile, encoded.map((file) => `file '${file.replaceAll("'", "'\\''")}'`).join('\n'));
    await run('/usr/bin/ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', concatFile, '-c', 'copy', out]);
    await run('/usr/bin/ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', out]);
    const revision = (await run('/usr/bin/git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
    await writeFile(`${out}.json`, `${JSON.stringify({ revision, mode, runId, startedAt: new Date(segments[0].started).toISOString(), endedAt: new Date().toISOString(), segments: segments.map((segment, index) => ({ name: ['title', 'home', 'agents', 'plug', 'judge', 'shift', 'closing'][index], realSeconds: segment.realSeconds, shownSeconds: Math.min(segment.realSeconds, targetSeconds[index]) })) }, null, 2)}\n`);
  } finally {
    if (activeChild && activeChild.exitCode === null) activeChild.kill('SIGTERM');
    if (context) await context.close().catch(() => {});
    await browser.close().catch(() => {});
    if (server && server.exitCode === null) {
      server.kill('SIGTERM');
      await waitProcess(server);
    }
    if (tempHome) await rm(tempHome, { recursive: true, force: true });
    for (const segment of segments) if (segment?.path) await rm(dirname(segment.path), { recursive: true, force: true });
  }
}

process.once('SIGINT', () => { activeChild?.kill('SIGTERM'); server?.kill('SIGTERM'); });
process.once('SIGTERM', () => { activeChild?.kill('SIGTERM'); server?.kill('SIGTERM'); });
main().catch((error) => { console.error(error); process.exitCode = 1; });
