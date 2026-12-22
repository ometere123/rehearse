import { DatabaseSync } from 'node:sqlite';
import { canonicalJson, digestJson } from '../domain/canonical.ts';

export interface BusinessData {
  items: Array<{ sku: string; name: string; unit_price_cents: number; initial_stock: number; on_hand: number }>;
  orders: Array<{ id: string; created_at: string; customer_ref: string; status: string; total_cents: number }>;
  lines: Array<{ order_id: string; sku: string; quantity: number; unit_price_cents: number }>;
}

function tableExists(database: DatabaseSync, name: string): boolean {
  return Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

export function readBusinessData(database: DatabaseSync): BusinessData {
  const version = database.prepare("SELECT value FROM meta WHERE key='schema_version'").get() as { value?: string } | undefined;
  if (version?.value === '1' || tableExists(database, 'v1_items')) {
    const prefix = tableExists(database, 'v1_items') ? 'v1_' : '';
    const items = database.prepare(`SELECT sku, name, price, stock, on_hand FROM ${prefix}items ORDER BY sku`).all() as Array<{
      sku: string; name: string; price: number; stock: number; on_hand: number;
    }>;
    const orders = database.prepare(`SELECT id, created_at, customer, total FROM ${prefix}orders ORDER BY id`).all() as Array<{
      id: string; created_at: string; customer: string; total: number;
    }>;
    const lines = database.prepare(`SELECT order_id, sku, qty, price FROM ${prefix}order_lines ORDER BY order_id, sku`).all() as Array<{
      order_id: string; sku: string; qty: number; price: number;
    }>;
    return {
      items: items.map((item) => ({ sku: item.sku, name: item.name, unit_price_cents: Math.round(item.price * 100), initial_stock: item.stock, on_hand: item.on_hand })),
      orders: orders.map((order) => ({ id: order.id, created_at: order.created_at, customer_ref: order.customer, status: 'complete', total_cents: Math.round(order.total * 100) })),
      lines: lines.map((line) => ({ order_id: line.order_id, sku: line.sku, quantity: line.qty, unit_price_cents: Math.round(line.price * 100) })),
    };
  }
  const items = database.prepare('SELECT sku, name, unit_price_cents, initial_stock, on_hand FROM items ORDER BY sku').all() as BusinessData['items'];
  const orders = database.prepare('SELECT id, created_at, customer_ref, status, total_cents FROM orders ORDER BY id').all() as BusinessData['orders'];
  const lines = database.prepare('SELECT order_id, sku, quantity, unit_price_cents FROM order_lines ORDER BY order_id, sku').all() as BusinessData['lines'];
  return { items, orders, lines };
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function businessDigest(data: BusinessData): string {
  return digestJson({
    items: [...data.items].sort((a, b) => compareCodeUnits(a.sku, b.sku)),
    orders: [...data.orders].sort((a, b) => compareCodeUnits(a.id, b.id)),
    lines: [...data.lines].sort((a, b) => compareCodeUnits(canonicalJson(a), canonicalJson(b))),
  });
}
