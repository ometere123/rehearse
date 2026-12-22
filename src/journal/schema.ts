import type { DatabaseSync } from 'node:sqlite';

export function configureJournalDatabase(database: DatabaseSync): void {
  database.exec('PRAGMA busy_timeout = 5000');
  database.exec('PRAGMA journal_mode = WAL');
  database.exec('PRAGMA foreign_keys = ON');
  database.exec('BEGIN IMMEDIATE');
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        run_id TEXT PRIMARY KEY, spec_hash TEXT NOT NULL, graph_version TEXT NOT NULL,
        mode TEXT NOT NULL, scenario_id TEXT NOT NULL, time_budget_ms INTEGER NOT NULL,
        revision TEXT NOT NULL, status TEXT NOT NULL, verdict TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, ended_at TEXT
      );
      CREATE TABLE IF NOT EXISTS leases (
        run_id TEXT PRIMARY KEY REFERENCES runs(run_id), holder TEXT NOT NULL,
        epoch INTEGER NOT NULL, expires_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        run_id TEXT NOT NULL REFERENCES runs(run_id), seq INTEGER NOT NULL,
        ts TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY (run_id, seq)
      );
      CREATE TABLE IF NOT EXISTS operations (
        operation_id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(run_id),
        logical_step_id TEXT NOT NULL, actor TEXT NOT NULL, tool TEXT NOT NULL, target TEXT NOT NULL,
        intent_digest TEXT NOT NULL, attempt INTEGER NOT NULL, status TEXT NOT NULL,
        disposition TEXT, outputs TEXT, error TEXT, lease_epoch INTEGER NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, reconciliation_note TEXT
      );
      CREATE TABLE IF NOT EXISTS checkpoints (
        run_id TEXT NOT NULL REFERENCES runs(run_id), seq INTEGER NOT NULL,
        checkpoint_id TEXT NOT NULL, graph_version TEXT NOT NULL, hash TEXT NOT NULL,
        data TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (run_id, seq)
      );
      CREATE TABLE IF NOT EXISTS spend (
        id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES runs(run_id),
        source TEXT NOT NULL, model TEXT NOT NULL, input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL, cost_usd_micros INTEGER NOT NULL, created_at TEXT NOT NULL
      );
    `);
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
