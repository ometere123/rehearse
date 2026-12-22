import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { RecoverySpec } from '../domain/spec.ts';
import { compareCodeUnits } from '../domain/canonical.ts';
import { businessDigest, readBusinessData } from '../reference/data.ts';
import { resolveInside } from '../sandbox/paths.ts';
import { startService } from '../reference/service.ts';

export const ORACLE_VERSION = '1.0.0';
export interface CheckResult {
  checkId: string; oracleVersion: string; expected: unknown; observed: unknown; units: string;
  outcome: 'pass' | 'fail' | 'unknown'; artifactRefs: string[];
}
interface VerifyInput { spec: RecoverySpec; dbPath: string; serviceUrl?: string; outageStartedAt: number; now: number }

function check(checkId: string, expected: unknown, observed: unknown, units = ''): CheckResult {
  return { checkId, oracleVersion: ORACLE_VERSION, expected, observed, units, outcome: 'unknown', artifactRefs: [] };
}
function expectedResult(result: CheckResult, pass: boolean): CheckResult {
  return { ...result, outcome: pass ? 'pass' : 'fail' };
}
function unknownResult(result: CheckResult): CheckResult { return result; }

export async function verifyRestore(input: VerifyInput): Promise<CheckResult[]> {
  const result: CheckResult[] = [];
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(input.dbPath, { readOnly: true });
    const meta = database.prepare("SELECT value FROM meta WHERE key='schema_version'").get() as { value?: string } | undefined;
    result.push(expectedResult(check('schema_version', '2', meta?.value), meta?.value === '2'));
    const data = readBusinessData(database);
    const counts = { orders: data.orders.length, lines: data.lines.length, items: data.items.length };
    result.push(expectedResult(check('row_counts', input.spec.expected, counts), counts.orders === input.spec.expected.orders && counts.lines === input.spec.expected.lines && counts.items === input.spec.expected.items));
    const digest = businessDigest(data);
    result.push(expectedResult(check('data_digest', input.spec.expected.dataDigest, digest), digest === input.spec.expected.dataDigest));
    const orderMap = new Map(data.orders.map((order) => [order.id, order]));
    const itemMap = new Map(data.items.map((item) => [item.sku, item]));
    const linesValid = data.lines.every((line) => orderMap.has(line.order_id) && itemMap.has(line.sku));
    const totalsValid = data.orders.every((order) => data.lines.filter((line) => line.order_id === order.id)
      .reduce((sum, line) => sum + line.quantity * line.unit_price_cents, 0) === order.total_cents);
    result.push(expectedResult(check('order_total_invariant', true, linesValid && totalsValid), linesValid && totalsValid));
    const ordered = new Map<string, number>();
    for (const line of data.lines) ordered.set(line.sku, (ordered.get(line.sku) ?? 0) + line.quantity);
    const inventoryValid = data.items.every((item) => item.on_hand === item.initial_stock - (ordered.get(item.sku) ?? 0));
    result.push(expectedResult(check('inventory_invariant', true, inventoryValid), inventoryValid));
    const latest = [...data.orders].sort((a, b) => compareCodeUnits(a.created_at, b.created_at) || compareCodeUnits(a.id, b.id)).at(-1);
    result.push(expectedResult(check('latest_order', input.spec.expected.latestOrderId, latest?.id), latest?.id === input.spec.expected.latestOrderId));
    database.close(); database = undefined;
  } catch (error) {
    database?.close();
    result.push(unknownResult(check('schema_version', '2', String(error))));
    for (const id of ['row_counts', 'data_digest', 'order_total_invariant', 'inventory_invariant', 'latest_order']) result.push(unknownResult(check(id, 'computable', 'unavailable')));
  }

  if (!input.serviceUrl) result.push(unknownResult(check('http_health', 200, 'service URL unavailable')));
  else {
    try {
      const response = await fetch(`${input.serviceUrl}/health`);
      result.push(expectedResult(check('http_health', 200, response.status, 'status'), response.status === 200));
    } catch (error) { result.push(unknownResult(check('http_health', 200, String(error), 'status'))); }
  }

  const flow = await verifyOrderFlow(input.dbPath);
  result.push(flow);
  const restoredLatest = await latestCreatedAt(input.dbPath);
  if (restoredLatest === undefined) result.push(unknownResult(check('rpo', input.spec.objectives.rpoLimitSeconds, 'unavailable', 'seconds')));
  else {
    const rpoSeconds = Math.max(0, (Date.parse(input.spec.referenceClock) - Date.parse(restoredLatest)) / 1000);
    result.push(expectedResult(check('rpo', input.spec.objectives.rpoLimitSeconds, rpoSeconds, 'seconds'), rpoSeconds <= input.spec.objectives.rpoLimitSeconds));
  }
  const rtoMs = input.now - input.outageStartedAt;
  result.push(expectedResult(check('rto', input.spec.objectives.rtoLimitMs, rtoMs, 'ms'), Number.isFinite(rtoMs) && rtoMs >= 0 && rtoMs <= input.spec.objectives.rtoLimitMs));
  return result;
}

