import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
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
    if (/(KEY|TOKEN)/i.test(name) && value) redacted = redacted.split(value).join('[REDACTED]');
  }
  return redacted;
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
function changedPaths(before, after) {
  const previous = new Set(before.split(/\r?\n/).filter(Boolean).map((line) => line.slice(3)));
  return [...new Set(after.split(/\r?\n/).filter(Boolean)
    .map((line) => line.slice(3)).filter((path) => !previous.has(path)))];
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
    const child = spawn('tirion', args, { env, stdio: ['inherit', 'pipe', 'pipe'] });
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
  const before = await runGitStatus();
  const commandArgs = [
    '--prompt', `@${brief}`, '--build-base-model', model,
    '--reasoning-effort', effort, '--mode', mode, '--access', 'workspace',
    '--format', 'result-json', '--timeout', '900', '--max-model-requests', '60', '--no-subagents',
    '--allow-network=registry.npm.org',
  ];
  const childEnv = subprocessEnv();
  const started = Date.now();
  const run = await runTirion(commandArgs, childEnv);
  const parsed = parseResultIfValid(run.stdout);
  let after = before;
  try {
    after = await runGitStatus();
  } catch (error) {
    console.error(`Unable to read changed files: ${error.message}`);
  }
  const durationMs = Date.now() - started;
  await mkdir('evidence/tirion', { recursive: true });
  if (parsed) {
    const safeId = parsed.sessionId.replace(/[^\w-]/g, '_');
    await writeFile(join('evidence/tirion', `${safeId}.json`), redactText(run.stdout));
  }
  const entry = {
    timestamp: new Date().toISOString(), label, brief, briefSha256: createHash('sha256').update(briefBytes).digest('hex'),
    model, effort, mode, sessionId: parsed?.sessionId ?? null, outcome: parsed?.outcome ?? 'unknown',
    inputTokens: parsed?.inputTokens ?? null, cachedInputTokens: parsed?.cachedInputTokens ?? null,
    outputTokens: parsed?.outputTokens ?? null, costUsd: parsed?.costUsd ?? null, durationMs,
    changedFiles: changedPaths(before, after),
  };
  await appendFile(ledgerPath, `${JSON.stringify(entry)}\n`);
  console.log(`${entry.sessionId ?? 'unknown session'}: ${entry.outcome}; $${entry.costUsd ?? 'unknown'}; ${entry.changedFiles.length} changed file(s)`);
  if (run.code !== 0 || entry.outcome !== 'completed') {
    if (run.stderr) console.error(redactText(run.stderr));
    process.exitCode = 1;
  }
}
async function runGitStatus() {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['status', '--porcelain'], {
      env: subprocessEnv(), stdio: ['ignore', 'pipe', 'inherit'],
    });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve(output) : reject(new Error('git status failed')));
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
