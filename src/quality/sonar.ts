import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type { QualityPort, QualityResult } from '../crew/ports.ts';
import { sha256 } from '../domain/canonical.ts';

interface SonarOptions {
  token: string; projectKey: string; organization: string; fetch?: typeof fetch;
  scannerScript: string; hostUrl?: string; pollIntervalMs?: number; maxPollAttempts?: number;
}
interface ProcessResult { code: number | null; timedOut: boolean; stderr: string }
const ENV_NAMES = ['PATH', 'HOME', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'JAVA_TOOL_OPTIONS'];
// One small SQL file needs little Java memory. A bounded heap lets the real gate run on a 512 MB host.
const SCANNER_JVM = '-Xmx96m -Xss512k -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -XX:ReservedCodeCacheSize=32m -XX:MaxMetaspaceSize=128m';
const TERMINAL_CE = new Set(['SUCCESS', 'FAILED', 'CANCELED']);
const delay = (ms: number) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

function scannerEnv(home: string, token: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { HOME: home, SONAR_USER_HOME: home, NODE_USE_ENV_PROXY: '1', SONAR_TOKEN: token };
  for (const name of ENV_NAMES) if (name !== 'HOME' && process.env[name] !== undefined) env[name] = process.env[name];
  env.JAVA_TOOL_OPTIONS = [process.env.JAVA_TOOL_OPTIONS, SCANNER_JVM].filter(Boolean).join(' ');
  return env;
}

function runProcess(args: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<ProcessResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32' });
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(process.platform === 'win32' ? child.pid! : -child.pid!, 'SIGKILL'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') child.kill('SIGKILL'); }
    }, timeoutMs);
    child.stderr.setEncoding('utf8'); child.stderr.on('data', (part: string) => { stderr = (stderr + part).slice(-4000); });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (code) => { clearTimeout(timer); resolvePromise({ code, timedOut, stderr }); });
  });
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('/usr/bin/git', args, { cwd, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: cwd }, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.setEncoding('utf8'); child.stdout.on('data', (part: string) => { out += part; });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolvePromise(out.trim()) : reject(new Error('Candidate git operation failed')));
  });
}

async function withCandidateLock<T>(runDir: string, action: () => Promise<T>): Promise<T> {
  const home = dirname(dirname(resolve(runDir)));
  const lockPath = join(home, 'sonar.lock');
  await mkdir(home, { recursive: true, mode: 0o700 });
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  for (let attempt = 0; attempt < 600; attempt += 1) {
    try {
      handle = await open(lockPath, 'wx', 0o600);
      await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      let stale = false;
      try {
        const holder = JSON.parse(await readFile(lockPath, 'utf8')) as { pid?: number; createdAt?: number };
        if (typeof holder.pid === 'number') {
          try { process.kill(holder.pid, 0); } catch (killError) { stale = (killError as NodeJS.ErrnoException).code === 'ESRCH'; }
        }
        if (Date.now() - (holder.createdAt ?? Date.now()) > 3_600_000) stale = true;
      } catch {
        try { stale = Date.now() - (await stat(lockPath)).mtimeMs > 60_000; }
        catch { stale = true; }
      }
      if (stale) { await rm(lockPath, { force: true }); continue; }
      await delay(500);
    }
  }
  if (!handle) throw new Error('Timed out waiting for Sonar candidate lock');
  try { return await action(); }
  finally { await handle.close(); await rm(lockPath, { force: true }); }
}

function apiUrl(host: string, path: string, params: Record<string, string>): string {
  const url = new URL(path, host);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url.toString();
}