async function verifyOrderFlow(dbPath: string): Promise<CheckResult> {
  const folder = dirname(dbPath);
  const copyPath = resolveInside(folder, `.verify-${process.pid}-${randomUUID()}.db`);
  let service: Awaited<ReturnType<typeof startService>> | undefined;
  try {
    copyFileSync(dbPath, copyPath);
    service = await startService(copyPath, { port: 0 });
    const before = new DatabaseSync(copyPath);
    const item = before.prepare('SELECT sku, on_hand FROM items ORDER BY sku LIMIT 1').get() as { sku: string; on_hand: number } | undefined;
    before.close();
    if (!item || item.on_hand < 1) return check('order_flow_idempotent', 'one order and one stock decrement', 'no stock available');
    const key = `oracle-${randomUUID()}`;
    const post = async () => fetch(`${service?.url}/orders`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ sku: item.sku, quantity: 1 }),
    });
    const first = await post(); const second = await post();
    if ((first.status !== 201 && first.status !== 200) || second.status !== 200) return check('order_flow_idempotent', 'one order and one stock decrement', [first.status, second.status]);
    const after = new DatabaseSync(copyPath);
    const orderCount = (after.prepare('SELECT COUNT(*) AS count FROM orders').get() as { count: number }).count;
    const stock = (after.prepare('SELECT on_hand FROM items WHERE sku = ?').get(item.sku) as { on_hand: number }).on_hand;
    after.close();
    return expectedResult(check('order_flow_idempotent', { ordersAdded: 1, stockDecrement: 1 }, { ordersAdded: orderCount - countOrders(dbPath), stockDecrement: item.on_hand - stock }), orderCount - countOrders(dbPath) === 1 && item.on_hand - stock === 1);
  } catch (error) { return unknownResult(check('order_flow_idempotent', 'one order and one stock decrement', String(error))); }
  finally {
    if (service) await service.close();
    if (existsSync(copyPath)) rmSync(copyPath, { force: true });
  }
}

function countOrders(dbPath: string): number {
  const database = new DatabaseSync(dbPath, { readOnly: true });
  try { return (database.prepare('SELECT COUNT(*) AS count FROM orders').get() as { count: number }).count; }
  finally { database.close(); }
}

async function latestCreatedAt(dbPath: string): Promise<string | undefined> {
  try {
    const database = new DatabaseSync(dbPath, { readOnly: true });
    try { return (database.prepare('SELECT created_at FROM orders ORDER BY created_at DESC LIMIT 1').get() as { created_at: string } | undefined)?.created_at; }
    finally { database.close(); }
  } catch { return undefined; }
}

export function deriveVerdict(checks: CheckResult[]): 'passed' | 'failed' | 'unknown' {
  const required = ['http_health', 'schema_version', 'row_counts', 'data_digest', 'order_total_invariant',
    'inventory_invariant', 'latest_order', 'order_flow_idempotent', 'rpo', 'rto'];
  if (checks.some((entry) => entry.outcome === 'fail')) return 'failed';
  if (required.some((id) => !checks.some((entry) => entry.checkId === id && entry.outcome === 'pass'))) return 'unknown';
  return 'passed';
}
