import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { BudgetMeter } from '../budget/meter.ts';
import type { RecoverySpec } from '../domain/spec.ts';
import { compareCodeUnits, sha256 } from '../domain/canonical.ts';
import type { CheckResult, } from '../verify/oracle.ts';
import { checkRecipe } from '../recipe/policy.ts';
import type { RepairResult } from '../crew/ports.ts';
import { SCHEMA_V1, SCHEMA_V2 } from '../reference/schema.ts';
import { redactEnvironmentValues } from '../evidence/redact.ts';

interface TirionOptions { budget: BudgetMeter; model: string; tirionBin?: string; timeoutMs?: number }
interface ChildResult { stdout: string; stderr: string; code: number | null; timedOut: boolean; stdoutTooLarge: boolean }
const MAX_STDOUT_BYTES = 8 * 1024 * 1024;
const SAFE_ENV = ['PATH', 'OPENAI_API_KEY', 'NODE_USE_ENV_PROXY', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS'];
const DEFAULT_COST_CAP_USD = 0.1;
/** The repair agent can read and edit files in its workspace. It gets no shell, network or browser tool. */
export const REPAIR_TOOLS = ['read_slice', 'list_dir', 'grep', 'glob', 'apply_patch', 'write_file', 'diff_context', 'resolve_edit_failure'];

export function repairCostCapUsd(env: NodeJS.ProcessEnv = process.env): number {
  const cap = Number(env.REHEARSE_REPAIR_CAP_USD ?? DEFAULT_COST_CAP_USD);
  if (!Number.isFinite(cap) || cap <= 0 || cap > DEFAULT_COST_CAP_USD) throw new Error('REHEARSE_REPAIR_CAP_USD must be above 0 and at most 0.10');
  return cap;
}

function childEnvironment(root: string): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  for (const name of SAFE_ENV) if (process.env[name] !== undefined) result[name] = process.env[name];
  result.HOME = root;
  result.TIRION_HOME = root;
  return result;
}

function spawnCaptured(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<ChildResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    const stdoutParts: Buffer[] = [];
    let stdoutBytes = 0;
    let stdoutTooLarge = false;
    let stderr = '';
    let timedOut = false;
    const kill = () => {
      try { process.kill(process.platform === 'win32' ? child.pid! : -child.pid!, 'SIGKILL'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') child.kill('SIGKILL'); }
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (part: Buffer) => {
      if (stdoutTooLarge) return;
      stdoutBytes += part.length;
      if (stdoutBytes > MAX_STDOUT_BYTES) { stdoutTooLarge = true; stdoutParts.length = 0; kill(); return; }
      stdoutParts.push(part);
    });
    child.stderr.on('data', (part: string) => { stderr = (stderr + part).slice(-20_000); });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolvePromise({ stdout: Buffer.concat(stdoutParts).toString('utf8'), stderr, code, timedOut, stdoutTooLarge });
    });
  });
}

async function git(cwd: string, args: string[]): Promise<void> {
  const result = await spawnCaptured('/usr/bin/git', args, cwd, { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: cwd }, 15_000);
  if (result.code !== 0) throw new Error(`git ${args[0]} failed`);
}

const RECIPE_CONTRACT = "Before the recipe runs, the runner renames only 'items', 'orders', and 'order_lines' to 'v1_items', 'v1_orders', and 'v1_order_lines'. It creates empty v2 'items', 'orders', and 'order_lines' tables. Read the original rows from the 'v1_*' tables and migrate them into the empty v2 tables. The runner executes this recipe exactly once inside one transaction, drops the three 'v1_*' tables afterwards, then sets the schema version in 'meta'. Do not modify 'meta' or 'idempotency'; the runner owns them. Convert money exactly into integer cents, preserving every stored historical value without loss or approximation.";