function createQuality(options: SonarOptions): QualityPort & { observeRevision(sha: string): Promise<QualityResult> } {
  const request = options.fetch ?? fetch;
  const host = options.hostUrl ?? 'https://sonarcloud.io';
  const candidatesKey = process.env.SONAR_CANDIDATE_PROJECT_KEY ?? 'ometere123_rehearse_candidates';
  const auth = `Basic ${Buffer.from(`${options.token}:`).toString('base64')}`;
  async function api<T>(path: string, params: Record<string, string>): Promise<T> {
    const response = await request(apiUrl(host, path, params), { headers: { authorization: auth, accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Sonar API returned HTTP ${response.status}`);
    return await response.json() as T;
  }
  async function observe(project: string, revision: string): Promise<QualityResult> {
    const analyses = await api<{ analyses?: Array<{ key?: string; revision?: string }> }>('/api/project_analyses/search', { project });
    const analysis = analyses.analyses?.find((entry) => entry.revision === revision);
    if (!analysis?.key) return { state: 'unknown', reason: 'Analysis revision was not found', revision };
    const gate = await api<{ projectStatus?: { status?: string; conditions?: unknown[] } }>('/api/qualitygates/project_status', { analysisId: analysis.key });
    const status = gate.projectStatus?.status;
    if (!status) return { state: 'unknown', reason: 'Quality gate status missing', analysisId: analysis.key, revision };
    return { state: status === 'OK' ? 'passed' : status === 'ERROR' ? 'failed' : 'unknown', gate: status,
      gateStatus: status, conditions: gate.projectStatus?.conditions ?? [], analysisId: analysis.key, revision,
      checkedAt: new Date().toISOString(), dashboardUrl: `${host}/dashboard?id=${encodeURIComponent(project)}` };
  }
  async function analyzeCandidate(input: { candidateSql: string; diffHash: string; runDir: string }): Promise<QualityResult> {
    return withCandidateLock(input.runDir, async () => {
      let tempDir: string | undefined;
      try {
        tempDir = await mkdtemp(join(tmpdir(), 'rehearse-sonar-'));
        const repo = tempDir;
        await mkdir(join(repo, 'recipes'), { mode: 0o700 });
        await writeFile(join(repo, 'recipes', 'orders-v1-to-v2.sql'), input.candidateSql, { mode: 0o600 });
        await runGit(repo, ['init', '-q', '-b', 'main']);
        await runGit(repo, ['add', 'recipes/orders-v1-to-v2.sql']);
        await runGit(repo, ['-c', 'user.name=rehearse-candidate', '-c', 'user.email=candidate@rehearse.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'candidate recipe']);
        const revision = await runGit(repo, ['rev-parse', 'HEAD']);
        const script = resolve(options.scannerScript);
        if (!options.scannerScript.startsWith('/') || !script.endsWith('/node_modules/@sonar/scan/bin/sonar-scanner.js')) {
          return { state: 'unknown', reason: 'scannerScript must be the installed Sonar scanner script' };
        }
        const scannerHome = join(dirname(dirname(resolve(input.runDir))), 'sonar-cache');
        await mkdir(scannerHome, { recursive: true, mode: 0o700 });
        const scan = await runProcess([script, `-Dsonar.host.url=${host}`, `-Dsonar.organization=${options.organization}`,
          `-Dsonar.projectKey=${candidatesKey}`, '-Dsonar.sources=recipes', `-Dsonar.scm.revision=${revision}`, '-Dsonar.projectVersion=1'],
        repo, scannerEnv(scannerHome, options.token), 300_000);
        if (scan.timedOut || scan.code !== 0) return { state: 'unknown', reason: scan.timedOut ? 'Sonar scanner timed out' : 'Sonar scanner failed', revision, diffHash: input.diffHash };
        const report = await readFile(join(repo, '.scannerwork', 'report-task.txt'), 'utf8');
        const ceTaskId = /^ceTaskId=(.+)$/m.exec(report)?.[1];
        if (!ceTaskId) return { state: 'unknown', reason: 'Scanner task id missing', revision, diffHash: input.diffHash };
        let task: { task?: { status?: string; analysisId?: string } } = {};
        for (let attempt = 0; attempt < (options.maxPollAttempts ?? 120); attempt += 1) {
          task = await api(`/api/ce/task`, { id: ceTaskId });
          const state = task.task?.status;
          if (state && TERMINAL_CE.has(state)) break;
          await delay(options.pollIntervalMs ?? 1_000);
        }
        const ceStatus = task.task?.status;
        const analysisId = task.task?.analysisId;
        if (ceStatus !== 'SUCCESS' || !analysisId) return { state: 'unknown', reason: `Compute engine task ${ceStatus ?? 'pending'}`, ceTaskId, analysisId, revision, diffHash: input.diffHash };
        const [gate, analysisList, issueResult] = await Promise.all([
          api<{ projectStatus?: { status?: string; conditions?: unknown[] } }>('/api/qualitygates/project_status', { analysisId }),
          api<{ analyses?: Array<{ key?: string; revision?: string }> }>('/api/project_analyses/search', { project: candidatesKey }),
          api<{ issues?: unknown[]; total?: number }>('/api/issues/search', { componentKeys: candidatesKey, resolved: 'false' }),
        ]);
        const matching = analysisList.analyses?.some((entry) => entry.key === analysisId && entry.revision === revision) ?? false;
        const status = gate.projectStatus?.status;
        const issues = issueResult.issues ?? [];
        const openIssueCount = issueResult.total ?? issues.length;
        const passed = status === 'OK' && openIssueCount === 0 && matching;
        const failed = status === 'ERROR' || openIssueCount > 0;
        return { state: passed ? 'passed' : failed ? 'failed' : 'unknown', gate: status, gateStatus: status,
          conditions: gate.projectStatus?.conditions ?? [], issues, ceTaskId, analysisId, revision,
          diffHash: input.diffHash, dashboardUrl: `${host}/dashboard?id=${encodeURIComponent(candidatesKey)}`, checkedAt: new Date().toISOString(),
          ...(!matching ? { reason: 'Candidate analysis revision did not match committed sha' } : {}) };
      } catch (error) {
        return { state: 'unknown', reason: error instanceof Error ? error.message.slice(0, 250) : 'Sonar analysis failed', diffHash: input.diffHash };
      } finally { if (tempDir) await rm(tempDir, { recursive: true, force: true }); }
    });
  }
  return {
    async replay() { return { state: 'blocked', reason: 'Replay port is not configured' }; },
    async quality(candidate, input) {
      const diffHash = sha256(await readFile(join(input.runDir, 'artifacts', 'candidate.diff')));
      return analyzeCandidate({ candidateSql: candidate, diffHash, runDir: input.runDir });
    },
    async observeRevision(revision) {
      try { return await observe(options.projectKey, revision); }
      catch (error) { return { state: 'unknown', reason: error instanceof Error ? error.message.slice(0, 250) : 'Sonar observation failed', revision }; }
    },
  };
}

export function createSonarQuality(options: SonarOptions) { return createQuality(options); }
export function sonarDiffHash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
export function qualityNetworkEnvironmentNames(): string[] { return [...ENV_NAMES, 'NODE_USE_ENV_PROXY', 'SONAR_TOKEN']; }
