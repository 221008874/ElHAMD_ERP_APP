import { describe, it, expect } from 'vitest';
import { canonicalValue } from '../canonicalValue';

describe('canonicalValue', () => {
  it('is equal for the same object regardless of key order', () => {
    const a = { productId: 'P1', quantity: 5, productName: 'Widget' };
    const b = { productName: 'Widget', productId: 'P1', quantity: 5 };
    const c = { quantity: 5, productName: 'Widget', productId: 'P1' };
    expect(canonicalValue(a)).toBe(canonicalValue(b));
    expect(canonicalValue(b)).toBe(canonicalValue(c));
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });

  it('is equal for nested key-order permutations', () => {
    const a = { items: [{ productId: 'P1', quantity: 5, productName: 'W' }], meta: { a: 1, b: 2 } };
    const b = { meta: { b: 2, a: 1 }, items: [{ productName: 'W', productId: 'P1', quantity: 5 }] };
    expect(canonicalValue(a)).toBe(canonicalValue(b));
  });

  it('differs when a value differs', () => {
    expect(canonicalValue({ quantity: 5 })).not.toBe(canonicalValue({ quantity: 6 }));
    expect(canonicalValue({ quantity: 5 })).not.toBe(canonicalValue({ quantity: '5' }));
    expect(canonicalValue({ productId: 'P1' })).not.toBe(canonicalValue({ productId: 'P2' }));
  });

  it('differs when a key is added or removed', () => {
    expect(canonicalValue({ productId: 'P1' })).not.toBe(canonicalValue({ productId: 'P1', lotId: 'L1' }));
  });

  it('treats array order as significant', () => {
    expect(canonicalValue([1, 2])).not.toBe(canonicalValue([2, 1]));
  });

  it('ignores undefined members that Firestore drops on write', () => {
    expect(canonicalValue({ productId: 'P1', lotId: undefined }))
      .toBe(canonicalValue({ productId: 'P1' }));
  });

  it('distinguishes null from undefined and from a missing key', () => {
    expect(canonicalValue({ a: null })).not.toBe(canonicalValue({}));
    expect(canonicalValue({ a: null })).not.toBe(canonicalValue({ a: undefined }));
  });

  it('serializes Dates by instant, not by object identity', () => {
    const d = new Date('2026-09-26T00:00:00Z');
    expect(canonicalValue({ at: d })).toBe(canonicalValue({ at: new Date('2026-09-26T00:00:00Z') }));
    expect(canonicalValue({ at: d })).not.toBe(canonicalValue({ at: new Date('2026-09-27T00:00:00Z') }));
  });

  it('serializes Firestore Timestamps by millis', () => {
    const ts = { toMillis: () => 1_700_000_000_000 };
    expect(canonicalValue({ at: ts })).toBe(canonicalValue({ at: { toMillis: () => 1_700_000_000_000 } }));
    expect(canonicalValue({ at: ts })).not.toBe(canonicalValue({ at: { toMillis: () => 1_700_000_000_001 } }));
  });

  it('is stable across repeated calls (no reliance on insertion order)', () => {
    const doc = { z: 1, a: 2, m: { q: 3, b: 4 } };
    const first = canonicalValue(doc);
    for (let i = 0; i < 5; i++) expect(canonicalValue(doc)).toBe(first);
  });
});
