import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { confinePath } from '../sandbox/paths.ts';

export const LIVE_RUN_CAP_MICROS = 10_000;
export const DAILY_RUN_LIMIT = 25;
export const DAILY_SPEND_CAP_MICROS = 50_000;
export const LIFETIME_SPEND_CAP_MICROS = 250_000;
export const PUBLIC_LIVE_SINCE = '2026-12-22';
const DAY_SECONDS = 86_400;

interface QuotaData { day: string; runs: number; todayMicros: number; lifetimeMicros: number }
export interface QuotaStatus { runsToday: number; dailyRunLimit: number; spendTodayUsd: number; dailySpendUsd: number; lifetimeUsedUsd: number; lifetimeSpendCapUsd: number }
export class QuotaRefusal extends Error { constructor(message: string) { super(message); this.name = 'QuotaRefusal'; } }
function reservationRefusal(runs: number, todayMicros: number, lifetimeMicros: number): string | undefined {
  if (runs > DAILY_RUN_LIMIT) return 'The 25-run daily cap has been reached; it resets at 00:00 UTC.';
  if (todayMicros > DAILY_SPEND_CAP_MICROS) return 'The $0.05 daily spend cap would be exceeded; it resets at 00:00 UTC.';
  if (lifetimeMicros > LIFETIME_SPEND_CAP_MICROS) return 'The $0.25 lifetime spend cap would be exceeded; it does not reset.';
  return undefined;
}

