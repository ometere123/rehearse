import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Script } from 'node:vm';
import { BudgetMeter } from '../src/budget/meter.ts';
import { openJournal, type Journal } from '../src/journal/journal.ts';
import { assumedAfterLoss, DAILY_SPEND_CAP_MICROS, LIFETIME_SPEND_CAP_MICROS, PublicQuota, QuotaRefusal } from '../src/web/quota.ts';
import { LIVE_JS } from '../src/web/live-client.ts';
import { publicLiveRunStatus } from '../src/web/live.ts';
import { startWebServer } from '../src/web/server.ts';

function temporaryHome(): { root: string; home: string } {
  const root = mkdtempSync(join(tmpdir(), 'rehearse-live-test-'));
  const home = join(root, 'home');
  mkdirSync(home, { recursive: true });
  return { root, home };
}
function today(): string { return new Date().toISOString().slice(0, 10); }

test('quota enforces 25 runs, daily spend and lifetime reservations', async () => {
  const { root, home } = temporaryHome();
  try {
    const countQuota = new PublicQuota(home, {});
    for (let index = 0; index < 25; index += 1) {
      const reservedDay = await countQuota.reserve();
      assert.equal(reservedDay, today());
      await countQuota.settle(0, reservedDay);
    }
    await assert.rejects(countQuota.reserve(), QuotaRefusal);

    writeFileSync(join(home, 'public-live-quota.json'), JSON.stringify({ day: today(), runs: 0, todayMicros: 49_000, lifetimeMicros: 49_000 }));
    const dailyQuota = new PublicQuota(home, {});
    await assert.rejects(dailyQuota.reserve(), /daily spend cap/);

    writeFileSync(join(home, 'public-live-quota.json'), JSON.stringify({ day: today(), runs: 0, todayMicros: 0, lifetimeMicros: 250_000 }));
    const lifetimeQuota = new PublicQuota(home, {});
    await assert.rejects(lifetimeQuota.reserve(), /lifetime spend cap/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('run-scoped BudgetMeter reads only the requested run spend', () => {
  const prior = process.env.REHEARSE_BUDGET_SCOPE;
  process.env.REHEARSE_BUDGET_SCOPE = 'run';
  let selected: string | undefined;
  const journal = { totalSpendUsdMicros(filter?: { runId?: string }) { selected = filter?.runId; return 0; } } as unknown as Journal;
  try {
    assert.throws(() => new BudgetMeter(journal, { capUsd: 0, runId: 'one-run' }).ensureCanSpend({ model: 'gpt-6-luna', inputTokens: 1, outputTokens: 1 }), /run model spend cap/);
    assert.equal(selected, 'one-run');
  } finally {
    if (prior === undefined) delete process.env.REHEARSE_BUDGET_SCOPE;
    else process.env.REHEARSE_BUDGET_SCOPE = prior;
  }
});

function parseResp(buffer: string): { command: string[]; rest: string } | undefined {
  const countEnd = buffer.indexOf('\r\n');
  if (countEnd < 0 || buffer[0] !== '*') return undefined;
  const count = Number(buffer.slice(1, countEnd));
  let cursor = countEnd + 2;
  const command: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const sizeEnd = buffer.indexOf('\r\n', cursor);
    if (sizeEnd < 0) return undefined;
    const size = Number(buffer.slice(cursor + 1, sizeEnd));
    const start = sizeEnd + 2;
    if (buffer.length < start + size + 2) return undefined;
    command.push(buffer.slice(start, start + size));
    cursor = start + size + 2;
  }
  return { command, rest: buffer.slice(cursor) };
}
async function fakeRedis(): Promise<{ server: Server; url: string; values: Map<string, number> }> {
  const values = new Map<string, number>();
  const server = createServer((socket) => {
    let pending = '';
    socket.on('data', (chunk) => {
      pending += chunk.toString();
      let parsed = parseResp(pending);
      while (parsed) {
        pending = parsed.rest;
        const [operation, key, amount] = parsed.command;
        if (operation === 'AUTH') socket.write('+OK\r\n');
        else if (operation === 'GET') {
          const value = values.get(key ?? '');
          socket.write(value !== undefined ? `$${String(value).length}\r\n${value}\r\n` : '$-1\r\n');
        } else if (operation === 'SET') {
          const [, , value, nx] = parsed.command;
          if (nx === 'NX' && values.has(key ?? '')) socket.write('$-1\r\n');
          else { values.set(key ?? '', Number(value)); socket.write('+OK\r\n'); }
        } else if (operation === 'INCRBY') {
          const value = (values.get(key ?? '') ?? 0) + Number(amount);
          values.set(key ?? '', value);
          socket.write(`:${value}\r\n`);
        } else if (operation === 'EXPIRE') socket.write(':1\r\n');
        parsed = parseResp(pending);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { server, url: `redis://:secret@127.0.0.1:${address.port}`, values };
}

test('Redis quota loss closes today and uses an upper-bound lifetime assumption', async () => {
  const assumed = assumedAfterLoss(new Date());
  assert.ok(assumed.lifetimeMicros <= LIFETIME_SPEND_CAP_MICROS);
  assert.equal(assumed.todayMicros, DAILY_SPEND_CAP_MICROS);
  const { root, home } = temporaryHome();
  const redis = await fakeRedis();
  try {
    const quota = new PublicQuota(home, { REHEARSE_KV_URL: redis.url });
    await assert.rejects(quota.reserve(), /daily spend cap/);
    assert.ok((redis.values.get(`${today()}:today`) ?? 0) >= DAILY_SPEND_CAP_MICROS);
    const preserved = redis.values.get('lifetime');
    assert.ok(preserved !== undefined);
    redis.values.set('lifetime', 100_000);
    redis.values.delete(`${today()}:today`);
    await quota.reserve();
    assert.equal(redis.values.get('lifetime'), 110_000);
    assert.notEqual(redis.values.get('lifetime'), preserved);
  } finally {
    await new Promise<void>((resolve, reject) => redis.server.close((error) => error ? reject(error) : resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});

test('RESP quota store authenticates, reads and increments counters', async () => {
  const { root, home } = temporaryHome();
  const redis = await fakeRedis();
  try {
    redis.values.set('lifetime', 0);
    redis.values.set(`${today()}:today`, 0);
    const quota = new PublicQuota(home, { REHEARSE_KV_URL: redis.url });
    const reservedDay = await quota.reserve();
    const status = await quota.status();
    assert.equal(reservedDay, today());
    assert.equal(status.runsToday, 1);
    assert.equal(status.spendTodayUsd, 0.01);
    assert.equal(redis.values.get('lifetime'), 10_000);
    const nextDay = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    redis.values.set(`${nextDay}:today`, 20_000);
    await quota.settle(0, reservedDay);
    assert.equal(redis.values.get(`${reservedDay}:today`), 0);
    assert.equal(redis.values.get(`${nextDay}:today`), 20_000);
  } finally {
    await new Promise<void>((resolve, reject) => redis.server.close((error) => error ? reject(error) : resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});

test('RESP quota rejects malformed replies and sockets closed before a reply', async () => {
  const { root, home } = temporaryHome();
  const failures: Array<{ server: Server; url: string }> = [];
  for (const mode of ['invalid', 'close']) {
    const server = createServer((socket) => socket.on('data', () => {
      if (mode === 'invalid') socket.write('!bad\r\n');
      else socket.end();
    }));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    failures.push({ server, url: `redis://127.0.0.1:${address.port}` });
  }
  try {
    for (const failure of failures) {
      const quota = new PublicQuota(home, { REHEARSE_KV_URL: failure.url });
      await assert.rejects(quota.status());
    }
  } finally {
    for (const failure of failures) await new Promise<void>((resolve, reject) => failure.server.close((error) => error ? reject(error) : resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});

test('RENDER without KV fails closed', async () => {
  const { root, home } = temporaryHome();
  try {
    assert.throws(() => new PublicQuota(home, { RENDER: 'true' }));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('public live execution keeps older live run directories instead of pruning them', async () => {
  const { root, home } = temporaryHome();
  const journal = openJournal(join(home, 'journal.db'));
  for (let index = 0; index < 16; index += 1) {
    const id = `old-live-${String(index).padStart(2, '0')}`;
    journal.createRun({ runId: id, specHash: 'test', graphVersion: 'test', mode: 'live', scenarioId: 'S0', timeBudgetMs: 60_000, revision: 'test' });
    mkdirSync(join(home, 'runs', id), { recursive: true });
  }
  journal.close();
  const db = new DatabaseSync(join(home, 'journal.db'));
  db.prepare('UPDATE runs SET created_at=? WHERE mode=?').run('2000-01-01T00:00:00.000Z', 'live');
  db.close();
  const server = await startWebServer({ port: 0, home, evidence: join(root, 'evidence'), env: {}, public: true, localLiveTestMode: true });
  try {
    const started = await fetch(`${server.url}/api/judge/live`, { method: 'POST', headers: { origin: server.url, 'content-type': 'application/json' }, body: JSON.stringify({ scenario: 'S0' }) });
    assert.equal(started.status, 202);
    const { runId } = await started.json() as { runId: string };
    let state = '';
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline && !['passed', 'failed', 'blocked', 'unknown'].includes(state)) {
      const response = await fetch(`${server.url}/api/judge/live/${runId}`);
      if (response.ok) state = (await response.json() as { state: string }).state;
      if (!['passed', 'failed', 'blocked', 'unknown'].includes(state)) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(['passed', 'failed', 'blocked', 'unknown'].includes(state));
    assert.equal(existsSync(join(home, 'runs', 'old-live-00')), true);
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('public live endpoint validates exact payload and leaves operator endpoint closed', async () => {
  const { root, home } = temporaryHome();
  const server = await startWebServer({ port: 0, home, evidence: join(root, 'evidence'), env: {}, public: true });
  try {
    const headers = { origin: server.url, 'content-type': 'application/json' };
    const bad = await fetch(`${server.url}/api/judge/live`, { method: 'POST', headers, body: JSON.stringify({ scenario: 'S9' }) });
    assert.equal(bad.status, 400);
    const noRepairTools = await fetch(`${server.url}/api/judge/live`, { method: 'POST', headers, body: JSON.stringify({ scenario: 'S1' }) });
    assert.equal(noRepairTools.status, 503);
    const extra = await fetch(`${server.url}/api/judge/live`, { method: 'POST', headers, body: JSON.stringify({ scenario: 'S0', seed: 1 }) });
    assert.equal(extra.status, 400);
    const missing = await fetch(`${server.url}/api/judge/live`, { method: 'POST', headers, body: JSON.stringify({ scenario: 'S0' }) });
    assert.equal(missing.status, 503);
    const operator = await fetch(`${server.url}/api/runs`, { method: 'POST', headers, body: JSON.stringify({ mode: 'live', scenario: 'S0' }) });
    assert.equal(operator.status, 403);
    writeFileSync(join(home, 'public-live-quota.json'), JSON.stringify({ day: today(), runs: 25, todayMicros: 0, lifetimeMicros: 0 }));
    const limited = await startWebServer({ port: 0, home, evidence: join(root, 'evidence'), env: {}, public: true, localLiveTestMode: true });
    try {
      const availability = await (await fetch(`${limited.url}/api/judge/live`)).json() as { available: boolean; reason: string };
      assert.equal(availability.available, false);
      assert.match(availability.reason, /25-run daily cap/);
      const refused = await fetch(`${limited.url}/api/judge/live`, { method: 'POST', headers: { ...headers, origin: limited.url }, body: JSON.stringify({ scenario: 'S0' }) });
      assert.equal(refused.status, 429);
    } finally { await limited.close(); }
    const page = await (await fetch(`${server.url}/workspace`)).text();
    assert.match(page, /Live runs on this public site start from the/);
    assert.match(page, /<a href="\/judge">Judge page<\/a>/);
    assert.doesNotMatch(page, /Capability and budget/);
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('the live client script parses', () => { assert.doesNotThrow(() => new Script(LIVE_JS)); });

test('finished live client output includes summaries, restart groups and bounded polling', () => {
  assert.match(LIVE_JS, /Starting the run…/);
  assert.ok(LIVE_JS.includes("heading.textContent='Process '+process"));
  assert.match(LIVE_JS, /Killed with SIGKILL, right after the restore/);
  assert.match(LIVE_JS, /Resumed from checkpoint/);
  assert.ok(LIVE_JS.includes("if(killed&&step.process===1&&status==='started')status='interrupted'"));
  assert.match(LIVE_JS, /Refused\. No agent and no restore ran\./);
  assert.match(LIVE_JS, /1 restore · 1 order · nothing done twice/);
  assert.match(LIVE_JS, /Reporter agent wrote/);
  assert.match(LIVE_JS, /runs\+' of '\+runLimit\+' runs used today/);
  assert.doesNotMatch(LIVE_JS, /Verdict:|step\.actor|step\.ms\+' ms'/);
  assert.match(LIVE_JS, /if\(data\.scenario==='S3'&&restore===1&&orderCount===1\)/);
  assert.match(LIVE_JS, /live-figures/);
  assert.match(LIVE_JS, /checks passed/);
  assert.match(LIVE_JS, /agent calls/);
  assert.match(LIVE_JS, /'cost'/);
  assert.match(LIVE_JS, /'working time'/);
  assert.ok(LIVE_JS.includes("replaceAll('**','')"));
  assert.ok(LIVE_JS.includes('toFixed(6)'));
  assert.match(LIVE_JS, /360000/);
  assert.match(LIVE_JS, /5000/);
  assert.ok(LIVE_JS.includes('if(!busy)void refresh'));
});

test('failed public live processes have a terminal status instead of remaining missing', () => {
  const { root, home } = temporaryHome();
  try {
    const status = publicLiveRunStatus(home, 'failed-live-run', { scenario: 'S3', launchFailed: true, processEnded: true });
    assert.equal(status?.state, 'failed');
    assert.deepEqual(status?.phases, ['The run failed to launch.']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('local injectable public live run reports S2 and S3 journal progress', async () => {
  const { root, home } = temporaryHome();
  const server = await startWebServer({ port: 0, home, evidence: join(root, 'evidence'), env: {}, public: true, localLiveTestMode: true });
  try {
    for (const scenario of ['S2', 'S3']) {
      const makeRequest = (selected: string) => fetch(`${server.url}/api/judge/live`, { method: 'POST', headers: { origin: server.url, 'content-type': 'application/json' }, body: JSON.stringify({ scenario: selected }) });
      let started: Response;
      if (scenario === 'S2') {
        const responses = await Promise.all([makeRequest('S2'), makeRequest('S3')]);
        assert.deepEqual(responses.map((response) => response.status).sort((left, right) => left - right), [202, 429]);
        started = responses.find((response) => response.status === 202)!;
        const rejected = responses.find((response) => response.status === 429)!;
        assert.match((await rejected.json() as { error: string }).error, /already in progress/);
      } else {
        while (((await (await fetch(`${server.url}/api/judge/live`)).json()) as { busy: boolean }).busy) await new Promise((resolve) => setTimeout(resolve, 50));
        started = await makeRequest(scenario);
      }
      assert.equal(started.status, 202);
      const { runId } = await started.json() as { runId: string };
      let status: Response | undefined;
      let data: { state: string; phases: string[]; workflow: unknown[]; operations: Record<string, { count: number }>; reporterNote: string } | undefined;
      const deadline = Date.now() + 45_000;
      while (Date.now() < deadline) {
        status = await fetch(`${server.url}/api/judge/live/${runId}`);
        if (status.ok) {
          data = await status.json() as typeof data;
          if (data && ['passed', 'failed', 'blocked', 'unknown'].includes(data.state)) break;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      assert.ok(data, `live status for ${scenario} was not available`);
      assert.ok(['passed', 'failed', 'blocked', 'unknown'].includes(data.state));
      assert.ok(data.workflow.length > 0);
      assert.equal(typeof data.reporterNote, 'string');
      assert.ok(data.workflow.every((step) => typeof step === 'object' && step !== null && [1, 2].includes((step as { process: number }).process)));
      if (scenario === 'S2') assert.ok(data.phases.includes('No agent and no restore ran'));
      if (scenario === 'S3') {
        assert.ok(data.phases.some((phase) => phase.includes('Killed (SIGKILL)')));
        assert.ok(data.phases.some((phase) => phase.includes('Process 2 resumed from checkpoint')));
        assert.equal(data.operations.restore_snapshot?.count, 1);
        assert.equal(data.operations.order_flow?.count, 1);
        assert.ok(data.phases.includes('No action repeated'));
      }
    }
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a repair that needs approval is not headlined as passed', () => {
  assert.match(LIVE_JS, /passed_with_candidate'\?'repaired, waiting for you'/);
});
