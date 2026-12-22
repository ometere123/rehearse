import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { repairCostCapUsd, REPAIR_TOOLS } from '../src/repair/tirion.ts';
import { liveRepair, liveRepairReady } from '../src/web/live-repair.ts';
import { startWebServer } from '../src/web/server.ts';
import { installTirion, skipReason, TIRION } from '../scripts/install-live-repair.mjs';

function temporary(): string { return mkdtempSync(join(tmpdir(), 'rehearse-live-repair-')); }
function items(path: string, column: string, value: number): void {
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE items (sku TEXT, ${column} NUMERIC)`);
  db.prepare('INSERT INTO items VALUES (?, ?)').run('SKU-001', value);
  db.close();
}

test('S1 opens only with a SonarQube token and an executable Tirion', () => {
  const home = temporary();
  try {
    assert.equal(liveRepairReady(home, { SONAR_TOKEN: 'x' }), false);
    mkdirSync(join(home, 'bin'));
    writeFileSync(join(home, 'bin', 'tirion'), '');
    chmodSync(join(home, 'bin', 'tirion'), 0o600);
    assert.equal(liveRepairReady(home, { SONAR_TOKEN: 'x', TIRION_BIN: join(home, 'missing') }), false);
    chmodSync(join(home, 'bin', 'tirion'), 0o700);
    assert.equal(liveRepairReady(home, {}), false);
    assert.equal(liveRepairReady(home, { SONAR_TOKEN: 'x' }), true);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('the live repair summary comes from the databases and recorded nodes', () => {
  const run = temporary();
  try {
    assert.equal(liveRepair(run, () => undefined, null).example, null);
    mkdirSync(join(run, 'backup')); mkdirSync(join(run, 'sandbox'));
    items(join(run, 'backup', 'backup.db'), 'price', 19.99);
    items(join(run, 'sandbox', 'restored.db'), 'price', 19.99);
    assert.equal(liveRepair(run, () => undefined, null).example, null);
    rmSync(join(run, 'sandbox', 'restored.db'));
    items(join(run, 'sandbox', 'restored.db'), 'unit_price_cents', 19);
    const nodes: Record<string, Record<string, unknown>> = {
      repair: { changedPaths: ['recipe.sql'], diff: '+x', costUsd: 0.002 }, quality: { state: 'unknown' },
      replay: { checks: [{ outcome: 'pass' }, { outcome: 'fail' }] },
    };
    const failed = liveRepair(run, (node) => nodes[node], 'failed');
    assert.deepEqual(failed.example, { sku: 'SKU-001', backupUsd: 19.99, restoredUsd: 0.19 });
    assert.deepEqual(failed.replay, { passed: 1, total: 2 });
    assert.equal(failed.gate, 'unknown');
    assert.equal(failed.needsApproval, false);
    assert.equal(liveRepair(run, (node) => nodes[node], 'passed_with_candidate').needsApproval, true);
  } finally { rmSync(run, { recursive: true, force: true }); }
});

test('the repair agent has file tools only and a spending cap it cannot raise', () => {
  assert.ok(!REPAIR_TOOLS.some((name) => /shell|fetch|browser|web|agent/.test(name)));
  assert.equal(repairCostCapUsd({}), 0.1);
  assert.equal(repairCostCapUsd({ REHEARSE_REPAIR_CAP_USD: '0.007' }), 0.007);
  for (const cap of ['0', '-1', '5', 'free']) assert.throws(() => repairCostCapUsd({ REHEARSE_REPAIR_CAP_USD: cap }));
  assert.match(readFileSync(new URL('../src/repair/tirion.ts', import.meta.url), 'utf8'), /'--prompt-permission-mode', 'fail-on-ask'/);
});

test('installer runs only on the hosted server and rejects an archive that is not the pinned one', async () => {
  assert.match(skipReason({}) ?? '', /not the hosted/);
  assert.match(skipReason({ RENDER: 'true' }) ?? '', /SONAR_TOKEN/);
  assert.match(skipReason({ RENDER: 'true', SONAR_TOKEN: 'x' }, 'darwin', 'arm64') ?? '', /linux x64/);
  assert.equal(skipReason({ RENDER: 'true', SONAR_TOKEN: 'x' }, 'linux', 'x64'), undefined);
  assert.match(TIRION.sha256, /^[0-9a-f]{64}$/);
  const home = temporary();
  try {
    writeFileSync(join(home, 'tirion'), 'program');
    assert.equal(spawnSync('/usr/bin/tar', ['-czf', join(home, 'a.tgz'), '-C', home, 'tirion']).status, 0);
    const archive = readFileSync(join(home, 'a.tgz'));
    const serve = async () => new Response(archive);
    await assert.rejects(installTirion(home, { ...TIRION, sha256: '0'.repeat(64) }, serve), /not the pinned one/);
    assert.equal(existsSync(join(home, 'bin', 'tirion')), false);
    await assert.rejects(installTirion(home, TIRION, async () => new Response('', { status: 404 })), /HTTP 404/);
    const path = await installTirion(home, { ...TIRION, sha256: createHash('sha256').update(archive).digest('hex') }, serve);
    assert.equal(readFileSync(path, 'utf8'), 'program');
    assert.deepEqual(readdirSync(home).filter((name) => name.startsWith('install-')), []);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('a public S1 run is accepted by the fixed-scenario endpoint and reports its repair', async () => {
  const root = temporary();
  const server = await startWebServer({ port: 0, home: join(root, 'home'), evidence: join(root, 'evidence'), env: {}, public: true, localLiveTestMode: true });
  try {
    const started = await fetch(`${server.url}/api/judge/live`, { method: 'POST', headers: { origin: server.url, 'content-type': 'application/json' }, body: JSON.stringify({ scenario: 'S1' }) });
    assert.equal(started.status, 202);
    const { runId } = await started.json() as { runId: string };
    let data: { state: string; repair?: { example: { restoredUsd: number } | null; needsApproval: boolean } } | undefined;
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline && !['passed', 'failed', 'blocked', 'unknown'].includes(data?.state ?? '')) {
      const response = await fetch(`${server.url}/api/judge/live/${runId}`);
      if (response.ok) data = await response.json() as typeof data;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(data?.state, 'failed', 'without Tirion and SonarQube the run must not pass');
    assert.equal(data?.repair?.needsApproval, false);
    assert.equal(data?.repair?.example?.restoredUsd, 0.19);
    const busy = async () => ((await (await fetch(`${server.url}/api/judge/live`)).json()) as { busy: boolean }).busy;
    while (Date.now() < deadline && await busy()) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(existsSync(join(root, 'home', 'live-tmp')) ? readdirSync(join(root, 'home', 'live-tmp')) : [], []);
  } finally { await server.close(); rmSync(root, { recursive: true, force: true }); }
});
