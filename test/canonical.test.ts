import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalJson, digestJson, sha256 } from '../src/domain/canonical.ts';

test('canonical JSON sorts keys recursively and omits undefined object properties', () => {
  assert.equal(canonicalJson({ z: 1, nested: { b: true, a: 'x' }, omitted: undefined, a: [2, null] }),
    '{"a":[2,null],"nested":{"a":"x","b":true},"z":1}');
  const sparse = new Array<number>(2);
  sparse[1] = 1;
  assert.equal(canonicalJson(sparse), '[null,1]');
});

test('canonical JSON sorts keys by UTF-16 code units, independent of locale', () => {
  assert.equal(canonicalJson({ ä: 1, _: 2, B: 3, a: 4 }), '{"B":3,"_":2,"a":4,"ä":1}');
});

test('canonical JSON rejects unsupported values and cycles', () => {
  for (const value of [undefined, () => 1, Number.NaN, Infinity, 1n, Symbol('x'), [undefined]]) {
    assert.throws(() => canonicalJson(value), TypeError);
  }
  const cyclic: { self?: unknown } = {};
  cyclic.self = cyclic;
  assert.throws(() => canonicalJson(cyclic), TypeError);
});

test('sha256 and digestJson use stable sha256-prefixed digests', () => {
  assert.match(sha256('abc'), /^sha256:[0-9a-f]{64}$/);
  assert.equal(digestJson({ b: 2, a: 1 }), digestJson({ a: 1, b: 2 }));
});