export function assumedAfterLoss(now: Date): { lifetimeMicros: number; todayMicros: number } {
  const since = Date.parse(`${PUBLIC_LIVE_SINCE}T00:00:00.000Z`);
  const current = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Math.max(0, Math.floor((current - since) / (DAY_SECONDS * 1000)) + 1);
  return { lifetimeMicros: Math.min(LIFETIME_SPEND_CAP_MICROS, days * DAILY_SPEND_CAP_MICROS), todayMicros: DAILY_SPEND_CAP_MICROS };
}
function dayKey(): string { return new Date().toISOString().slice(0, 10); }
function defaults(): QuotaData { return { day: dayKey(), runs: 0, todayMicros: 0, lifetimeMicros: 0 }; }
function parseData(value: unknown): QuotaData {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid quota data');
  const raw = value as Partial<QuotaData>;
  const day = typeof raw.day === 'string' ? raw.day : '';
  const result = { day, runs: Number(raw.runs), todayMicros: Number(raw.todayMicros), lifetimeMicros: Number(raw.lifetimeMicros) };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || ![result.runs, result.todayMicros, result.lifetimeMicros].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('Invalid quota data');
  }
  return result.day === dayKey() ? result : { ...result, day: dayKey(), runs: 0, todayMicros: 0 };
}
function readFile(path: string): QuotaData {
  try {
    if (lstatSync(path).isSymbolicLink()) throw new Error('quota file is unsafe');
    return parseData(JSON.parse(readFileSync(path, 'utf8')) as unknown);
  } catch (error) {
    if (error instanceof Error && error.message === 'quota file is unsafe') throw error;
    if (existsSync(path)) throw new Error('quota store is unavailable', { cause: error });
    return defaults();
  }
}
function writeFile(path: string, data: QuotaData): void {
  const safe = confinePath(path, 'quota file');
  mkdirSync(dirname(safe), { recursive: true, mode: 0o700 });
  const temporary = `${safe}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(data)}\n`, { mode: 0o600 });
  renameSync(temporary, safe);
}
function encode(command: string[]): string { return `*${command.length}\r\n${command.map((part) => `$${Buffer.byteLength(part)}\r\n${part}\r\n`).join('')}`; }
function decode(buffer: Buffer): { value: string | number | null; consumed: number } | undefined {
  const endLine = buffer.indexOf('\r\n');
  if (endLine < 0) return undefined;
  const head = buffer.toString('utf8', 0, endLine);
  if (head.startsWith('+')) return { value: head.slice(1), consumed: endLine + 2 };
  if (head.startsWith('-')) throw new Error('KV command failed');
  if (head.startsWith(':')) return { value: Number(head.slice(1)), consumed: endLine + 2 };
  if (head.startsWith('$')) {
    const length = Number(head.slice(1));
    if (length === -1) return { value: null, consumed: endLine + 2 };
    if (!Number.isSafeInteger(length) || buffer.length < endLine + 2 + length + 2) return undefined;
    return { value: buffer.toString('utf8', endLine + 2, endLine + 2 + length), consumed: endLine + 4 + length };
  }
  throw new Error('Invalid KV response');
}
async function redisCommand(url: URL, command: string[]): Promise<string | number | null> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: url.hostname, port: Number(url.port || 6379) });
    let buffer = Buffer.alloc(0);
    let expected = url.password ? 2 : 1;
    let result: string | number | null = null;
    let settled = false;
    const timer = setTimeout(() => socket.destroy(new Error('KV timeout')), 3000);
    timer.unref();
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    socket.on('connect', () => {
      if (url.password) socket.write(encode(['AUTH', decodeURIComponent(url.password)]));
      socket.write(encode(command));
    });
    socket.on('data', (part: Buffer) => {
      try {
        buffer = Buffer.concat([buffer, part]);
        while (expected > 0) {
          const parsed = decode(buffer);
          if (!parsed) return;
          result = parsed.value;
          buffer = buffer.subarray(parsed.consumed);
          expected -= 1;
        }
        if (!settled) { settled = true; clearTimeout(timer); socket.end(); resolve(result); }
      } catch (error) {
        fail(error instanceof Error ? error : new Error('Invalid KV response'));
        socket.destroy();
      }
    });
    socket.on('error', fail);
    socket.on('close', () => {
      if (!settled) fail(new Error('KV connection closed before reply'));
      else clearTimeout(timer);
    });
  });
}
class CounterStore {
  private readonly filePath: string;
  private readonly redis?: URL;
  constructor(home: string, env: NodeJS.ProcessEnv) {
    this.filePath = confinePath(join(home, 'public-live-quota.json'), 'quota file');
    if (env.REHEARSE_KV_URL) {
      const parsed = new URL(env.REHEARSE_KV_URL);
      if (parsed.protocol !== 'redis:' || !parsed.hostname || parsed.username || (parsed.pathname !== '' && parsed.pathname !== '/') || parsed.search || parsed.hash) throw new Error('Invalid REHEARSE_KV_URL');
      this.redis = parsed;
    } else if (env.RENDER) throw new Error('Persistent public quota store is required');
  }
  private async recoverIfLost(prefix: string): Promise<void> {
    if (!this.redis) return;
    const existing = await redisCommand(this.redis, ['GET', 'lifetime']);
    if (existing !== null) return;
    const assumed = assumedAfterLoss(new Date());
    await redisCommand(this.redis, ['SET', `${prefix}:today`, String(assumed.todayMicros), 'NX']);
    await redisCommand(this.redis, ['EXPIRE', `${prefix}:today`, String(DAY_SECONDS * 2)]);
    await redisCommand(this.redis, ['SET', 'lifetime', String(assumed.lifetimeMicros), 'NX']);
  }
  private async command(key: string, operation: 'GET' | 'INCRBY', amount = 0): Promise<number> {
    if (this.redis) {
      const value = await redisCommand(this.redis, operation === 'GET' ? ['GET', key] : ['INCRBY', key, String(amount)]);
      const parsed = value === null ? 0 : Number(value);
      if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Invalid quota counter');
      return parsed;
    }
    const data = readFile(this.filePath);
    if (key.endsWith(':runs')) return data.runs;
    if (key.endsWith(':today')) return data.todayMicros;
    return data.lifetimeMicros;
  }
  private async add(key: string, amount: number): Promise<number> {
    if (this.redis) {
      const value = await redisCommand(this.redis, ['INCRBY', key, String(amount)]);
      if (typeof value !== 'number' || value < 0) throw new Error('Invalid quota counter');
      if (key.includes(':')) await redisCommand(this.redis, ['EXPIRE', key, String(DAY_SECONDS * 2)]);
      return value;
    }
    const data = readFile(this.filePath);
    if (key.endsWith(':runs')) data.runs += amount;
    else if (key.endsWith(':today')) data.todayMicros += amount;
    else data.lifetimeMicros += amount;
    let value: number;
    if (key.endsWith(':runs')) value = data.runs;
    else if (key.endsWith(':today')) value = data.todayMicros;
    else value = data.lifetimeMicros;
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid quota counter');
    writeFile(this.filePath, data);
    return value;
  }
  async status(): Promise<QuotaStatus> {
    const prefix = dayKey();
    await this.recoverIfLost(prefix);
    const [runs, today, lifetime] = await Promise.all([this.command(`${prefix}:runs`, 'GET'), this.command(`${prefix}:today`, 'GET'), this.command('lifetime', 'GET')]);
    return { runsToday: runs, dailyRunLimit: DAILY_RUN_LIMIT, spendTodayUsd: today / 1_000_000, dailySpendUsd: DAILY_SPEND_CAP_MICROS / 1_000_000, lifetimeUsedUsd: lifetime / 1_000_000, lifetimeSpendCapUsd: LIFETIME_SPEND_CAP_MICROS / 1_000_000 };
  }
  async reserve(): Promise<string> {
    const prefix = dayKey();
    await this.recoverIfLost(prefix);
    const runs = await this.add(`${prefix}:runs`, 1);
    const today = await this.add(`${prefix}:today`, LIVE_RUN_CAP_MICROS);
    const lifetime = await this.add('lifetime', LIVE_RUN_CAP_MICROS);
    const refusal = reservationRefusal(runs, today, lifetime);
    if (!refusal) return prefix;
    await this.add(`${prefix}:runs`, -1);
    await this.add(`${prefix}:today`, -LIVE_RUN_CAP_MICROS);
    await this.add('lifetime', -LIVE_RUN_CAP_MICROS);
    throw new QuotaRefusal(refusal);
  }
  async settle(actualMicros: number, reservedDay: string): Promise<void> {
    const settled = Math.max(0, Math.floor(actualMicros));
    const delta = settled - LIVE_RUN_CAP_MICROS;
    if (this.redis) {
      await redisCommand(this.redis, ['INCRBY', `${reservedDay}:today`, String(delta)]);
      await redisCommand(this.redis, ['INCRBY', 'lifetime', String(delta)]);
      return;
    }
    const data = readFile(this.filePath);
    if (reservedDay === dayKey()) data.todayMicros = Math.max(0, data.todayMicros + delta);
    data.lifetimeMicros = Math.max(0, data.lifetimeMicros + delta);
    writeFile(this.filePath, data);
  }
}
export class PublicQuota {
  private readonly store: CounterStore;
  private tail: Promise<void> = Promise.resolve();
  constructor(home: string, env: NodeJS.ProcessEnv) { this.store = new CounterStore(home, env); }
  async status(): Promise<QuotaStatus> { return this.store.status(); }
  async reserve(): Promise<string> {
    const action = this.tail.then(() => this.store.reserve());
    this.tail = action.then(() => undefined, () => undefined);
    return action;
  }
  async settle(actualMicros: number, reservedDay: string): Promise<void> { await this.store.settle(actualMicros, reservedDay); }
}