function schemaWithSamples(backupPath: string): string {
  const database = new DatabaseSync(backupPath, { readOnly: true });
  try {
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>;
    const samples = tables.map(({ name }) => {
      const quoted = `"${name.replaceAll('"', '""')}"`;
      const rows = database.prepare(`SELECT * FROM ${quoted} LIMIT 3`).all();
      return `\n### ${name} sample v1 rows (maximum 3)\n${JSON.stringify(rows, null, 2)}`;
    }).join('\n');
    return `# Database schema and sample data\n\n## Recipe execution contract\n\n${RECIPE_CONTRACT}\n\n## Schema v1 DDL\n\n\`\`\`sql\n${SCHEMA_V1}\n\`\`\`\n\n## Schema v2 DDL\n\n\`\`\`sql\n${SCHEMA_V2}\n\`\`\`${samples}\n`;
  } finally { database.close(); }
}

function taskText(checks: CheckResult[], recipeExecutionError?: string): string {
  const failures = checks.filter((check) => check.outcome === 'fail').map((check) => `- ${check.checkId}`).join('\n') || '- None';
  const error = recipeExecutionError ? `\nRecipe execution error:\n${recipeExecutionError.slice(0, 1000).replaceAll('<', '&lt;')}\n` : '';
  return `Repair the migration in recipe.sql. Read SCHEMA.md for the source and target schema.\n\nExecution contract:\n${RECIPE_CONTRACT}\n\nConstraints:\n- Change only recipe.sql.\n- Use SQL statements permitted by the repository's recipe policy.\n- Preserve all source business data while migrating schema v1 to v2.\n- Convert money exactly to integer cents without changing historical values.\n- Do not assume or request expected counts, digests, or hidden ground truth.\n- You have file tools only, no shell. Re-read your change against SCHEMA.md before you finish.\n\nFailed check ids:\n${failures}\n${error}`;
}

export function redactedTail(text: string): string {
  return redactEnvironmentValues(text)
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,256}|gh[pousr]_[A-Za-z0-9_]{12,256}|github_pat_[A-Za-z0-9_]{12,256})\b/g, '[REDACTED]')
    .slice(-4000);
}

function parsedUsage(output: string): { sessionId?: string; outcome?: string; costUsd?: number } {
  try {
    const result = JSON.parse(output) as { session_id?: unknown; outcome?: { status?: unknown }; usage?: { turn?: { estimated_usd_micros?: unknown } } };
    return {
      sessionId: typeof result.session_id === 'string' ? result.session_id : undefined,
      outcome: typeof result.outcome?.status === 'string' ? result.outcome.status : undefined,
      costUsd: typeof result.usage?.turn?.estimated_usd_micros === 'number' && Number.isFinite(result.usage.turn.estimated_usd_micros)
        ? result.usage.turn.estimated_usd_micros / 1_000_000 : undefined,
    };
  } catch { return {}; }
}

