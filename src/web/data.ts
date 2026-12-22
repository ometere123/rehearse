import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { confinePath } from '../sandbox/paths.ts';
import { recordedSourceLabel, sourceLabel } from './source.ts';

export interface HistoryRecord { id: string; status: string; scenario: string; source: string; updated: string; runId?: string }
export function findBundleDirectories(root: string): string[] {
  if (!existsSync(root)) return [];
  try { if (!lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink()) return []; } catch { return []; }
  const paths: string[] = [];
  const inspect = (dir: string, depth: number): void => {
    if (depth > 4 || paths.length >= 500) return;
    let entries: string[];
    try { entries = readdirSync(dir).sort((a, b) => a.localeCompare(b)); } catch { return; }
    for (const name of entries) {
      if (paths.length >= 500) return;
      const child = join(dir, name);
      try {
        const stat = lstatSync(child);
        if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
        const manifest = join(child, 'manifest.json');
        try {
          const manifestStat = lstatSync(manifest);
          if (!manifestStat.isSymbolicLink() && manifestStat.isFile()) { paths.push(child); continue; }
        } catch { /* Continue bounded traversal. */ }
        inspect(child, depth + 1);
      } catch { continue; }
    }
  };
  inspect(confinePath(root, 'evidence directory'), 0);
  return paths;
}
export function readHistory(home: string, bundles: Array<{ id: string; status: string; scenario: string; updated: string; mode: unknown }>): HistoryRecord[] {
  const records: HistoryRecord[] = [];
  try {
    const path = confinePath(join(home, 'journal.db'), 'journal database path');
    if (existsSync(path) && !lstatSync(path).isSymbolicLink() && lstatSync(path).isFile()) {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        const rows = db.prepare('SELECT run_id,status,scenario_id,updated_at,mode FROM runs ORDER BY created_at DESC').all() as Array<Record<string, string>>;
        for (const row of rows) records.push({ id: String(row.run_id), status: String(row.status), scenario: String(row.scenario_id), source: sourceLabel(row.mode), updated: String(row.updated_at) });
      } finally { db.close(); }
    }
  } catch { /* An unavailable journal contributes no rows; page reports empty state. */ }
  const ids = new Set(records.map((record) => record.id));
  for (const bundle of bundles) if (!ids.has(bundle.id)) records.push({ ...bundle, source: recordedSourceLabel(bundle.mode) });
  return records.sort((a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id));
}
