import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_V2 } from '../reference/schema.ts';
import { checkRecipe } from './policy.ts';

export interface ApplyResult { ok: boolean; exitStatus: 0 | 1; error?: string }

export function applyRecipe(dbPath: string, sql: string): ApplyResult {
  const policy = checkRecipe(sql);
  if (!policy.ok) return { ok: false, exitStatus: 1, error: policy.reasons.join('; ') };
  let database: DatabaseSync;
  try { database = new DatabaseSync(dbPath); }
  catch (error) { return { ok: false, exitStatus: 1, error: error instanceof Error ? error.message : String(error) }; }
  try {
    database.exec('BEGIN IMMEDIATE');
    database.exec('ALTER TABLE items RENAME TO v1_items; ALTER TABLE orders RENAME TO v1_orders; ALTER TABLE order_lines RENAME TO v1_order_lines;');
    database.exec(SCHEMA_V2);
    database.exec(sql);
    database.exec('DROP TABLE v1_order_lines; DROP TABLE v1_orders; DROP TABLE v1_items;');
    database.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '2')").run();
    database.exec('COMMIT');
    return { ok: true, exitStatus: 0 };
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch (rollbackError) {
      return { ok: false, exitStatus: 1, error: `${String(error)}; rollback failed: ${String(rollbackError)}` };
    }
    return { ok: false, exitStatus: 1, error: error instanceof Error ? error.message : String(error) };
  } finally {
    database.close();
  }
}