export function createTirionRepair(options: TirionOptions) {
  return {
    async propose(input: { spec: RecoverySpec; checks: CheckResult[]; hypothesis: string; recipeSql: string; recipeExecutionError?: string; runDir: string; runId: string }): Promise<RepairResult> {
      const started = Date.now();
      let root: string | undefined;
      try {
        options.budget.ensureCanSpend({ model: options.model, inputTokens: 8_000, outputTokens: 2_000 });
        const capUsd = repairCostCapUsd();
        const capMicros = Math.round(capUsd * 1_000_000);
        const original = input.recipeSql;
        const inputRevision = sha256(original);
        root = await mkdtemp(join(tmpdir(), 'rehearse-tirion-'));
        const repo = join(root, 'workspace');
        const home = join(root, 'tirion-home');
        await mkdir(repo, { mode: 0o700 }); await mkdir(join(home, 'config'), { recursive: true, mode: 0o700 });
        await writeFile(join(repo, 'recipe.sql'), original, { mode: 0o600 });
        await writeFile(join(repo, 'SCHEMA.md'), schemaWithSamples(resolve(input.runDir, 'backup', 'backup.db')), { mode: 0o600 });
        await writeFile(join(repo, 'TASK.md'), taskText(input.checks, input.recipeExecutionError), { mode: 0o600 });
        const config = `[provider_profiles.openai]\nservice = "openai"\nauthentication = { primary = { source = "environment", name = "OPENAI_API_KEY" } }\n\n[roles]\nbuild = "openai/${options.model}"\nplan = "openai/${options.model}"\nutility = "openai/${options.model}"\n\n[limits]\nsession_cost_cap_usd = ${capUsd}\n\n[routing]\nenabled = false\n\n[telemetry]\nenabled = false\n`;
        await writeFile(join(home, 'config', 'user-settings.toml'), config, { mode: 0o600 });
        await chmod(join(home, 'config', 'user-settings.toml'), 0o600);
        await git(repo, ['init', '-q']); await git(repo, ['add', 'recipe.sql', 'SCHEMA.md', 'TASK.md']);
        await git(repo, ['-c', 'user.name=rehearse', '-c', 'user.email=rehearse@invalid', 'commit', '-qm', 'baseline']);
        const bin = options.tirionBin ?? process.env.TIRION_BIN ?? join(homedir(), '.local', 'bin', 'tirion');
        if (!bin.startsWith('/')) throw new Error('tirionBin must be an absolute path');
        const timeoutMs = options.timeoutMs ?? 240_000;
        const run = await spawnCaptured(bin, ['--prompt', '@TASK.md', '--cd', repo, '--build-base-model', options.model,
          '--reasoning-effort', 'low', '--access', 'workspace', '--prompt-permission-mode', 'fail-on-ask', '--shell-sandbox', 'required',
          ...REPAIR_TOOLS.flatMap((name) => ['--allow-tool', name]), '--no-subagents', '--no-memory-auto-save',
          '--max-model-requests', '14', '--timeout', String(Math.ceil(timeoutMs / 1000)), '--format', 'result-json'], repo,
        childEnvironment(home), timeoutMs);
        if (run.stdoutTooLarge) {
          options.budget.recordCost(input.runId, 'tirion', options.model, capMicros);
          throw new Error('Tirion stdout exceeded the 8 MB limit');
        }
        const parsed = parsedUsage(run.stdout);
        const costUsd = parsed.costUsd ?? capUsd;
        options.budget.recordCost(input.runId, 'tirion', options.model,
          parsed.costUsd === undefined ? capMicros : Math.max(0, Math.round(costUsd * 1_000_000)));
        const status = await spawnCaptured('/usr/bin/git', ['status', '--porcelain', '--untracked-files=all'], repo, { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: repo }, 15_000);
        const changedPaths = status.stdout.split(/\r?\n/).filter(Boolean).map((line) => line.slice(3)).filter(Boolean).sort(compareCodeUnits);
        const candidate = await readFile(join(repo, 'recipe.sql'), 'utf8');
        const diffResult = await spawnCaptured('/usr/bin/git', ['diff', 'HEAD', '--no-ext-diff', '--', 'recipe.sql'], repo, { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: repo }, 15_000);
        const diff = diffResult.stdout;
        const accepted = !run.timedOut && run.code === 0 && parsed.outcome === 'completed' && changedPaths.length === 1 && changedPaths[0] === 'recipe.sql' &&
          candidate !== original && checkRecipe(candidate).ok && status.code === 0;
        if (!accepted) return { state: 'blocked', reason: run.timedOut ? 'Tirion timed out' : 'Tirion result or workspace scope validation failed', ...parsed,
          changedPaths, diff, stdoutTail: redactedTail(run.stdout), stderrTail: redactedTail(run.stderr), exitCode: run.code, costUsd, durationMs: Date.now() - started };
        return { state: 'candidate', patchId: sha256(`${input.runId}\0${inputRevision}\0${diff}`), inputRevision,
          changedPaths, diff, diffHash: sha256(diff), candidate, sessionId: parsed.sessionId, exitCode: run.code, costUsd,
          stdoutTail: redactedTail(run.stdout), stderrTail: redactedTail(run.stderr), durationMs: Date.now() - started };
      } catch (error) {
        return { state: 'blocked', reason: error instanceof Error ? error.message.slice(0, 300) : 'Tirion repair failed', durationMs: Date.now() - started };
      } finally {
        if (root) await rm(root, { recursive: true, force: true });
      }
    },
  };
}

export function tirionEnvironmentNames(): string[] { return [...SAFE_ENV, 'HOME', 'TIRION_HOME']; }
