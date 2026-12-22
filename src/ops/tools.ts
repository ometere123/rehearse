import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tool } from '@future-agi/omega-core';
import type { JsonObject } from '@future-agi/omega-core';
import type { Operation } from '../domain/spec.ts';
import { validateBackup, restoreSnapshot, inspectRestore } from '../reference/restore.ts';
import { startService } from '../reference/service.ts';
import { applyRecipe } from '../recipe/apply.ts';
import { checkRecipe } from '../recipe/policy.ts';
import { resolveInside } from '../sandbox/paths.ts';
import type { OperationContext } from './operation.ts';
import { BlockedError, runOperation } from './operation.ts';

export interface RecoveryToolContext extends OperationContext {
  spec: { backupDigest: string; schemaVersion: number; allowedOperations: Operation[]; snapshotId: string };
  backupPath: string;
  sandboxDir: string;
  validatedPlan: string[];
  service?: Awaited<ReturnType<typeof startService>>;
  oraclePath?: string;
  recipe?: string;
}

function authorize(ctx: RecoveryToolContext, name: Operation): void {
  if (!ctx.spec.allowedOperations.includes(name) || !ctx.validatedPlan.includes(name)) {
    throw new BlockedError(`Operation ${name} is not authorized by both the validated plan and spec`);
  }
}

function jsonObject(value: unknown): JsonObject { return JSON.parse(JSON.stringify(value)) as JsonObject; }

async function ensureService(ctx: RecoveryToolContext): Promise<Awaited<ReturnType<typeof startService>>> {
  const service = ctx.service ?? await startService(resolve(ctx.sandboxDir, 'restored.db'));
  ctx.service = service;
  return service;
}

export async function validateBackupOperation(ctx: RecoveryToolContext): Promise<JsonObject> {
  authorize(ctx, 'validate_backup');
  return jsonObject(await runOperation(ctx, 'validate_backup', {
    execute: () => validateBackup(ctx.backupPath, ctx.spec.backupDigest),
    reconcile: () => {
      try { return { state: 'done', outputs: validateBackup(ctx.backupPath, ctx.spec.backupDigest), note: 'Backup was validated before interruption' }; }
      catch { return { state: 'not_done' }; }
    },
  }));
}

export async function restoreSnapshotOperation(ctx: RecoveryToolContext): Promise<JsonObject> {
  authorize(ctx, 'restore_snapshot');
  return jsonObject(await runOperation(ctx, 'restore_snapshot', {
    execute: () => restoreSnapshot({ backupPath: ctx.backupPath, expectedDigest: ctx.spec.backupDigest, targetDir: ctx.sandboxDir }),
    reconcile: () => {
      const state = inspectRestore(ctx.sandboxDir);
      if (!state.exists) return { state: 'not_done' };
      if (state.digest !== ctx.spec.backupDigest) return { state: 'ambiguous', reason: 'Restored snapshot digest differs from the requested backup' };
      return { state: 'done', outputs: { path: state.path, reused: true, digest: state.digest }, note: 'Restore target matches the requested snapshot' };
    },
  }));
}

export async function applyRecipeOperation(ctx: RecoveryToolContext): Promise<JsonObject> {
  authorize(ctx, 'apply_recipe');
  const path = resolve(ctx.sandboxDir, 'restored.db');
  const sql = ctx.recipe;
  if (typeof sql !== 'string') throw new BlockedError('A migration recipe was not configured');
  const policy = checkRecipe(sql);
  if (!policy.ok) throw new BlockedError(`Migration recipe was rejected: ${policy.reasons.join(', ')}`);
  return jsonObject(await runOperation(ctx, 'apply_recipe', {
    execute: () => {
      const result = applyRecipe(path, sql);
      if (!result.ok) throw new Error(result.error ?? 'Recipe failed');
      return { ok: true, schemaVersion: 2 };
    },
    reconcile: () => {
      try {
        const db = new DatabaseSync(path, { readOnly: true });
        try {
          const row = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get() as { value?: string } | undefined;
          if (row?.value === '2') return { state: 'done', outputs: { ok: true, schemaVersion: 2 }, note: 'Schema metadata confirms recipe was applied' };
          return { state: 'not_done' };
        } finally { db.close(); }
      } catch { return { state: 'not_done' }; }
    },
  }));
}

