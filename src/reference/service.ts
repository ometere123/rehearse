import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { configureBusinessDatabase } from './schema.ts';

interface ServiceOptions { port?: number }
interface OrderRow { id: string; created_at: string; customer_ref: string; status: string; total_cents: number }

function reply(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > 4096) throw new RangeError('Request body exceeds 4 kB');
    chunks.push(bytes);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; }
  catch { throw new TypeError('Request body must be valid JSON'); }
}

function orderJson(row: OrderRow): object {
  return { id: row.id, createdAt: row.created_at, customerRef: row.customer_ref, status: row.status, totalCents: row.total_cents };
}

export async function startService(dbPath: string, options: ServiceOptions = {}): Promise<{ url: string; close(): Promise<void> }> {
  const database = new DatabaseSync(dbPath);
  configureBusinessDatabase(database);
  const server = createServer((request, response) => {
    void handleRequest(request, response);
  });

  async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const method = request.method ?? '';
      const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
      if (method === 'GET' && pathname === '/health') {
        const meta = database.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
        if (!meta) { reply(response, 503, { error: 'database metadata unavailable' }); return; }
        reply(response, 200, { status: 'ok', serviceVersion: '2.0.0' });
        return;
      }
      if (method === 'GET' && pathname === '/inventory') {
        const rows = database.prepare('SELECT sku, name, unit_price_cents AS unitPriceCents, initial_stock AS initialStock, on_hand AS onHand FROM items ORDER BY sku').all();
        reply(response, 200, rows);
        return;
      }
      if (method === 'GET' && pathname === '/orders') {
        const rows = database.prepare('SELECT id, created_at AS createdAt, customer_ref AS customerRef, status, total_cents AS totalCents FROM orders ORDER BY created_at, id').all();
        reply(response, 200, rows);
        return;
      }
      const orderMatch = /^\/orders\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && orderMatch) {
        const row = database.prepare('SELECT id, created_at, customer_ref, status, total_cents FROM orders WHERE id = ?').get(decodeURIComponent(orderMatch[1] as string)) as OrderRow | undefined;
        if (!row) { reply(response, 404, { error: 'order not found' }); return; }
        const lines = database.prepare('SELECT sku, quantity, unit_price_cents AS unitPriceCents FROM order_lines WHERE order_id = ? ORDER BY sku').all(row.id);
        reply(response, 200, { ...orderJson(row), lines });
        return;
      }
      if (method === 'POST' && pathname === '/orders') {
        await createOrder(request, response);
        return;
      }
      reply(response, 404, { error: 'not found' });
    } catch (error) {
      const status = error instanceof RangeError ? 413 : error instanceof TypeError ? 400 : 500;
      if (!response.headersSent) reply(response, status, { error: error instanceof Error ? error.message : 'request failed' });
      else response.destroy();
    }
  }

  async function createOrder(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 1 || key.length > 200) { reply(response, 400, { error: 'Idempotency-Key is required' }); return; }
    const body = await readBody(request);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new TypeError('Body must be an object');
    const input = body as Record<string, unknown>;
    if (typeof input.sku !== 'string' || !Number.isSafeInteger(input.quantity) || (input.quantity as number) <= 0 || Object.keys(input).some((field) => !['sku', 'quantity'].includes(field))) {
      throw new TypeError('sku and positive integer quantity are required');
    }
    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = database.prepare('SELECT order_id FROM idempotency WHERE key = ?').get(key) as { order_id: string } | undefined;
      if (previous) {
        const original = database.prepare('SELECT id, created_at, customer_ref, status, total_cents FROM orders WHERE id = ?').get(previous.order_id) as unknown as OrderRow;
        database.exec('COMMIT');
        reply(response, 200, { ...orderJson(original), reused: true });
        return;
      }
      const item = database.prepare('SELECT unit_price_cents, on_hand FROM items WHERE sku = ?').get(input.sku) as { unit_price_cents: number; on_hand: number } | undefined;
      if (!item) { database.exec('ROLLBACK'); reply(response, 404, { error: 'item not found' }); return; }
      const quantity = input.quantity as number;
      if (item.on_hand < quantity) { database.exec('ROLLBACK'); reply(response, 409, { error: 'insufficient stock' }); return; }
      const id = `order-${randomUUID()}`;
      const createdAt = new Date().toISOString();
      const total = item.unit_price_cents * quantity;
      database.prepare('INSERT INTO orders(id, created_at, customer_ref, status, total_cents) VALUES (?, ?, ?, ?, ?)')
        .run(id, createdAt, 'synthetic-verification-customer', 'complete', total);
      database.prepare('INSERT INTO order_lines(order_id, sku, quantity, unit_price_cents) VALUES (?, ?, ?, ?)')
        .run(id, input.sku, quantity, item.unit_price_cents);
      database.prepare('UPDATE items SET on_hand = on_hand - ? WHERE sku = ?').run(quantity, input.sku);
      database.prepare('INSERT INTO idempotency(key, order_id) VALUES (?, ?)').run(key, id);
      database.exec('COMMIT');
      reply(response, 201, { id, createdAt, customerRef: 'synthetic-verification-customer', status: 'complete', totalCents: total, reused: false });
    } catch (error) {
      try { database.exec('ROLLBACK'); } catch { /* transaction may already be closed */ }
      throw error;
    }
  }

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(options.port ?? 0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
    });
  } catch (error) {
    database.close();
    throw error;
  }
  const address = server.address();
  if (!address || typeof address === 'string') { database.close(); throw new Error('Unable to bind reference service'); }
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      database.close();
    },
  };
}
