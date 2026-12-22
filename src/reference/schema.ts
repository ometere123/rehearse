import type { DatabaseSync } from 'node:sqlite';

export const SCHEMA_V1 = `
  CREATE TABLE IF NOT EXISTS items (
    sku TEXT PRIMARY KEY, name TEXT NOT NULL, price REAL NOT NULL, stock INTEGER NOT NULL, on_hand INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, customer TEXT NOT NULL, total REAL NOT NULL
  );
  CREATE TABLE IF NOT EXISTS order_lines (
    order_id TEXT NOT NULL, sku TEXT NOT NULL, qty INTEGER NOT NULL, price REAL NOT NULL
  );
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export const SCHEMA_V2 = `
  CREATE TABLE IF NOT EXISTS items (
    sku TEXT PRIMARY KEY, name TEXT NOT NULL, unit_price_cents INTEGER NOT NULL,
    initial_stock INTEGER NOT NULL, on_hand INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, customer_ref TEXT NOT NULL,
    status TEXT NOT NULL, total_cents INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS order_lines (
    order_id TEXT NOT NULL, sku TEXT NOT NULL, quantity INTEGER NOT NULL, unit_price_cents INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS idempotency (key TEXT PRIMARY KEY, order_id TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export function createSchemaV1(database: DatabaseSync): void {
  database.exec(SCHEMA_V1);
  database.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '1')").run();
}

export function createSchemaV2(database: DatabaseSync): void {
  database.exec(SCHEMA_V2);
  database.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '2')").run();
}

export function configureBusinessDatabase(database: DatabaseSync): void {
  database.exec('PRAGMA foreign_keys = ON');
  database.exec('PRAGMA busy_timeout = 5000');
}