export async function startServiceOperation(ctx: RecoveryToolContext): Promise<JsonObject> {
  authorize(ctx, 'start_service');
  const oraclePath = resolveInside(ctx.runDir, 'artifacts', 'oracle.db');
  mkdirSync(resolve(ctx.runDir, 'artifacts'), { recursive: true });
  if (!existsSync(oraclePath)) copyFileSync(resolve(ctx.sandboxDir, 'restored.db'), oraclePath);
  ctx.oraclePath = oraclePath;
  const result = await runOperation(ctx, 'start_service', {
    execute: async () => {
      const service = await ensureService(ctx);
      return { url: service.url };
    },
    reconcile: () => ({ state: 'not_done' }),
  });
  await ensureService(ctx);
  return jsonObject(result);
}

export async function orderFlowOperation(ctx: RecoveryToolContext): Promise<JsonObject> {
  authorize(ctx, 'order_flow');
  await ensureService(ctx);
  return jsonObject(await runOperation(ctx, 'order_flow', {
    execute: async (operationId) => {
      const db = new DatabaseSync(resolve(ctx.sandboxDir, 'restored.db'), { readOnly: true });
      let sku: string | undefined;
      try { sku = (db.prepare('SELECT sku FROM items WHERE on_hand > 0 ORDER BY sku LIMIT 1').get() as { sku: string } | undefined)?.sku; }
      finally { db.close(); }
      if (!sku) throw new BlockedError('No stock is available for the order flow');
      const response = await fetch(`${ctx.service?.url}/orders`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': operationId },
        body: JSON.stringify({ sku, quantity: 1 }),
      });
      if (!response.ok) return { ok: false, status: response.status };
      return { ok: true, status: response.status, ...(await response.json() as object) };
    },
    reconcile: (operationId) => {
      try {
        const db = new DatabaseSync(resolve(ctx.sandboxDir, 'restored.db'), { readOnly: true });
        try {
          const row = db.prepare(`SELECT orders.id AS id, orders.created_at AS createdAt, orders.customer_ref AS customerRef,
            orders.status AS status, orders.total_cents AS totalCents FROM idempotency JOIN orders ON orders.id = idempotency.order_id WHERE idempotency.key = ?`)
            .get(operationId) as Record<string, unknown> | undefined;
          return row ? { state: 'done', outputs: row, note: 'Idempotency key is present in the business database' } : { state: 'not_done' };
        } finally { db.close(); }
      } catch { return { state: 'not_done' }; }
    },
  }));
}

export function createRecoveryTools(ctx: RecoveryToolContext) {
  const definitions = {
    validate_backup: tool({ name: 'validate_backup', description: 'Validate the configured backup digest and database.', inputSchema: {}, annotations: { idempotent: true }, execute: () => validateBackupOperation(ctx) }),
    restore_snapshot: tool({ name: 'restore_snapshot', description: 'Restore the validated backup to the sandbox.', inputSchema: {}, annotations: { idempotent: true }, execute: () => restoreSnapshotOperation(ctx) }),
    apply_recipe: tool({ name: 'apply_recipe', description: 'Apply the configured migration recipe.', inputSchema: {}, annotations: { idempotent: true }, execute: () => applyRecipeOperation(ctx) }),
    start_service: tool({ name: 'start_service', description: 'Ensure the restored reference service is running.', inputSchema: {}, annotations: { idempotent: true }, execute: () => startServiceOperation(ctx) }),
    order_flow: tool({ name: 'order_flow', description: 'Create the fixed synthetic order exactly once.', inputSchema: {}, annotations: { idempotent: true }, execute: () => orderFlowOperation(ctx) }),
  };
  return definitions;
}

export function readRecipe(path: string): string { return readFileSync(path, 'utf8'); }
