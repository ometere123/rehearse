import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

export interface PriceDiscrepancy { sku: string; backupUsd: number; restoredUsd: number }

function firstItem(path: string, column: 'price' | 'unit_price_cents'): { sku: string; value: number } | undefined {
  if (!existsSync(path)) return undefined;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db.prepare(`SELECT sku, ${column} AS value FROM items ORDER BY sku LIMIT 1`).get() as { sku: string; value: number } | undefined;
    return row && Number.isFinite(row.value) ? row : undefined;
  } catch { return undefined; /* The migration has not reached this column yet. */ }
  finally { db.close(); }
}
/** The same product's price in the backup and after the broken migration, read from both databases. */
export function priceDiscrepancy(runDir: string): PriceDiscrepancy | undefined {
  const backup = firstItem(join(runDir, 'backup', 'backup.db'), 'price');
  const restored = firstItem(join(runDir, 'sandbox', 'restored.db'), 'unit_price_cents');
  if (!backup || backup.sku !== restored?.sku) return undefined;
  const restoredUsd = restored.value / 100;
  return restoredUsd === backup.value ? undefined : { sku: backup.sku, backupUsd: backup.value, restoredUsd };
}
