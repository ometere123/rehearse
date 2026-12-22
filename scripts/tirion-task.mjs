import { createHash } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function budgetStatus(ledgerText, cap, budget) {
  let spent = 0;
  try {
    for (const line of ledgerText.split(/\r?\n/).filter(Boolean)) {
      const cost = JSON.parse(line).costUsd;
      if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) {
        return { allowed: false, spent, reason: 'ledger contains unknown cost' };
      }
      spent += cost;
    }
  } catch {
    return { allowed: false, spent, reason: 'ledger contains an invalid line' };
  }
  if (![cap, budget].every((value) => Number.isFinite(value) && value >= 0)) {
    return { allowed: false, spent, reason: 'invalid budget or cap' };
  }
  return spent + cap > budget
    ? { allowed: false, spent, reason: 'development budget exceeded' }
    : { allowed: true, spent, reason: '' };
}
export function redactText(text, env = process.env) {
  let redacted = text;
  for (const [name, value] of Object.entries(env)) {
    if (/(?:_KEY|_TOKEN|_SECRET|_PASSWORD)$/i.test(name) && value && value.length >= 12) {
      redacted = redacted.split(value).join('[REDACTED]');
    }
  }
  return redacted.replace(/\b(?:sk-[A-Za-z0-9_-]{12,256}|gh[pousr]_[A-Za-z0-9_]{12,256}|github_pat_[A-Za-z0-9_]{12,256})\b/g, '[REDACTED]');
}
export function parseResult(text) {
  const result = JSON.parse(text);
  if (!result || typeof result.session_id !== 'string' || !result.outcome) {
    throw new Error('Tirion result is missing session_id or outcome');
  }
  const turn = result.usage?.turn ?? {};
  return {
    sessionId: result.session_id,
    outcome: result.outcome.status ?? 'unknown',
    inputTokens: turn.input_tokens ?? turn.inputTokens ?? null,
    cachedInputTokens: turn.cached_input_tokens ?? turn.cachedInputTokens ?? null,
    outputTokens: turn.output_tokens ?? turn.outputTokens ?? null,
    costUsd: typeof turn.estimated_usd_micros === 'number'
      ? turn.estimated_usd_micros / 1_000_000
      : null,
    tools: result.tools ?? [],
    finalText: result.final_text ?? '',
    result,
  };
}
export function parseResultIfValid(text) {
  try {
    return parseResult(text);
  } catch {
    return null;
  }
}
function option(args, name, fallback) {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
}
export function changedFiles(before, after) {
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path) !== after.get(path));
}
async function snapshotFiles() {
  const listed = await runGit(['ls-files', '-m', '-o', '--exclude-standard', '-z']);
  const paths = listed.split('\0').filter((path) => path && !path.startsWith(`evidence${process.platform === 'win32' ? '\\\\' : '/'}`));
  const snapshot = new Map();
  for (const path of paths) {
    try {
      snapshot.set(path, createHash('sha256').update(await readFile(path)).digest('hex'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      snapshot.set(path, null);
    }
  }
  return snapshot;
}
function subprocessEnv() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(SONAR_TOKEN|GITHUB_TOKEN|GH_TOKEN)$/i.test(name)) delete env[name];
  }
  return env;
}
function runTirion(args, env) {
  return new Promise((resolve, reject) => {
    const tirionBin = env.TIRION_BIN || join(homedir(), '.local/bin/tirion');
    const child = spawn(tirionBin, args, { env, stdio: ['inherit', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (code) => resolve({ stdout, stderr, code }));
  });
}
async function main(args) {
  const brief = args[0];
  const model = option(args, '--model', null);
  if (!brief || !model) throw new Error('usage: tirion-task.mjs <brief.md> --model <id> [options]');
  const effort = option(args, '--effort', 'low');
  const mode = option(args, '--mode', 'build');
  const cap = Number(option(args, '--cap', '0.30'));
  const label = option(args, '--label', basename(brief));
  const ledgerPath = 'evidence/tirion/ledger.jsonl';
  let ledger = '';
  try { ledger = await readFile(ledgerPath, 'utf8'); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const budget = Number(process.env.TIRION_DEV_BUDGET_USD ?? '1.80');
  const status = budgetStatus(ledger, cap, budget);
  if (!status.allowed) {
    console.error(status.reason);
    process.exitCode = 3;
    return;
  }
  const briefBytes = await readFile(brief);
  const before = await snapshotFiles();
  const commandArgs = [
    '--prompt', `@${brief}`, '--build-base-model', model,
    '--reasoning-effort', effort, '--mode', mode, '--access', 'workspace',
    '--format', 'result-json', '--timeout', '1500', '--max-model-requests', '90', '--no-subagents',
    '--allow-network=registry.npm.org',
  ];
  const childEnv = subprocessEnv();
  const started = Date.now();
  const run = await runTirion(commandArgs, childEnv);
  const parsed = parseResultIfValid(run.stdout);
  let after = before;
  try {
    after = await snapshotFiles();
  } catch (error) {
    console.error(`Unable to read changed files: ${error.message}`);
  }
  const durationMs = Date.now() - started;
  await mkdir('evidence/tirion', { recursive: true });
  if (parsed) {
    const safeId = parsed.sessionId.replace(/[^\w-]/g, '_');
    const tempDir = await mkdtemp(join(tmpdir(), 'rehearse-session-export-'));
    const exportedPath = join(tempDir, 'session.json');
    try {
      const exported = await runTirion(['sessions', 'export', parsed.sessionId, '--output', exportedPath], childEnv);
      if (exported.code !== 0) throw new Error('Tirion session export failed');
      const safeExport = redactText(await readFile(exportedPath, 'utf8'));
      JSON.parse(safeExport);
      const sessionsDir = join('evidence/tirion/sessions');
      await mkdir(sessionsDir, { recursive: true });
      await writeFile(join(sessionsDir, `${safeId}.json.gz`), gzipSync(safeExport), { mode: 0o600 });
    } finally { await rm(tempDir, { recursive: true, force: true }); }
  }
  const entry = {
    timestamp: new Date().toISOString(), label, brief, briefSha256: createHash('sha256').update(briefBytes).digest('hex'),
    model, effort, mode, sessionId: parsed?.sessionId ?? null, outcome: parsed?.outcome ?? 'unknown',
    inputTokens: parsed?.inputTokens ?? null, cachedInputTokens: parsed?.cachedInputTokens ?? null,
    outputTokens: parsed?.outputTokens ?? null, costUsd: parsed?.costUsd ?? null, durationMs,
    changedFiles: changedFiles(before, after),
  };
  await appendFile(ledgerPath, `${JSON.stringify(entry)}\n`);
  console.log(`${entry.sessionId ?? 'unknown session'}: ${entry.outcome}; $${entry.costUsd ?? 'unknown'}; ${entry.changedFiles.length} changed file(s)`);
  if (run.code !== 0 || entry.outcome !== 'completed') {
    if (run.stderr) console.error(redactText(run.stderr));
    process.exitCode = 1;
  }
}
async function runGit(args) {
  return new Promise((resolve, reject) => {
    const gitBin = process.env.REHEARSE_GIT_BIN || '/usr/bin/git';
    const child = spawn(gitBin, args, {
      env: subprocessEnv(), stdio: ['ignore', 'pipe', 'inherit'],
    });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve(output) : reject(new Error('git command failed')));
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
