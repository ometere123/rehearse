import { createHash } from 'node:crypto';

export function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function encode(value: unknown, ancestors: Set<object>): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Non-finite numbers are not valid JSON');
    return JSON.stringify(value);
  }
  if (typeof value === 'undefined' || typeof value === 'function' || typeof value === 'bigint' || typeof value === 'symbol') {
    throw new TypeError(`Unsupported JSON value: ${typeof value}`);
  }
  if (typeof value !== 'object') throw new TypeError('Unsupported JSON value');
  if (ancestors.has(value)) throw new TypeError('Cyclic values are not valid JSON');

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const items: string[] = [];
      for (let index = 0; index < value.length; index += 1) {
        items.push(index in value ? encode(value[index], ancestors) : 'null');
      }
      return `[${items.join(',')}]`;
    }
    const fields = Object.keys(value).sort(compareCodeUnits).flatMap((key) => {
      const field = (value as Record<string, unknown>)[key];
      if (field === undefined) return [];
      return [`${JSON.stringify(key)}:${encode(field, ancestors)}`];
    });
    return `{${fields.join(',')}}`;
  } finally {
    ancestors.delete(value);
  }
}

export function canonicalJson(value: unknown): string {
  return encode(value, new Set());
}

export function sha256(data: string | Uint8Array): string {
  return `sha256:${createHash('sha256').update(data).digest('hex')}`;
}

export function digestJson(value: unknown): string {
  return sha256(canonicalJson(value));
}
